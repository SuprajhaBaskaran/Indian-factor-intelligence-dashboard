import csv
from datetime import datetime
import io
import sqlite3
import unittest

import chronology
import historical_ingestion as ingestion
import historical_outcomes as history
import historical_readiness as audit


def isin(number):
    prefix = f"IN{number:09d}"
    return next(prefix + str(check) for check in range(10) if ingestion.valid_isin(prefix + str(check)))


def price_inputs(symbol="ABC", day="2025-02-03", high="110"):
    security = isin(1)
    stream = io.StringIO()
    writer = csv.writer(stream)
    writer.writerow(["session", "isin", "symbol", "series", "open", "high", "low", "close", "volume", "available_at"])
    writer.writerow([day, security, symbol, "EQ", 100, high, 90, 103, 20, chronology.end_of_day(day)])
    data = stream.getvalue().encode()
    return data, {
        "source": "synthetic fixture", "usage_basis": "synthetic", "sha256": ingestion.digest(data),
        "sessions": ["2025-02-03"], "security_ids": [security],
        "identity_mappings": [{"symbol": "ABC", "isin": security, "start": "2025-01-01", "end": "2025-12-31"}],
    }


class HistoricalIngestionTests(unittest.TestCase):
    def test_independent_validation_and_idempotent_ingestion(self):
        data, evidence = price_inputs()
        rows = ingestion.authorized_rows(data, evidence, "2025-02-01", "2025-02-28", evidence["sha256"])
        with sqlite3.connect(":memory:") as conn:
            args = (conn, rows, evidence["source"], evidence["sha256"], "2025-02-01", "2025-02-28", "fixture")
            self.assertEqual(ingestion.write_batch(*args, audit_only=True)["status"], "audited")
            self.assertEqual(ingestion.write_batch(*args)["status"], "ingested")
            self.assertEqual(ingestion.write_batch(*args)["status"], "already_ingested")
            self.assertEqual(conn.execute("SELECT count(*) FROM phase2a_raw_prices").fetchone()[0], 1)
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                ingestion.write_batch(conn, rows * 2, *args[2:])
            changed = [(*rows[0][:3], 101, *rows[0][4:])]
            with self.assertRaisesRegex(ValueError, "Conflicting"):
                ingestion.write_batch(conn, changed, args[2], "different-batch", *args[4:])
            self.assertEqual(conn.execute("SELECT open FROM phase2a_raw_prices").fetchone()[0], 100)

    def test_invalid_ohlc_mapping_and_closed_session(self):
        for options, reason in [({"high": "98"}, "OHLC"), ({"symbol": "OTHER"}, "mapping"),
                                ({"day": "2025-02-02"}, "exchange session")]:
            with self.subTest(options=options):
                data, evidence = price_inputs(**options)
                with self.assertRaisesRegex(ValueError, reason):
                    ingestion.authorized_rows(data, evidence, "2025-02-01", "2025-02-28", evidence["sha256"])


class HistoricalOutcomeTests(unittest.TestCase):
    def setUp(self):
        self.ids = [isin(n) for n in range(200)]
        self.start, self.end = "2025-02-03", "2025-03-03"
        self.as_of = "2025-03-04T08:00:00+05:30"
        self.signals = chronology.decision_calendar(
            ["2025-01", "2025-02"], ["2025-01-31", self.start, "2025-02-28", self.end],
            ["2025-01-31", "2025-02-28"], self.as_of, "2025-01")
        stamp = chronology.end_of_day("2025-01-31")
        self.bundle = {"signals": [{
            "signal_month": "2025-01", "signal_date": "2025-01-31",
            "membership": {"index": "NIFTY 200", "basis": "historical_as_of", "complete": True,
                           "source": "synthetic", "isin": self.ids, "effective_from": "2025-01-01",
                           "effective_through": "2025-02-28", "available_at": stamp},
            "baskets": {key: {"isin": [self.ids[i]], "lineage": "synthetic", "available_at": stamp}
                        for i, key in enumerate(history.FACTOR_KEYS)},
        }], "action_coverage": [
            {"isin": i, "source": "synthetic", "complete": True, "start": self.start,
             "end": self.end, "available_at": chronology.end_of_day(self.end)} for i in self.ids]}
        self.quotes = {(i, day): {"open": op, "available_at": chronology.end_of_day(day)}
                       for i in self.ids for day, op in [(self.start, 100), (self.end, 110)]}
        self.benchmark = {day: {"open": op, "available_at": chronology.end_of_day(day)}
                          for day, op in [(self.start, 1000), (self.end, 1040)]}

    def build(self):
        return history.build_outcomes(self.signals, self.quotes, self.bundle, self.benchmark, self.as_of)

    def test_open_to_open_split_adjustment_matches_benchmark_dates(self):
        self.quotes[(self.ids[0], self.end)]["open"] = 55
        self.bundle["action_coverage"][0]["actions"] = [{
            "ex_date": self.end, "kind": "split", "from_isin": self.ids[0], "to_isin": self.ids[0],
            "share_factor": 2, "available_at": chronology.end_of_day(self.end),
        }]
        got, rejected = self.build()
        self.assertEqual(got, self.build()[0])
        self.assertEqual(len(got), 1)
        self.assertEqual((got[0]["execution_date"], got[0]["return_end_date"]), (self.start, self.end))
        self.assertAlmostEqual(got[0]["momentum_return"], 0.10)
        self.assertAlmostEqual(got[0]["nifty_200_return"], 0.04)
        self.assertIsNone(got[0]["universe_equal_weight_turnover"])
        self.assertEqual(rejected["2025-02"], "execution_sessions_unverified")

    def test_missing_execution_adjustment_and_incomplete_holding(self):
        observation = self.quotes.pop((self.ids[0], self.end))
        self.assertEqual(self.build()[1]["2025-01"], "missing_exit_open")
        self.quotes[(self.ids[0], self.end)] = observation
        self.bundle["action_coverage"][0]["complete"] = False
        self.assertEqual(self.build()[1]["2025-01"], "missing_adjustment_lineage")
        self.as_of = "2025-03-03T08:00:00+05:30"
        self.assertEqual(self.build()[1]["2025-01"], "holding_period_incomplete")

    def test_current_membership_and_late_basket_are_ineligible(self):
        membership = self.bundle["signals"][0]["membership"]
        membership["basis"] = "current_constituents"
        self.assertEqual(self.build()[1]["2025-01"], "membership_not_complete_point_in_time")
        membership["basis"] = "historical_as_of"
        self.bundle["signals"][0]["baskets"]["value"]["available_at"] = "2025-02-01T00:00:00+05:30"
        self.assertEqual(self.build()[1]["2025-01"], "value_basket_not_point_in_time")

    def test_special_session_and_independent_component_readiness(self):
        timing = chronology.decision_calendar(
            ["2026-10"], ["2026-10-30", "2026-11-08"], ["2026-10-30"],
            "2026-11-09T08:00:00+05:30", "2026-10")
        self.assertEqual(timing["2026-10"]["execution_date"], "2026-11-08")
        report = audit.readiness(self.as_of, 200, 2, 0, 0, 0, 0)
        self.assertEqual(report["current_stock_quote_availability"]["status"], "partial")
        self.assertEqual(report["historical_factor_evaluation"]["status"], "unavailable")
        self.assertEqual(datetime.fromisoformat(report["regime_detection"]["evaluated_at"]).isoformat(),
                         self.as_of)


if __name__ == "__main__":
    unittest.main()
