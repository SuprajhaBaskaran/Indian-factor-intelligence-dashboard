"""Read-only freshness assessment at an explicit exchange-local cutoff."""
from contextlib import closing
import datetime as dt
import math
import json
import os
from pathlib import Path
import sqlite3

import chronology


def assess(db_path, now=None, calendar=None):
    now = now or dt.datetime.now(chronology.IST)
    if now.utcoffset() is None:
        raise ValueError("Freshness as-of must include a timezone offset")
    now = now.astimezone(chronology.IST)
    cutoff = now.isoformat()
    result = {"as_of": cutoff, "status": "unavailable", "calendar_verification": "unavailable",
              "eod": {}, "monthly": {}, "issues": [], "refresh_runs": {}}
    try:
        if calendar is None:
            path = os.environ.get("PIPELINE_TRADING_CALENDAR")
            calendar = json.loads(Path(path).read_text(encoding="utf-8")) if path else {}
        with closing(sqlite3.connect(Path(db_path).resolve().as_uri() + "?mode=ro", uri=True)) as conn:
            tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            prices = list(conn.execute("SELECT date,fetched_at,close FROM stock_prices_daily WHERE close>0")) if "stock_prices_daily" in tables else []
            rows = [(day, stamp) for day, stamp, close in prices if math.isfinite(close) and day <= now.date().isoformat()
                    and chronology.available_by(stamp, cutoff)]
            latest = max((day for day, _ in rows), default=None)
            retrieval = max((stamp for day, stamp in rows if day == latest),
                            key=dt.datetime.fromisoformat, default=None)
            for table in ("stock_prices_monthly", "market_index_monthly", "fundamentals_monthly"):
                if table in tables:
                    bucket, = conn.execute(f"SELECT max(month) FROM {table}").fetchone()
                    result["monthly"][table] = {"bucket": bucket, "observation_date": None}
            if "eod_refresh_runs" in tables:
                attempts = [r for r in conn.execute(
                    "SELECT status,resolved_date,finished_at FROM eod_refresh_runs")
                    if chronology.available_by(r[2], cutoff)]
                attempts.sort(key=lambda r: dt.datetime.fromisoformat(r[2]), reverse=True)
                if attempts:
                    state, _, finished = attempts[0]
                    result["refresh_runs"] = {"latest_status": state, "latest_finished_at": finished,
                        "last_successful_session": max((r[1] for r in attempts if r[0] == "ok" and r[1]), default=None)}
        today = now.date().isoformat()
        first = calendar.get("coverage_start")
        last = calendar.get("coverage_end")
        sessions = sorted(set(calendar.get("sessions", [])))
        # A historical list with no explicit verified bounds and completion
        # timestamps can inform research but cannot certify freshness.
        completions = calendar.get("completed_at", {})
        applicable = [day for day in sessions if first and first <= day <= today]
        bounded = bool(calendar.get("source") and first and last and first <= today <= last and applicable)
        complete = bounded and all(
            day in completions and dt.datetime.fromisoformat(completions[day]).utcoffset() is not None
            and dt.datetime.fromisoformat(completions[day]).astimezone(chronology.IST).date().isoformat() == day
            for day in applicable
        )
        result["calendar_verification"] = "verified" if complete else ("partial" if sessions else "unavailable")
        elapsed = [day for day in applicable if chronology.available_by(completions.get(day), cutoff)] if complete else []
        expected = max(elapsed, default=None)
        lag = sum(day > latest for day in elapsed) if latest and expected else None
        result["eod"] = {"latest_date": latest, "expected_date": expected, "retrieved_at": retrieval,
                         "source_published_at": None, "rows": len(rows), "trading_days_behind": lag}
        result["current_month_status"] = "unverified"
        if complete:
            month = today[:7]
            next_month = chronology.month_after(month)
            month_sessions = [day for day in sessions if day[:7] == month]
            if month_sessions and last >= next_month + "-01":
                result["current_month_status"] = "completed" if max(month_sessions) in elapsed else "partial"
            else:
                result["current_month_status"] = "partial"
        if complete and latest and latest not in elapsed:
            result["status"] = "verification_failed"
        elif not latest or not expected:
            result["status"] = "unavailable"
        elif lag == 0:
            result["status"] = "fresh"
        else:
            result["status"] = "stale" if lag > 3 else "delayed"
        result["refresh_attempt_failed"] = result["refresh_runs"].get("latest_status") in {"failed", "no_data"}
        if result["refresh_attempt_failed"]:
            result["issues"].append({"id": "latest_refresh_failed", "severity": "high",
                                     "detail": "Latest attempt failed; observed prices retain their own dates."})
            if result["status"] == "fresh":
                result["status"] = "verification_failed"
    except (OSError, sqlite3.Error, ValueError, TypeError) as exc:
        result["status"] = "verification_failed"
        result["issues"].append({"id": "freshness_check_failed", "severity": "high", "detail": str(exc)})
    return result


def format_report(report):
    eod = report["eod"]
    return (f"Freshness {report['status']} at {report['as_of']} | calendar {report['calendar_verification']} | "
            f"observed {eod.get('latest_date')} | expected {eod.get('expected_date')} | "
            f"latest attempt {report['refresh_runs'].get('latest_status')}")
