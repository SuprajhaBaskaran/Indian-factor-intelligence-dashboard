"""Validate staged artifacts and switch one immutable snapshot pointer."""
import argparse
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import sqlite3
import uuid

from historical_ingestion import read_only

REQUIRED = set("""regime_predictions factor_baskets factor_returns factor_diagnostics factor_allocations
allocation_decisions portfolio_targets rebalance_trades stock_signal_events stock_prices
backtest_portfolio backtest_summary market_index macro_monthly news_features news_features_daily
news_articles_raw sector_index stocks data_inventory stock_prices_daily valuation_quotes
market_freshness monthly_decision_previews backtest_chronological_coverage decision_run_timing
experiment_manifest research_news_availability""".split())
OBJECTS = {"market_freshness", "backtest_chronological_coverage", "decision_run_timing",
           "experiment_manifest", "research_news_availability", "eod_refresh_status"}
BASELINE = {"backtest_performance_report", "backtest_cost_scenarios", "backtest_stock_level_summary",
            "historical_universe_resolution", "nifty500_data_audit", "recommendation_universes"}
OPERATIONAL = {"decision_run_timing", "experiment_manifest", "langgraph_run_report", "eod_refresh_status"}


def sha(blob):
    return hashlib.sha256(blob).hexdigest()


def read(blob):
    def invalid(value):
        raise ValueError(f"Non-JSON number: {value}")
    return json.loads(blob, parse_constant=invalid)


def write(path, value):
    path.write_text(json.dumps(value, sort_keys=True, allow_nan=False), encoding="utf-8")


@contextmanager
def writer_lock(root):
    lock = root / ".publication.lock"
    lock.mkdir()
    try:
        yield
    finally:
        lock.rmdir()


def active_pointer(root):
    path = root / "snapshot-pointer.json"
    return read(path.read_bytes()) if path.exists() else None


def active_history(root, staging):
    pointer = active_pointer(root)
    if not pointer:
        return
    generation = pointer["generation_id"]
    if not re.fullmatch(r"[a-f0-9]{32}", generation):
        raise ValueError("Invalid active generation")
    source = root / "snapshots" / generation
    validate_generation(source, pointer)
    staging.mkdir(parents=True, exist_ok=True)
    for name in ("allocation_decisions", "factor_allocations"):
        shutil.copyfile(source / f"{name}.json", staging / f"{name}.json")


def semantic_checks(data):
    for name in REQUIRED:
        if name not in data:
            raise ValueError(f"Missing required artifact: {name}")
        if not isinstance(data[name], dict if name in OBJECTS else list):
            raise ValueError(f"Invalid artifact schema: {name}")
    for name in ("stock_prices", "sector_index", "regime_predictions", "stocks"):
        if not data[name] or any(not isinstance(r, dict) for r in data[name]):
            raise ValueError(f"Missing source observations: {name}")
    if any(r.get("price_basis") != "monthly_close_only" or
           any(r.get(key) is not None for key in ("open","high","low","adjusted_close"))
           for r in data["stock_prices"]):
        raise ValueError("Monthly observations contain unsupported OHLC")
    if any(r.get("stock_execution_available") is not False or r.get("decision_status") == "preview"
           for r in data["allocation_decisions"]):
        raise ValueError("Unsupported stock action or mixed preview history")
    decisions = {r["month"] for r in data["allocation_decisions"]}
    if decisions != {r["month"] for r in data["factor_allocations"]} or any(
        row["decision"]["month"] in decisions or row["decision"]["decision_status"] != "preview"
        or row["decision"].get("execution_date") or row["decision"].get("stock_execution_available") is not False
        for row in data["monthly_decision_previews"]
    ):
        raise ValueError("Allocation and preview calendars disagree")
    if not data["backtest_chronological_coverage"].get("available") and (
        data["backtest_summary"] or data["backtest_portfolio"]
    ):
        raise ValueError("Evaluation data published without verified coverage")
    daily = {(r["symbol"], r["session_date"]): r for r in data["stock_prices_daily"]}
    if len(daily) != len(data["stock_prices_daily"]):
        raise ValueError("Duplicate daily observations")
    from historical_ingestion import validate_ohlcv
    for row in daily.values():
        validate_ohlcv(row)
    for row in data["valuation_quotes"]:
        price = row.get("raw_price")
        raw = daily.get((row["symbol"], row["session_date"]), {})
        if (price is not None and (not math.isfinite(price) or price <= 0 or price != raw.get("close"))
                or row.get("execution_planning_permitted") is not False):
            raise ValueError("Quote differs from raw observation or claims unsupported execution")


def readiness(data):
    states = {}
    as_of = data["market_freshness"]["as_of"]
    def put(name, state, date, count, reasons, uses):
        states[name] = {"status": state, "observation_date": date, "evaluation_cutoff": as_of,
                        "coverage": count, "missing_requirements": reasons, "reason_codes": reasons,
                        "permitted_uses": uses}
    latest = data["market_freshness"]["eod"].get("latest_date")
    quotes = data["valuation_quotes"]
    observed = data["stock_prices_daily"]
    put("current_market_quotes", "partial" if quotes else "unavailable", latest, len(quotes),
        ["IDENTITY_UNVERIFIED"] + ([] if data["market_freshness"]["status"] == "fresh" else ["FRESHNESS_UNVERIFIED"]), ["dated quote inspection"])
    put("daily_price_history", "ready" if observed else "unavailable", latest, len(observed), [], ["observed OHLCV"])
    put("sector_analytics", "partial", None, len(data["sector_index"]), ["OBSERVATION_DAY_UNVERIFIED"], ["dated historical sector context"])
    put("market_regime_research", "partial", None, len(data["regime_predictions"]), ["STRICT_VINTAGES_INCOMPLETE"], ["research"])
    put("strategic_allocation", "partial", None, len(data["factor_allocations"]), ["VERIFIED_STOCK_EXECUTION_UNAVAILABLE"], ["research decisions and previews"])
    put("stock_factor_scores", "partial", None, len(data["factor_baskets"]), ["STRICT_BASKET_LINEAGE_INCOMPLETE"], ["research"])
    for name in ("executable_portfolio_targets", "personalized_trade_sizing", "daily_stock_health", "stock_replacement",
                 "historical_executable_stock_evaluation"):
        put(name, "unavailable", None, 0, ["COMPONENT_REQUIREMENTS_UNMET"], [])
    common = data["backtest_chronological_coverage"].get("common_outer_periods", 0)
    put("historical_factor_evaluation", "partial" if common else "unavailable", None, common,
        [] if common else ["NO_VERIFIED_COMMON_OUTER_PERIODS"], ["verified factor comparison"] if common else [])
    return states


def validate_generation(path, pointer):
    blob = (path / "manifest.json").read_bytes()
    if sha(blob) != pointer["manifest_sha256"]:
        raise ValueError("Snapshot manifest checksum mismatch")
    manifest = read(blob)
    if manifest["schema_version"] != 1 or manifest["generation_id"] != pointer["generation_id"]:
        raise ValueError("Mixed generation identifiers")
    data = {}
    for name, entry in manifest["artifacts"].items():
        if not re.fullmatch(r"[a-z0-9_]+", name) or entry["generation_id"] != manifest["generation_id"]:
            raise ValueError("Mixed generation or invalid artifact path")
        contents = (path / f"{name}.json").read_bytes()
        if sha(contents) != entry["sha256"] or len(contents) != entry["size"]:
            raise ValueError(f"Artifact checksum mismatch: {name}")
        data[name] = read(contents)
    semantic_checks(data)
    return manifest


def publish(staging, root, database, code_revision, baseline=None, require_refresh=False, before_switch=None):
    root.mkdir(parents=True, exist_ok=True)
    with writer_lock(root):
        generation = uuid.uuid4().hex
        snapshots = root / "snapshots"
        snapshots.mkdir(exist_ok=True)
        pending = snapshots / (".staging-" + generation)
        pending.mkdir()
        pointer_tmp = root / (".pointer-" + generation)
        try:
            data, artifacts = {}, {}
            for source, kind in ((staging, "generated"), (baseline, "historical_baseline")):
                if source is None:
                    continue
                for file in sorted(source.glob("*.json")):
                    name = file.stem
                    if not re.fullmatch(r"[a-z0-9_]+", name) or name == "manifest" or (
                        kind == "historical_baseline" and (name not in BASELINE or name in data)
                    ):
                        continue
                    blob = file.read_bytes()
                    loaded = read(blob)
                    data[name] = loaded
                    (pending / file.name).write_bytes(blob)
                    rows = loaded if isinstance(loaded, list) else []
                    dates = {"observation_from": min((r["session_date"] for r in rows if isinstance(r,dict) and r.get("session_date")), default=None),
                             "observation_through": max((r["session_date"] for r in rows if isinstance(r,dict) and r.get("session_date")), default=None),
                             "month_bucket_through": max((r["month"] for r in rows if isinstance(r,dict) and r.get("month")), default=None),
                             "evaluation_through": max((r["return_end_date"] for r in rows if isinstance(r,dict) and r.get("return_end_date")), default=None)}
                    artifacts[name] = {"sha256": sha(blob), "size": len(blob), "generation_id": generation,
                                       "scope": kind, "baseline_version": sha(blob) if kind == "historical_baseline" else None, **dates}
            semantic_checks(data)
            refresh = data.get("eod_refresh_status", {})
            if require_refresh and (refresh.get("status") != "ok" or
                                    refresh.get("resolved_date") != data["market_freshness"]["eod"].get("latest_date") or
                                    data["market_freshness"]["status"] in {"stale","verification_failed"} or
                                    not data["stock_prices_daily"]):
                raise ValueError("Refresh failed, stale, or has no observed stock data")
            with closing(read_only(database)) as conn:
                if conn.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                    raise ValueError("Snapshot database integrity failed")
            db_hash = sha(database.read_bytes())
            timing = data["decision_run_timing"]
            inputs = timing.get("input_sha256", {})
            if inputs.get("sqlite") not in {None, db_hash} or require_refresh and inputs.get("sqlite") != db_hash:
                raise ValueError("Generation database fingerprint differs from staged database")
            data_version = sha(json.dumps([db_hash, inputs], sort_keys=True).encode())
            manifest = {"schema_version": 1, "generation_id": generation, "data_version": data_version,
                        "model_configuration_version": "phase1-causal-v2", "database_sha256": db_hash,
                        "input_sources": inputs, "code_revision": code_revision,
                        "information_cutoff": timing["information_as_of"], "generated_at": timing.get("decision_generated_at"),
                        "readiness": readiness(data), "artifacts": artifacts}
            write(pending / "manifest.json", manifest)
            pointer = {"schema_version": 1, "generation_id": generation,
                       "manifest_sha256": sha((pending / "manifest.json").read_bytes()),
                       "published_at": datetime.now(timezone.utc).isoformat()}
            validate_generation(pending, pointer)
            pending.rename(snapshots / generation)
            write(pointer_tmp, pointer)
            if before_switch:
                before_switch()
            os.replace(pointer_tmp, root / "snapshot-pointer.json")
            return manifest
        finally:
            if pending.exists():
                shutil.rmtree(pending)
            pointer_tmp.unlink(missing_ok=True)


def semantic_manifest(manifest):
    return {**{k:v for k,v in manifest.items() if k not in {"generation_id", "generated_at","artifacts"}},
            "artifacts": {name: {k:v for k,v in entry.items() if k != "generation_id"}
                          for name,entry in manifest["artifacts"].items() if name not in OPERATIONAL}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public-root", type=Path, required=True)
    parser.add_argument("--staging", type=Path, required=True)
    parser.add_argument("--database", type=Path)
    parser.add_argument("--baseline", type=Path)
    parser.add_argument("--code-revision", default="development")
    parser.add_argument("--seed-history", action="store_true")
    parser.add_argument("--require-refresh", action="store_true")
    args = parser.parse_args()
    if args.seed_history:
        active_history(args.public_root, args.staging)
    elif args.database:
        result = publish(args.staging, args.public_root, args.database, args.code_revision, args.baseline, args.require_refresh)
        print(result["generation_id"])
    else:
        parser.error("--database required for publication")


if __name__ == "__main__":
    main()
