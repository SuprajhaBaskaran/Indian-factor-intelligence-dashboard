"""Freeze an outcome-blind intake cohort and retain blocked research opportunities."""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path

from research_evaluation import number, timestamp
from run_research_evaluation import load_snapshot


def inventory(root, generated_at):
    manifest, load = load_snapshot(root)
    cutoff = timestamp(manifest["information_cutoff"])
    if timestamp(generated_at) is None or timestamp(generated_at) < cutoff:
        raise ValueError("Actual generation time must follow snapshot cutoff")
    daily = load("stock_prices_daily")
    quotes = load("valuation_quotes")
    if any(q["verification"] == "verified" or q.get("valuation_permitted") for q in quotes):
        raise ValueError("This intake report only accepts the observation-only baseline")
    symbols = {row["symbol"] for row in load("stocks")}
    days = defaultdict(set)
    for row in daily:
        available = timestamp(row.get("available_at"))
        if row["symbol"] in symbols and number(row.get("close")) and row["close"] > 0 and available and available <= cutoff:
            days[row["symbol"]].add(row["session_date"])
    cohort = sorted((s for s in days if len(days[s]) >= 21), key=lambda s: (-len(days[s]),s))[:15]
    generation = manifest["generation_id"]

    def row(kind, symbol, candidate=None):
        key = json.dumps([generation,"intake-v1",kind,symbol,candidate])
        return {"signal_id":sha256(key.encode()).hexdigest(),"kind":kind,"symbol":symbol,"isin":None,
                "candidate":candidate,"frozen_universe":cohort,"information_cutoff":manifest["information_cutoff"],
                "generated_at":generated_at,"snapshot_generation":generation,
                "rule_version":"monitor-v1" if kind=="warning" else "replacement-v1",
                "model_configuration":manifest["model_configuration_version"],
                "status":"rejected","outcome":None,"horizon_sessions":20 if kind=="warning" else None,
                "outcome_definition":"First adjusted close at least 10% below trigger close" if kind=="warning" else None,
                "reasons":["EFFECTIVE_IDENTITY_UNVERIFIED","COMPLETE_CALENDAR_UNAVAILABLE","ACTION_COVERAGE_UNAVAILABLE"]}

    observed = sorted(set().union(*days.values()))
    return {"generation":generation,"cutoff":manifest["information_cutoff"],"generated_at":generated_at,
            "cohort":cohort,"cohort_rule":"21 positive observed closes minimum; descending depth, then symbol.",
            "qualified_cohort":[],"symbol_count":len(days),"rows":len(daily),"sessions":len(observed),
            "observed_from":observed[0] if observed else None,"observed_through":observed[-1] if observed else None,
            "quote_verification":dict(Counter(q["verification"] for q in quotes)),
            "excluded":[{"symbol":s,"reason":"BELOW_OBSERVED_DEPTH" if len(days.get(s,[]))<21 else "COHORT_CAP"} for s in sorted(symbols-set(cohort))],
            "opportunities":[row("warning",s) for s in cohort]+[row("replacement",a,b) for a,b in combinations(cohort,2)],
            "note":"Blocked opportunities are neither generated alerts nor negative outcomes. No account records were used."}


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot",type=Path)
    parser.add_argument("output",type=Path)
    args=parser.parse_args()
    if args.output.resolve().is_relative_to(Path(__file__).resolve().parents[1]):
        parser.error("Write to a new isolated output")
    result=inventory(args.snapshot,datetime.now(timezone.utc).isoformat())
    with args.output.open("x",encoding="utf-8") as out:
        json.dump(result,out,indent=2,allow_nan=False)
        out.write("\n")
