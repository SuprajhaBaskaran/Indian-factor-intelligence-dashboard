"""Export observed price data without inventing fields or timing."""
from datetime import datetime
import math
import sqlite3

import chronology
import data_freshness
from historical_ingestion import validate_ohlcv


def number(value):
    return float(value) if isinstance(value, (int, float)) and math.isfinite(value) else None


def export_prices(conn, write, as_of):
    freshness = data_freshness.assess(conn.execute("PRAGMA database_list").fetchone()[2],
                                      datetime.fromisoformat(as_of))
    monthly = [{"month": bucket[:7], "month_bucket": bucket, "symbol": symbol, "observation_date": None,
                "open": None, "high": None, "low": None, "close": number(close), "adjusted_close": None,
                "volume": number(volume), "source": source, "price_basis": "monthly_close_only"}
               for bucket, symbol, close, volume, source in conn.execute(
                   "SELECT month,symbol,monthly_close,monthly_volume,source_file FROM stock_prices_monthly ORDER BY month,symbol")]
    daily, latest = [], {}
    if conn.execute("SELECT 1 FROM sqlite_master WHERE name='stock_prices_daily'").fetchone():
        cur = conn.execute("SELECT date,symbol,open,high,low,close,volume,source,fetched_at FROM stock_prices_daily ORDER BY date,symbol")
        names = [col[0] for col in cur.description]
        for values in cur:
            row = dict(zip(names, values))
            day, stamp, symbol = row["date"], row["fetched_at"], row["symbol"]
            if day > datetime.fromisoformat(as_of).astimezone(chronology.IST).date().isoformat() or not chronology.available_by(stamp, as_of):
                continue
            try:
                validate_ohlcv(row)
            except (ValueError, TypeError):
                latest[symbol] = {"row": row, "valid": False}
                continue
            daily.append({**row, "session_date": day, "retrieved_at": stamp, "available_at": stamp,
                          "availability_basis": "observed_retrieval_bound", "isin": None, "identity_status": "symbol_only"})
            latest[symbol] = {"row": row, "valid": True}
    expected = freshness["eod"].get("expected_date")
    quotes = []
    for symbol, item in sorted(latest.items()):
        row, valid = item["row"], item["valid"]
        day = row["date"]
        state = ("unverified" if not expected else "fresh" if day == expected and freshness["status"] == "fresh"
                 else "stale" if day < expected else "unverified")
        quotes.append({"symbol": symbol, "isin": None, "raw_price": row["close"] if valid else None,
                       "session_date": day, "retrieved_at": row["fetched_at"], "source": row["source"],
                       "freshness": state, "verification": "symbol_only",
                       "availability": "invalid_price" if not valid else "stale_price" if state == "stale" else "unverified_identity",
                       "reason_codes": ["ISIN_UNVERIFIED"] + ([] if valid else ["INVALID_OHLCV"]) +
                                       ([] if state == "fresh" else ["QUOTE_FRESHNESS_NOT_CONFIRMED"]),
                       "valuation_permitted": valid and state == "fresh",
                       "execution_planning_permitted": False})
    write("stock_prices", monthly)
    write("stock_prices_daily", daily)
    write("valuation_quotes", quotes)
    write("market_freshness", freshness)
    return monthly


def export_sector(conn, write):
    cursor = conn.execute("SELECT month,index_name,monthly_close AS close,monthly_return AS return,"
                          "pe,pb,div_yield,monthly_volatility AS volatility,daily_count,source_file "
                          "FROM sector_index_monthly ORDER BY month,index_name")
    rows = []
    for bucket, index, close, ret, pe, pb, dividend, vol, count, source in cursor:
        rows.append({"month": bucket[:7], "month_bucket": bucket, "source_record_date": bucket,
                     "observation_date": None, "observation_basis": "source_month_label_only",
                     "index_name": index, "close": number(close), "return": number(ret),
                     "pe": number(pe), "pb": number(pb), "div_yield": number(dividend),
                     "volatility": number(vol), "daily_count": count, "source": source})
    if not rows:
        raise ValueError("Sector source table did not yield observations")
    write("sector_index", rows)
    return rows
