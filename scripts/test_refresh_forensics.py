import datetime as dt
import sqlite3
from tempfile import TemporaryDirectory
from pathlib import Path
import unittest
from unittest.mock import patch

import pandas as pd

import daily_eod_refresh as refresh


class RefreshForensicsTests(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.addCleanup(self.conn.close)
        refresh.ensure_tables(self.conn)
        self.conn.executemany(
            "INSERT INTO stock_prices_daily(date,symbol,open,high,low,close,volume) VALUES(?,?,?,?,?,?,?)",
            [("2026-11-06", symbol, 10, 12, 9, 11, 200) for symbol in ("AAA", "BBB")],
        )
        self.frame = pd.DataFrame(
            [{"symbol": symbol, "open": 10, "high": 12, "low": 9, "close": 11, "volume": 200}
             for symbol in ("BBB", "AAA")],
        )

    def test_repeated_ohlcv_different_order(self):
        self.assertTrue(refresh.repeats_previous_stock_batch(self.conn, "2026-11-08", self.frame))
        self.frame.loc[0, "volume"] = 201
        self.assertFalse(refresh.repeats_previous_stock_batch(self.conn, "2026-11-08", self.frame))
        self.assertFalse(refresh.repeats_previous_stock_batch(self.conn, "2026-11-08", self.frame.iloc[:1]))

    def test_calendar_skips_closed_date_and_can_fetch_weekend_session(self):
        self.frame.loc[0, "volume"] = 201
        with (TemporaryDirectory() as folder,
              patch.object(refresh,"RAW_EOD_DIR",Path(folder)),
              patch.object(refresh,"load_universe"),
              patch.object(refresh,"filter_nifty200",return_value=self.frame),
              patch.object(refresh,"download_bhavcopy",return_value=(self.frame,"fixture")) as download):
            day = dt.date(2026, 11, 10)
            close = dt.datetime(2026, 11, 8, 12, tzinfo=dt.timezone.utc)
            result = refresh.download_latest_stock_eod(self.conn,day,2,0,{"2026-11-08":close})
            self.assertEqual(result[1],dt.date(2026,11,8))
            download.assert_called_once_with(dt.date(2026,11,8))


if __name__ == "__main__":
    unittest.main()
