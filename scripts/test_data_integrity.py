import datetime
import io
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import data_freshness
import daily_eod_refresh
import market_observations
import news_relevance
import run_pipeline
import snapshot_publication as publication


class FreshnessTests(unittest.TestCase):
    def test_failed_eod_attempt_preserves_success_date_and_exits_nonzero(self):
        from contextlib import redirect_stdout
        import pandas as pd

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            db = root / "staged.sqlite"
            conn = sqlite3.connect(db)
            daily_eod_refresh.ensure_tables(conn)
            conn.execute("INSERT INTO eod_refresh_runs (run_id,status,resolved_date) VALUES ('prior','ok','2026-11-27')")
            conn.commit()
            conn.close()
            target = root / "status.json"
            with patch.object(daily_eod_refresh, "DB_PATH", db), patch.object(
                daily_eod_refresh, "JSON_DIR", root
            ), patch.object(daily_eod_refresh, "STATUS_PATH", target), patch.object(
                daily_eod_refresh, "download_latest_stock_eod", return_value=(pd.DataFrame(), None, "fixture")
            ), patch.object(sys, "argv", ["refresh", "--date", "2026-11-30", "--allow-no-data"]), redirect_stdout(io.StringIO()):
                self.assertEqual(daily_eod_refresh.main(), 2)
            status = json.loads(target.read_text(encoding="utf-8"))
            self.assertEqual(status["status"], "no_data")
            self.assertIsNone(status["resolved_date"])
            self.assertEqual(status["last_successful_session"], "2026-11-27")

    def test_session_clock_month_end_weekend_holiday_and_failure(self):
        calendar = {
            "source": "synthetic verified calendar",
            "coverage_start": "2026-02-25", "coverage_end": "2026-03-09",
            "sessions": ["2026-02-26", "2026-02-27", "2026-03-02", "2026-03-04",
                         "2026-03-05", "2026-03-06", "2026-03-09"],
        }
        calendar["completed_at"] = {day: day + "T15:30:00+05:30" for day in calendar["sessions"]}
        with tempfile.TemporaryDirectory() as directory:
            db = Path(directory) / "freshness.sqlite"
            conn = sqlite3.connect(db)
            conn.executescript("""
                CREATE TABLE stock_prices_daily(date, fetched_at, close);
                CREATE TABLE stock_prices_monthly(month);
                INSERT INTO stock_prices_monthly VALUES ('2026-02-28'),('2026-03-31');
                INSERT INTO stock_prices_daily VALUES ('2026-02-27','2026-02-27T17:00:00+05:30',100);
                CREATE TABLE eod_refresh_runs(status,resolved_date,finished_at);
                INSERT INTO eod_refresh_runs VALUES ('ok','2026-02-27','2026-02-27T17:01:00+05:30');
                INSERT INTO eod_refresh_runs VALUES ('failed',NULL,'2026-03-02T20:00:00+05:30');
            """)
            conn.close()

            def check(stamp, supplied=calendar):
                return data_freshness.assess(db, datetime.datetime.fromisoformat(stamp), supplied)

            weekend = check("2026-02-28T20:00:00+05:30")
            self.assertEqual(weekend["status"], "fresh")
            self.assertEqual(weekend["current_month_status"], "completed")
            self.assertEqual(weekend["monthly"]["stock_prices_monthly"]["bucket"], "2026-03-31")
            before = check("2026-03-02T14:00:00+05:30")
            self.assertEqual(before["status"], "fresh")
            self.assertEqual(before["current_month_status"], "partial")
            after = check("2026-03-02T18:00:00+05:30")
            self.assertEqual(after["status"], "delayed")
            holiday = check("2026-03-03T20:00:00+05:30")
            self.assertEqual(holiday["eod"]["expected_date"], "2026-03-02")
            self.assertTrue(holiday["refresh_attempt_failed"])
            self.assertEqual(holiday["refresh_runs"]["last_successful_session"], "2026-02-27")
            self.assertEqual(check("2026-03-09T20:00:00+05:30")["status"], "stale")
            self.assertEqual(check("2026-02-26T20:00:00+05:30")["status"], "unavailable")
            self.assertEqual(check("2026-02-28T20:00:00+05:30", {})["status"], "unavailable")


class ArtifactTests(unittest.TestCase):
    def test_real_sector_query_and_stock_price_semantics(self):
        from historical_ingestion import SOURCE_DB, read_only
        output = {}
        conn = read_only(SOURCE_DB)
        try:
            market_observations.export_sector(conn, output.__setitem__)
            market_observations.export_prices(conn, output.__setitem__, "2026-11-30T08:00:00+05:30")
        finally:
            conn.close()
        sectors = output["sector_index"]
        self.assertEqual((len(sectors), len({r["index_name"] for r in sectors})), (1937, 16))
        self.assertEqual(sectors[-1]["month"], "2026-09")
        self.assertTrue(any(r["pe"] is not None for r in sectors))
        self.assertTrue(all(r["open"] is None and r["high"] is None and r["low"] is None
                            and r["adjusted_close"] is None for r in output["stock_prices"]))
        daily = output["stock_prices_daily"]
        self.assertEqual(len(daily), 9072)
        self.assertTrue(any(row["high"] > row["low"] for row in daily))
        self.assertTrue(all(not row["execution_planning_permitted"] for row in output["valuation_quotes"]))
        self.assertEqual(output["market_freshness"]["status"], "unavailable")

    def test_sector_sql_error_is_visible(self):
        with sqlite3.connect(":memory:") as conn, self.assertRaises(sqlite3.OperationalError):
            market_observations.export_sector(conn, lambda *_: self.fail("Unexpected write"))


class NewsTests(unittest.TestCase):
    def test_issuers_sectors_and_ambiguity(self):
        matchers = news_relevance.build_matchers(
            ["OIL", "M&M", "IT", "AAA", "BBB"], ["Information Technology"],
            [("AAA","Shared Company"), ("BBB","Shared Company")])
        cases = [
            ("Generic crude oil prices rise", [], "market"),
            ("OIL rises as crude oil jumps", [], "ambiguous_issuer"),
            ("Oil India Limited announces results", ["OIL"], "issuer_specific"),
            ("NSE: M&M declares results", ["M&M"], "issuer_specific"),
            ("IT infrastructure demand", [], "ambiguous_issuer"),
            ("Shared Company announces results", [], "ambiguous_issuer"),
            ("Information Technology hiring", [], "sector"),
            ("Canadian hockey teams announce playoffs", [], "unrelated"),
        ]
        for title, symbols, classification in cases:
            with self.subTest(title=title):
                result = news_relevance.score_article(title, "", matchers)
                self.assertEqual((result["symbols"], result["relevance_classification"]), (symbols, classification))

    def test_news_replay_reclassifies_deduplicates_and_rejects_future(self):
        stored = {}
        article = {"url": "https://example.org/item?utm_source=one", "title": "Generic crude oil prices rise",
                   "symbols": ["OIL"], "published_at": "2026-11-29T09:00:00+05:30", "source": "fixture",
                   "sentiment": 0, "risk_event_count": 0, "is_negative": False}
        with patch.object(run_pipeline, "RUN_AS_OF", "2026-11-30T08:00:00+05:30"), patch.object(
            run_pipeline, "write_json", side_effect=stored.__setitem__
        ), patch.object(run_pipeline, "write_csv"):
            run_pipeline._news_outputs_from([article, {**article, "url": "https://example.org/item"},
                {**article, "url": "https://example.org/future", "published_at": "2026-12-01T00:00:00+05:30"}],
                [], from_snapshot=True)
        self.assertEqual(len(stored["news_articles_raw"]), 1)
        self.assertEqual(stored["news_articles_raw"][0]["symbols"], [])


def sample_stage(root):
    root.mkdir()
    data = {name: {} if name in publication.OBJECTS else [] for name in publication.REQUIRED}
    data.update(
        stock_prices=[{"price_basis": "monthly_close_only", "symbol":"AAA", "close":10}],
        sector_index=[{"month":"2026-09"}], regime_predictions=[{"month":"2026-09"}], stocks=[{"symbol":"AAA"}],
        decision_run_timing={"information_as_of": "2026-11-30T08:00:00+05:30"},
        market_freshness={"as_of": "2026-11-30T08:00:00+05:30", "status":"unavailable", "eod":{}},
        backtest_chronological_coverage={"available":False,"common_outer_periods":0},
        stock_prices_daily=[{"symbol":"AAA","session_date":"2026-11-27","open":8,"high":12,"low":7,"close":10,"volume":1}],
        valuation_quotes=[{"symbol":"AAA","session_date":"2026-11-27","raw_price":10,"execution_planning_permitted":False}],
    )
    for name, payload in data.items():
        publication.write(root / f"{name}.json", payload)


class PublicationTests(unittest.TestCase):
    def test_failed_pipeline_cannot_replace_active_snapshot(self):
        from historical_ingestion import ROOT

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stage, release, db = root / "stage", root / "public", root / "stage.sqlite"
            sqlite3.connect(db).close()
            sample_stage(stage)
            publication.publish(stage, release, db, "test")
            before = (release / "snapshot-pointer.json").read_bytes()
            output = root / "failed-run"
            result = subprocess.run([sys.executable, str(ROOT / "scripts" / "run_pipeline.py")],
                cwd=ROOT, env={**os.environ, "PIPELINE_INPUT_DB": str(root / "missing.sqlite"),
                               "PIPELINE_OUTPUT_DIR": str(output), "PIPELINE_NO_NEWS": "1"},
                capture_output=True, timeout=45, check=False)
            self.assertNotEqual(result.returncode, 0)
            with self.assertRaisesRegex(ValueError, "Missing required"):
                publication.publish(output / "public" / "data", release, db, "test")
            self.assertEqual(before, (release / "snapshot-pointer.json").read_bytes())

    def test_validation_success_checksum_and_mixed_generation(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            db, stage, release = root / "stage.sqlite", root / "stage", root / "public"
            sqlite3.connect(db).close()
            sample_stage(stage)
            baseline = root / "baseline"
            baseline.mkdir()
            publication.write(baseline/"backtest_stock_level_summary.json", {"months":118})
            self.assertIsNone(publication.active_pointer(baseline))
            manifest = publication.publish(stage, release, db, "test", baseline)
            pointer = publication.active_pointer(release)
            version = release / "snapshots" / pointer["generation_id"]
            self.assertEqual(publication.validate_generation(version, pointer), manifest)
            self.assertEqual(manifest["readiness"]["daily_price_history"]["status"], "ready")
            self.assertEqual(manifest["readiness"]["historical_factor_evaluation"]["status"], "unavailable")
            self.assertEqual(manifest["artifacts"]["backtest_stock_level_summary"]["scope"], "historical_baseline")
            with self.assertRaisesRegex(ValueError, "Mixed generation"):
                publication.validate_generation(version, {**pointer, "generation_id": "a"*32})
            publication.write(version/"valuation_quotes.json", [])
            with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                publication.validate_generation(version, pointer)

    def test_missing_corrupt_failed_interrupted_and_concurrent_publish_preserve_pointer(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            db, stage, release = root / "stage.sqlite", root / "stage", root / "public"
            sqlite3.connect(db).close()
            sample_stage(stage)
            publication.publish(stage, release, db, "test")
            before = (release/"snapshot-pointer.json").read_bytes()
            with self.assertRaisesRegex(ValueError, "Refresh failed"):
                publication.publish(stage, release, db, "test", require_refresh=True)
            def interrupt():
                raise RuntimeError("Interrupted before pointer switch")
            with self.assertRaisesRegex(RuntimeError, "Interrupted"):
                publication.publish(stage, release, db, "test", before_switch=interrupt)
            with publication.writer_lock(release), self.assertRaises(FileExistsError):
                publication.publish(stage, release, db, "test")
            sector = stage/"sector_index.json"
            sector.unlink()
            with self.assertRaisesRegex(ValueError, "Missing required"):
                publication.publish(stage, release, db, "test")
            sector.write_text("{broken", encoding="utf-8")
            with self.assertRaises(json.JSONDecodeError):
                publication.publish(stage, release, db, "test")
            self.assertEqual(before, (release/"snapshot-pointer.json").read_bytes())


if __name__ == "__main__":
    unittest.main()
