"""Offline integration of the two supported entry points on a copied database."""

from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from snapshot_publication import publish, semantic_manifest


AS_OF = "2026-11-30T08:00:00+05:30"
AS_OF_DAY = "2026-11-30"
AS_OF_MONTH = "2026-11"


def freeze_at_as_of(database):
    """Drop rows the daily EOD refresh appended after AS_OF.

    The committed database keeps growing every trading day, but this replay is
    pinned to AS_OF. The pipeline correctly refuses observations it could not
    have seen yet, so the private copy is trimmed back to what existed then and
    the current month's aggregates are rebuilt from the remaining daily rows,
    exactly as the daily refresh would have left them on the last kept session.
    """
    import daily_eod_refresh as eod  # imported late: it is only needed here

    with closing(sqlite3.connect(database)) as conn, conn:
        tables = {name for (name,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        for table in tables:
            columns = {row[1] for row in conn.execute(f'PRAGMA table_info("{table}")')}
            if table.endswith("_daily") and "date" in columns:
                conn.execute(f'DELETE FROM "{table}" WHERE date >= ?', (AS_OF_DAY,))
            elif table.endswith("_monthly") and "month" in columns:
                conn.execute(f'DELETE FROM "{table}" WHERE substr(month, 1, 7) > ?', (AS_OF_MONTH,))
        if "eod_refresh_runs" in tables:
            conn.execute("DELETE FROM eod_refresh_runs WHERE resolved_date >= ? OR requested_date >= ?", (AS_OF_DAY, AS_OF_DAY))
        (last_session,) = conn.execute("SELECT max(date) FROM stock_prices_daily").fetchone()
        if last_session and last_session[:7] == AS_OF_MONTH:
            day = eod.parse_date(last_session)
            eod.refresh_stock_month(conn, day, None)
            eod.refresh_market_month(conn, day)
            eod.refresh_factor_scores(conn, day)
            eod.refresh_regime_features(conn, day)
    with closing(sqlite3.connect(database)) as conn:
        conn.execute("VACUUM")


class PipelineReplayTests(unittest.TestCase):
    def test_direct_and_langgraph_replay(self):
        root = Path(__file__).resolve().parents[1]
        source = root / "data_input" / "processed_financial_data.sqlite"
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            database = work / "frozen.sqlite"
            source_fingerprint = hashlib.sha256(source.read_bytes()).digest()
            shutil.copyfile(source, database)
            freeze_at_as_of(database)
            fingerprint = hashlib.sha256(database.read_bytes()).digest()
            env = {k: v for k, v in os.environ.items() if not k.startswith("PIPELINE_")}
            env.update(PIPELINE_INPUT_DB=str(database), PIPELINE_NO_NEWS="1",
                       PIPELINE_AS_OF=AS_OF,
                       OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1")
            names = ("regime_predictions", "regime_separation", "factor_baskets", "factor_returns",
                     "factor_diagnostics", "ensemble_optimizer", "factor_allocations",
                     "allocation_decisions", "monthly_decision_previews", "portfolio_targets",
                     "rebalance_trades", "forward_outlook", "backtest_summary",
                     "backtest_chronological_coverage")
            runs, manifests = [], []
            for path, script in (("direct", "run_pipeline.py"), ("graph", "run_langgraph_pipeline.py")):
                output = work / path
                run_env = {**env, "PIPELINE_OUTPUT_DIR": str(output)}
                result = subprocess.run(
                    [sys.executable, str(root / "scripts" / script)], cwd=root,
                    env=run_env, capture_output=True,
                    text=True, encoding="utf-8", errors="replace", timeout=180, check=False,
                )
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                contracts = subprocess.run(
                    [sys.executable, str(root / "scripts" / "test_dashboard_contracts.py")],
                    cwd=root, env=run_env, capture_output=True, text=True, timeout=30, check=False,
                )
                self.assertEqual(contracts.returncode, 0, contracts.stdout + contracts.stderr)
                data = output / "public" / "data"
                runs.append({name: json.loads((data / f"{name}.json").read_text(encoding="utf-8")) for name in names})
                manifest = publish(data, work / (path + "-release"), database, "frozen-test",
                                   root / "public" / "data")
                manifests.append(semantic_manifest(manifest))
            self.assertEqual(manifests[0], manifests[1])
            for name in names:
                with self.subTest(artifact=name):
                    self.assertTrue(runs[0][name] == runs[1][name], f"Different quantitative output in {name}")
            self.assertEqual(len(runs[0]["regime_predictions"]), 155)
            self.assertGreater(len(runs[0]["factor_baskets"]), 0)
            self.assertTrue(runs[0]["monthly_decision_previews"])
            self.assertFalse(runs[0]["backtest_chronological_coverage"]["available"])
            self.assertEqual(hashlib.sha256(database.read_bytes()).digest(), fingerprint)
            self.assertEqual(hashlib.sha256(source.read_bytes()).digest(), source_fingerprint)


if __name__ == "__main__":
    unittest.main()
