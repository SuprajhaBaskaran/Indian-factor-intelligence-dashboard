#!/usr/bin/env python3
"""Read-only exchange-session freshness check with optional explicit as-of."""

from __future__ import annotations

import argparse
from datetime import datetime
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import data_freshness  # noqa: E402

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_DB = SCRIPT_DIR.parent / "data_input" / "processed_financial_data.sqlite"

EXIT_CODES = {"fresh": 0, "delayed": 1, "stale": 2, "unavailable": 3, "verification_failed": 4}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", default=str(DEFAULT_DB), help="Path to the SQLite database")
    parser.add_argument("--json", action="store_true", help="Emit JSON instead of text")
    parser.add_argument(
        "--strict", action="store_true",
        help="Treat a medium-severity finding as a failure",
    )
    parser.add_argument("--as-of", type=datetime.fromisoformat)
    args = parser.parse_args()
    if args.as_of and args.as_of.utcoffset() is None:
        parser.error("--as-of requires an offset")

    db = args.db if Path(args.db).exists() else None
    if db is None:
        print(f"Database not found at {args.db}", file=sys.stderr)
        print("Nothing to verify.", file=sys.stderr)
        return 3

    result = data_freshness.assess(db, args.as_of)
    if args.json:
        print(json.dumps(result, indent=2, default=str))
    else:
        print(data_freshness.format_report(result))

    return EXIT_CODES[result["status"]]


if __name__ == "__main__":
    raise SystemExit(main())
