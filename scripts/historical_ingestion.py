"""Offline, resumable ingestion of authorized historical price batches."""

import argparse
import csv
from datetime import date, datetime
import hashlib
import io
import json
import math
from pathlib import Path
import re
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
SOURCE_DB = ROOT / "data_input" / "processed_financial_data.sqlite"


def read_only(path):
    return sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)


def timestamp(value):
    stamp = datetime.fromisoformat(value)
    if stamp.utcoffset() is None:
        raise ValueError("Availability requires an offset-bearing timestamp")
    return stamp


def session(value):
    if date.fromisoformat(value).isoformat() != value:
        raise ValueError(f"Invalid session: {value}")
    return value


def digest(contents):
    return hashlib.sha256(contents).hexdigest()


def validate_ohlcv(row, with_volume=True):
    values = tuple(float(row[name]) for name in ("open", "high", "low", "close"))
    op, hi, lo, close = values
    if not all(math.isfinite(x) and x > 0 for x in values) or not lo <= min(op, close) <= max(op, close) <= hi:
        raise ValueError("Invalid OHLC range")
    volume = float(row["volume"]) if with_volume else None
    if with_volume and (not math.isfinite(volume) or volume < 0):
        raise ValueError("Invalid volume")
    return (*values, volume)


def valid_isin(value):
    if not re.fullmatch(r"IN[A-Z0-9]{9}[0-9]", value):
        return False
    digits = "".join(str(int(char, 36)) for char in value)
    total = sum(sum(map(int, str(int(char) * (2 if index % 2 else 1))))
                for index, char in enumerate(reversed(digits)))
    return total % 10 == 0


def init(conn):
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS phase2a_price_batches (
            batch_id TEXT PRIMARY KEY, source TEXT NOT NULL, source_sha256 TEXT NOT NULL,
            start TEXT NOT NULL, end TEXT NOT NULL, scope TEXT NOT NULL, row_count INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS phase2a_raw_prices (
            security_id TEXT NOT NULL, session TEXT NOT NULL, symbol TEXT NOT NULL,
            open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL, close REAL NOT NULL,
            volume REAL, available_at TEXT NOT NULL, source TEXT NOT NULL,
            identity_basis TEXT NOT NULL, source_sha256 TEXT NOT NULL,
            PRIMARY KEY (security_id, session)
        );
    """)


def write_batch(conn, rows, source, checksum, start, end, scope, audit_only=False):
    keys = [(r[0], r[1]) for r in rows]
    if len(keys) != len(set(keys)):
        raise ValueError("Duplicate security/session within batch")
    batch_id = digest(json.dumps([source, checksum, start, end, scope, sorted(keys)]).encode())
    if not audit_only:
        init(conn)
        with conn:
            if conn.execute("SELECT 1 FROM phase2a_price_batches WHERE batch_id=?", (batch_id,)).fetchone():
                return {"rows": len(rows), "status": "already_ingested", "batch_id": batch_id}
            for row in rows:
                prior = conn.execute("SELECT * FROM phase2a_raw_prices WHERE security_id=? AND session=?", row[:2]).fetchone()
                if prior and tuple(prior)[2:9] != row[2:9]:
                    raise ValueError(f"Conflicting security/session observation: {row[:2]}")
                if not prior:
                    conn.execute("INSERT INTO phase2a_raw_prices VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", row)
            conn.execute("INSERT INTO phase2a_price_batches VALUES (?,?,?,?,?,?,?)",
                         (batch_id, source, checksum, start, end, scope, len(rows)))
    return {"rows": len(rows), "status": "audited" if audit_only else "ingested", "batch_id": batch_id}


def repository_rows(path, start, end, checksum):
    """Stage observed OHLCV with its original source. Symbol identity is tactical only."""
    with read_only(path) as conn:
        conn.row_factory = sqlite3.Row
        rows = []
        for row in conn.execute("SELECT * FROM stock_prices_daily WHERE date BETWEEN ? AND ? ORDER BY date,symbol",
                                (start, end)):
            timestamp(row["fetched_at"])
            rows.append(("SYMBOL:" + row["symbol"], session(row["date"]), row["symbol"],
                         *validate_ohlcv(row), row["fetched_at"], row["source"], "repository_symbol_only", checksum))
        return rows


def authorized_rows(contents, evidence, start, end, checksum):
    """Validate normalized CSV against a separately documented identity/session manifest."""
    if evidence.get("sha256") != checksum or not evidence.get("source") or not evidence.get("usage_basis"):
        raise ValueError("Source, usage basis and matching source checksum are required")
    sessions = {session(day) for day in evidence["sessions"]}
    mappings = evidence["identity_mappings"]
    strict = evidence.get("qualification_schema") == 1
    closes = qualified_session_closes(evidence, start, end, sessions) if strict else {}
    scope = set(evidence["security_ids"])
    rows = []
    for row in csv.DictReader(io.StringIO(contents.decode("utf-8-sig"))):
        day = session(row["session"])
        isin, symbol = row["isin"], row["symbol"]
        if not start <= day <= end or isin not in scope:
            continue
        if day not in sessions or not valid_isin(isin) or row["series"] != "EQ":
            raise ValueError(f"Invalid EQ identity or exchange session: {isin} {day}")
        matches = [m for m in mappings if m["symbol"] == symbol and m["start"] <= day <= m["end"]]
        if len(matches) != 1 or matches[0]["isin"] != isin:
            raise ValueError(f"Unverified symbol/ISIN mapping: {symbol} {isin} {day}")
        stamp = timestamp(row["available_at"])
        if strict:
            mapping = matches[0]
            reverse = [m for m in mappings if m["isin"] == isin and m["start"] <= day <= m["end"]]
            if (len(reverse) != 1 or mapping.get("series") != "EQ" or mapping.get("instrument_type") != "equity"
                    or not mapping.get("source") or timestamp(mapping["available_at"]) > stamp):
                raise ValueError(f"Ambiguous or late identity evidence: {symbol} {day}")
            if stamp < closes[day]:
                raise ValueError(f"Final observation precedes session close: {day}")
        from chronology import IST
        if stamp.astimezone(IST).date().isoformat() < day:
            raise ValueError(f"Price marked available before its session: {day}")
        rows.append((isin, day, symbol, *validate_ohlcv(row), row["available_at"],
                     evidence["source"], "dated_isin_eq", checksum))
    return rows


def qualified_session_closes(evidence, start, end, sessions):
    """Validate a complete reviewed cash-market calendar, including closed days."""
    from datetime import date, timedelta
    from chronology import IST
    rows = {}
    closes = {}
    for row in evidence["calendar"]:
        day = session(row["date"])
        if day in rows or not row.get("source") or row.get("status") not in {"closed", "regular", "special"}:
            raise ValueError(f"Invalid calendar evidence: {day}")
        rows[day] = row
        if row["status"] != "closed":
            close = timestamp(row["close"])
            if close.astimezone(IST).date().isoformat() != day:
                raise ValueError(f"Close does not match exchange session: {day}")
            closes[day] = close
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    expected = {(first + timedelta(days=i)).isoformat() for i in range((last-first).days+1)}
    if not expected <= rows.keys() or sessions != set(closes):
        raise ValueError("Calendar has missing dates or inconsistent session scope")
    return closes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, choices=("repository-sqlite", "authorized-eq-csv"))
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--start", required=True, type=session)
    parser.add_argument("--end", required=True, type=session)
    parser.add_argument("--scope", required=True, choices=("live-model", "manifest-isin"))
    parser.add_argument("--destination", type=Path)
    parser.add_argument("--audit-only", action="store_true")
    args = parser.parse_args()
    if args.start > args.end:
        parser.error("start must be on or before end")
    if not args.audit_only and (not args.destination or args.destination.resolve() == args.input.resolve()
                               or args.destination.resolve().is_relative_to(ROOT)):
        parser.error("use an isolated destination outside the checkout")
    contents = args.input.read_bytes()
    checksum = digest(contents)
    if args.source == "repository-sqlite" and args.scope == "live-model":
        rows = repository_rows(args.input, args.start, args.end, checksum)
        batch_checksum = checksum
    elif args.source == "authorized-eq-csv" and args.scope == "manifest-isin" and args.evidence:
        evidence_bytes = args.evidence.read_bytes()
        rows = authorized_rows(contents, json.loads(evidence_bytes), args.start, args.end, checksum)
        batch_checksum = digest(contents + evidence_bytes)
    else:
        parser.error("source/scope mismatch or missing --evidence")
    db = ":memory:" if args.audit_only else str(args.destination)
    with sqlite3.connect(db) as conn:
        result = write_batch(conn, rows, args.source, batch_checksum, args.start, args.end, args.scope, args.audit_only)
    print(json.dumps({**result, "source_sha256": checksum, "batch_evidence_sha256": batch_checksum,
                      "first_session": min((r[1] for r in rows), default=None),
                      "last_session": max((r[1] for r in rows), default=None),
                      "sessions": len({r[1] for r in rows}), "securities": len({r[0] for r in rows})}))


if __name__ == "__main__":
    main()
