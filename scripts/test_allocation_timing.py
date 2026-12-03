import json
import os
import sqlite3
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

import chronology
import ensemble_optimizer
import run_pipeline as pipeline


def frozen_months(count):
    months = [f"{2010 + i // 12}-{i % 12 + 1:02}" for i in range(count + 1)]
    first = [month + "-03" for month in months]
    last = [month + "-26" for month in months]
    timing = chronology.decision_calendar(months[:-1], first + last, last,
                                           "2020-01-01T08:00:00+05:30", months[0])
    signals = [{"month": month, "regime_label": "Unscored", "regime_confidence": None,
                "transition_risk": None, **timing[month]} for month in months[:-1]]
    outcomes = []
    for i, month in enumerate(months[:-2]):
        outcomes.append({
            "signal_month": month, "execution_date": first[i + 1], "return_end_date": first[i + 2],
            "outcome_available_at": chronology.end_of_day(first[i + 2]),
            "nifty_200_return": 0.01, "universe_equal_weight_return": 0.012,
            "universe_equal_weight_turnover": 0.04,
            **{key + "_return": ((i + j * 3) % 7 - 2) * 0.01
               for j, key in enumerate(ensemble_optimizer.FACTOR_KEYS)},
        })
    return signals, outcomes


class TimingTests(unittest.TestCase):
    def test_verified_last_session_preview_and_next_execution(self):
        sessions = ["2026-11-27", "2026-11-30", "2026-12-01"]
        before = chronology.decision_calendar(
            ["2026-11"], sessions, ["2026-11-27"], "2026-11-30T12:00:00+05:30", "2026-11")
        self.assertEqual(before["2026-11"]["decision_status"], "preview")
        self.assertIsNone(before["2026-11"]["execution_date"])
        after = chronology.decision_calendar(
            ["2026-11"], sessions, sessions[:2], "2026-12-01T06:00:00+05:30", "2026-11")
        row = after["2026-11"]
        self.assertEqual(row["signal_date"], "2026-11-30")
        self.assertEqual(row["execution_date"], "2026-12-01")
        self.assertFalse(chronology.available_by("2026-12-01T00:00:01+05:30", row["information_cutoff"]))

    def test_fundamentals_released_after_cutoff_never_enter_scores(self):
        with sqlite3.connect(":memory:") as conn:
            conn.execute("CREATE TABLE fundamentals_monthly(month, symbol, sector, available_date, monthly_pe)")
            conn.executemany("INSERT INTO fundamentals_monthly VALUES (?, ?, 'Sector', ?, ?)", [
                ("2020-01-31", "EARLY", "2020-01-30", 10),
                ("2020-01-31", "LATE", "2020-01-31", 1000),
                ("2020-01-31", "UNKNOWN", None, 5),
            ])
            with patch.object(pipeline.factor_engine, "build_factor_scores", return_value=({}, {})) as scorer:
                pipeline._rebuild_fundamental_factors(
                    conn, ["2020-01"], set(), {"2020-01": chronology.end_of_day("2020-01-30")})
                self.assertEqual(scorer.call_args.args[0], {"EARLY": {"monthly_pe": 10}})

    def test_unrealized_and_unavailable_outcomes_are_rejected(self):
        signals, outcomes = frozen_months(4)
        row = outcomes[0]
        row["outcome_available_at"] = chronology.end_of_day(
            (date.fromisoformat(row["return_end_date"]) - timedelta(days=1)).isoformat())
        with tempfile.TemporaryDirectory() as scratch:
            path = Path(scratch) / "outcomes.json"
            path.write_text(json.dumps(outcomes), encoding="utf-8")
            with patch.dict(os.environ, {"PIPELINE_VERIFIED_OUTCOMES": str(path)}):
                verified = pipeline.verified_outcomes({signal["month"]: signal for signal in signals})
                self.assertNotIn(row["signal_month"], verified)
                self.assertTrue(verified)
                cutoff = signals[1]["information_cutoff"]
                self.assertEqual(ensemble_optimizer.eligible_history(verified, cutoff, signals[1]["month"]), [])

    def test_future_mutation_does_not_change_parameters_or_decisions(self):
        signals, outcomes = frozen_months(36)
        with tempfile.TemporaryDirectory() as scratch:
            path = Path(scratch) / "outcomes.json"
            with patch.dict(os.environ, {"PIPELINE_VERIFIED_OUTCOMES": str(path)}), patch.object(
                pipeline, "write_json"
            ), patch.object(pipeline, "write_csv"):
                path.write_text(json.dumps(outcomes), encoding="utf-8")
                allocations, decisions = pipeline.allocation_optimizer_agent([], [], signals)
                self.assertTrue(any(row["optimizer_status"] == "frozen_inner_validation" for row in allocations))
                for row in outcomes[-4:]:
                    row["momentum_return"] = 0.95
                path.write_text(json.dumps(outcomes), encoding="utf-8")
                altered, altered_decisions = pipeline.allocation_optimizer_agent(
                    [], [{"month": signals[0]["month"], "covariance_matrix": "irrelevant"}], signals)
                self.assertEqual(allocations[:-4], altered[:-4])
                self.assertEqual(decisions[:-4], altered_decisions[:-4])
                self.assertEqual({row["parameter_selection_cutoff"] for row in allocations if row["parameter_selection_cutoff"]},
                                 {row["parameter_selection_cutoff"] for row in altered if row["parameter_selection_cutoff"]})

    def test_preview_news_cutoff_and_separate_output(self):
        signals, _ = frozen_months(3)
        preview = signals[-1]
        preview.update(decision_status="preview", execution_date=None, signal_date=None)
        articles = [
            {"month": preview["month"], "published_at": preview["information_cutoff"], "title": "Eligible",
             "relevance": 1, "risk_event_count": 1},
            {"month": preview["month"], "published_at": "2099-01-01T00:00:00+05:30", "title": "Late"},
        ]
        with patch.object(pipeline, "write_json") as output, patch.object(pipeline, "write_csv"):
            _, decisions = pipeline.allocation_optimizer_agent([], [], signals, news_articles=articles)
        exports = dict(call.args for call in output.call_args_list)
        self.assertEqual(len(decisions), 2)
        self.assertEqual(decisions[0]["supporting_news"], [])
        self.assertEqual([a["title"] for a in exports["monthly_decision_previews"][0]["decision"]["supporting_news"]],
                         ["Eligible"])
        self.assertEqual(exports["monthly_decision_previews"][0]["decision"]["decision"], "RETAIN")

    def test_forward_and_outer_backtest_join_by_signal_not_outcome_month(self):
        signals, outcomes = frozen_months(36)
        with tempfile.TemporaryDirectory() as scratch:
            path = Path(scratch) / "outcomes.json"
            path.write_text(json.dumps(outcomes), encoding="utf-8")
            with patch.dict(os.environ, {"PIPELINE_VERIFIED_OUTCOMES": str(path)}), patch.object(
                pipeline, "write_json"
            ) as output, patch.object(pipeline, "write_csv"):
                allocations, decisions = pipeline.allocation_optimizer_agent([], [], signals)
                pipeline._emit_forward_outlook(allocations, signals, [], decisions)
                points, summaries = pipeline.backtest_agent(allocations, signals)
        exports = dict(call.args for call in output.call_args_list)
        by_signal = {row["signal_month"]: row for row in outcomes}
        forecasts = exports["forward_outlook"]["accuracy"]["by_month"]
        self.assertTrue(forecasts)
        for row in forecasts:
            self.assertEqual(row["realised"]["Momentum"], by_signal[row["month"]]["momentum_return"])
        self.assertEqual(len(summaries), 4)
        self.assertTrue(points)
        for row in points:
            self.assertEqual(row["month"], chronology.month_after(row["signal_month"]))
            self.assertEqual(row["execution_date"], by_signal[row["signal_month"]]["execution_date"])
        self.assertEqual(len({summary["months"] for summary in summaries}), 1)

    def test_preview_cannot_replace_previously_finalized_history(self):
        with tempfile.TemporaryDirectory() as scratch:
            directory = Path(scratch)
            row = {"month": "2026-11", "decision_status": "finalized", "decision": "RETAIN"}
            (directory / "allocation_decisions.json").write_text(json.dumps([row]), encoding="utf-8")
            with patch.object(pipeline, "JSON_DIR", directory):
                pipeline.assert_finalized_history("allocation_decisions", [row])
                with self.assertRaises(ValueError):
                    pipeline.assert_finalized_history("allocation_decisions", [])
                with self.assertRaises(ValueError):
                    pipeline.assert_finalized_history("allocation_decisions", [{**row, "decision": "REBALANCE"}])

    def test_rss_does_not_invent_publication_dates(self):
        self.assertIsNone(pipeline.parse_rss_datetime(""))
        self.assertIsNone(pipeline.parse_rss_datetime("invalid"))
        self.assertIsNone(pipeline.parse_rss_datetime("2025-01-01T18:45:00"))
        stamp = pipeline.parse_rss_datetime("2025-01-01T18:45:00Z")
        self.assertEqual(stamp.date().isoformat(), "2025-01-02")

    def test_replay_missing_or_invalid_snapshot_fails_closed(self):
        with tempfile.TemporaryDirectory() as scratch:
            path = Path(scratch) / "news.json"
            with patch.object(pipeline, "NEWS_SNAPSHOT", path), patch.dict(
                os.environ, {"NEWS_REPLAY": "1", "PIPELINE_NO_NEWS": "0"}
            ):
                with self.assertRaises(FileNotFoundError):
                    pipeline.rss_news_agent()
                path.write_text("broken JSON", encoding="utf-8")
                with self.assertRaises(ValueError):
                    pipeline.rss_news_agent()


if __name__ == "__main__":
    unittest.main()
