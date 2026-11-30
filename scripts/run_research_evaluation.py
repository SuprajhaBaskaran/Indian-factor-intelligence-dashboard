"""Evaluate one immutable, locally available dashboard generation without network reads."""
import argparse
from collections import Counter, defaultdict
from datetime import timedelta, timezone, date
from hashlib import sha256
import json
from math import isclose, log
from pathlib import Path
from statistics import mean, stdev

from research_evaluation import number, timestamp, evaluate_ledger, forecast_metrics, alert_metrics, replacement_metrics, strategy_comparison


def load_snapshot(root):
    pointer = json.loads((root / "snapshot-pointer.json").read_bytes())
    generation = pointer["generation_id"]
    if len(generation) != 32 or not all(c in "0123456789abcdef" for c in generation):
        raise ValueError("Invalid snapshot generation")
    folder = root / "snapshots" / generation
    body = (folder / "manifest.json").read_bytes()
    if sha256(body).hexdigest() != pointer["manifest_sha256"]:
        raise ValueError("Manifest digest mismatch")
    manifest = json.loads(body)
    if manifest["generation_id"] != generation or not timestamp(manifest["information_cutoff"]):
        raise ValueError("Manifest identity or cutoff invalid")
    def artifact(name):
        info = manifest["artifacts"][name]
        payload = (folder / (name + ".json")).read_bytes()
        if info["generation_id"] != generation or len(payload) != info["size"] or sha256(payload).hexdigest() != info["sha256"]:
            raise ValueError(f"Artifact digest or generation mismatch for {name}")
        return json.loads(payload)
    return manifest, artifact


def month_index(month):
    year, month = map(int, month.split("-"))
    return year*12+month


def summarize(values):
    return {"n":len(values),"mean":mean(values) if values else None,
            "sample_sd":stdev(values) if len(values)>1 else None,
            "min":min(values) if values else None,"max":max(values) if values else None}


def regime_diagnostics(rows, market, cutoff):
    included, rejected = [], []
    for row in sorted(rows, key=lambda row:row["month"]):
        p = row.get("stable_posterior")
        row_cutoff = timestamp(row.get("information_cutoff"))
        reason = None
        if row.get("is_warmup"):
            reason = "MODEL_WARMUP"
        elif row_cutoff is None or row_cutoff > cutoff:
            reason = "REGIME_CUTOFF_UNAVAILABLE_OR_LATE"
        elif not p or not all(number(x) and 0 <= x <= 1 for x in p) or not isclose(sum(p),1,abs_tol=1e-8):
            reason = "INVALID_POSTERIOR"
        if reason:
            rejected.append({"month":row["month"],"reason":reason})
        else:
            included.append(row)
    occupancy = Counter(row["regime_label"] for row in included)
    transitions = defaultdict(Counter)
    runs = defaultdict(list)
    previous = None
    active = 0
    for row in included:
        label = row["regime_label"]
        contiguous = previous and month_index(row["month"])-month_index(previous["month"]) == 1
        if contiguous:
            transitions[previous["regime_label"]][label] += 1
        if previous and (not contiguous or previous["regime_label"] != label):
            runs[previous["regime_label"]].append(active)
            active = 0
        active += 1
        previous = row
    if previous:
        runs[previous["regime_label"]].append(active)
    index = {row["month"]:row for row in market if row["index_name"] == "NIFTY 200"}
    groups = {}
    for label, count in sorted(occupancy.items()):
        sample = [r for r in included if r["regime_label"]==label]
        market_rows = [index[r["month"]] for r in sample if r["month"] in index and r["decision_status"]!="preview"]
        groups[label] = {"count":count, "occupancy":count/len(included), "average_observed_run_months":mean(runs[label]),
                         "membership":summarize([max(r["stable_posterior"]) for r in sample]),
                         "entropy_nats":summarize([-sum(p*log(p) for p in r["stable_posterior"] if p>0) for r in sample]),
                         "contemporaneous_index_return":summarize([r["return"] for r in market_rows if number(r.get("return"))]),
                         "contemporaneous_published_index_volatility":summarize([r["volatility"] for r in market_rows if number(r.get("volatility"))]),
                         "transition_counts":dict(transitions[label]),
                         "transition_probabilities":{k:n/sum(transitions[label].values()) for k,n in transitions[label].items()}}
    return {"scored":len(included),"scopes":dict(Counter(r["input_scope"] for r in included)),
            "decision_statuses":dict(Counter(r["decision_status"] for r in included)),
            "months":[r["month"] for r in included],"groups":groups,
            "posterior_series":[{"month":r["month"],"membership":r["stable_posterior"]} for r in included],
            "rejected":rejected,"forward_inference":"unavailable: no verified outcomes"}


def coverage(daily, quotes, manifest):
    cutoff = timestamp(manifest["information_cutoff"])
    cutoff_day = cutoff.astimezone(timezone(timedelta(hours=5, minutes=30))).date()
    grouped = defaultdict(dict)
    excluded = []
    valid_rows = 0
    for row in daily:
        symbol, session = row["symbol"], row["session_date"]
        available = timestamp(row.get("available_at"))
        try:
            session_day = date.fromisoformat(session)
        except (TypeError, ValueError):
            session_day = None
        reason = ("AS_OF_EVIDENCE_UNAVAILABLE" if available is None or available > cutoff else
                  "SESSION_AFTER_CUTOFF_OR_INVALID" if session_day is None or session_day > cutoff_day else
                  "NONPOSITIVE_OR_MISSING_CLOSE" if not number(row.get("close")) or row["close"] <= 0 else
                  "DUPLICATE_SYMBOL_SESSION" if session in grouped[symbol] else None)
        if reason:
            excluded.append({"symbol":symbol,"session":session,"reason":reason})
        else:
            grouped[symbol][session] = row["close"]
            valid_rows += 1
    sessions = sorted({day for history in grouped.values() for day in history})
    depth = {str(n):sum(len(history)>=n for history in grouped.values()) for n in (6,20,21)}
    opportunities = {str(n):sum(max(0,len(history)-n+1) for history in grouped.values()) for n in (6,20,21)}
    movements = defaultdict(list)
    for history in grouped.values():
        closes = [history[day] for day in sorted(history)]
        if len(closes) >= 6:
            movements["5_interval_raw_change"].append(closes[-1]/closes[-6]-1)
        if len(closes) >= 21:
            window = closes[-21:]
            movements["20_interval_raw_change"].append(window[-1]/window[0]-1)
            movements["20_interval_raw_drawdown"].append(window[-1]/max(window)-1)
            movements["20_interval_raw_volatility"].append(stdev(b/a-1 for a,b in zip(window,window[1:])))
    return {"daily_rows":len(daily),"eligible_raw_observations":valid_rows,"symbols":len(grouped),"sessions":len(sessions),
            "first":sessions[0] if sessions else None,"last":sessions[-1] if sessions else None,
            "quotes":len(quotes),"quote_verification":dict(Counter(q["verification"] for q in quotes)),
            "valuation_permitted_quotes":sum(q["valuation_permitted"] is True for q in quotes),
            "execution_permitted_quotes":sum(q["execution_planning_permitted"] is True for q in quotes),
            "descriptive_depth_by_minimum_closes":depth,"descriptive_window_opportunities_as_retrieved":opportunities,
            "latest_raw_window_distributions":{key:summarize(values) for key,values in movements.items()},
            "verified_health":0,"health_classification_insufficient_evidence":len(grouped),
            "health_threshold_sensitivity":"unavailable without verified indicator lineage",
            "raw_observation_exclusions":excluded,
            "raw_window_limit":"Retrospective depth as published. No verified continuity, adjustments, benchmark, or historical decision-time availability is inferred."}


def run(root, inputs=None):
    manifest, load = load_snapshot(root)
    cutoff = timestamp(manifest["information_cutoff"])
    regime = regime_diagnostics(load("regime_predictions"),load("market_index"),cutoff)
    readiness = coverage(load("stock_prices_daily"),load("valuation_quotes"),manifest)
    paths = load("backtest_chronological_coverage")
    outlook = load("forward_outlook")
    if inputs is None and (paths["common_outer_periods"] or outlook["accuracy"]["sleeve_observations"]):
        raise ValueError("Verified outcomes exist. Supply frozen signal/outcome ledgers before evaluation.")
    inputs = inputs or {}
    evaluation_as_of = inputs.get("evaluation_as_of",manifest["information_cutoff"])
    ledgers = {}
    for track in ("strategy","forecast","notifications","replacement"):
        rows = inputs.get(track,[])
        ledgers[track] = evaluate_ledger(rows,evaluation_as_of)
        for row in ledgers[track]:
            # Signal snapshots can precede the outcome release. A separate approved
            # intake supplies immutable row provenance for those snapshots.
            if row["status"] == "eligible" and timestamp(row["cutoff"]) > cutoff:
                row.update(status="rejected",reason="SIGNAL_AFTER_SELECTED_SNAPSHOT_CUTOFF")
    variants = inputs.get("ablation_variants",[])
    benchmark_names = ["dynamic","equal_factor","equal_stock","benchmark"]
    periods = inputs.get("strategy_expected_periods",[])
    strategy = strategy_comparison(ledgers["strategy"],benchmark_names,periods)
    ablations = strategy_comparison(ledgers["strategy"],[*variants,"benchmark"],periods) if variants else {
        "common_real_outer_periods":0,"status":"unavailable","reason":"No aligned, predeclared verified ablation series"}
    return {"mode":"real","snapshot":manifest["generation_id"],"cutoff":manifest["information_cutoff"],
            "configuration":manifest["model_configuration_version"],"readiness":readiness,"regime":regime,
            "evaluation_as_of":evaluation_as_of,"ledgers":ledgers,
            "strategy":{"coverage_source":paths,**strategy},
            "forecast":{"source_type":"Optimizer T+1 numerical sleeve expected return", "reason":outlook["unavailable_reason"],
                        **forecast_metrics(ledgers["forecast"])},
            "notifications":alert_metrics(ledgers["notifications"]),
            "replacement":replacement_metrics(ledgers["replacement"]),
            "ablations":ablations}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot",type=Path)
    parser.add_argument("output",type=Path,help="New isolated path. Existing files are preserved.")
    parser.add_argument("--ledgers",type=Path,help="Independently verified frozen research ledger JSON")
    args = parser.parse_args()
    output = args.output.resolve()
    repo = Path(__file__).resolve().parent.parent
    if output.is_relative_to(repo):
        parser.error("Output must be outside the repository")
    raw = args.ledgers.read_bytes() if args.ledgers else None
    report = run(args.snapshot,json.loads(raw) if raw is not None else None)
    report["ledger_input_sha256"] = sha256(raw).hexdigest() if raw is not None else None
    with output.open("x",encoding="utf-8",newline="\n") as target:
        json.dump(report,target,indent=2,sort_keys=True,allow_nan=False)
        target.write("\n")


if __name__ == "__main__":
    main()
