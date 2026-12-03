"""Audit repository history and prepare an isolated Phase 1 replay input bundle."""

import argparse
from collections import Counter
from datetime import datetime
import json
import math
from pathlib import Path
import sqlite3
from statistics import stdev

import chronology
from ensemble_optimizer import FACTOR_KEYS
from historical_ingestion import ROOT, digest, read_only, session, validate_ohlcv
from historical_outcomes import benchmark_rows, build_outcomes

PUBLIC = ROOT / "public" / "data"
SCOPE = "NIFTY 200"


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def save(path, obj):
    path.write_text(json.dumps(obj, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def quote_records(conn):
    return {(isin, day): {"open": price, "available_at": stamp}
            for isin, day, price, stamp in conn.execute(
                "SELECT security_id,session,open,available_at FROM phase2a_raw_prices WHERE identity_basis='dated_isin_eq'")}


def build_market_features(timing, benchmark, sessions):
    """Named close-return features from consecutive verified month-end levels."""
    output = []
    for month, signal in sorted(timing.items()):
        day = signal["signal_date"]
        if not day:
            continue
        current = benchmark[day]
        cutoff = signal["information_cutoff"]
        year, number = map(int, month.split("-"))
        row = {"month": month, "observation_date": day, "available_at": current["available_at"]}
        for lag in (1, 3, 6, 12):
            old_year, old_number = divmod(year * 12 + number - 1 - lag, 12)
            old_month = f"{old_year:04d}-{old_number + 1:02d}"
            old_timing = timing.get(old_month, {})
            old_day = old_timing.get("signal_date")
            if old_day and chronology.available_by(benchmark[old_day]["available_at"], cutoff):
                row[f"nifty_{lag}m_return"] = float(current["close"]) / float(benchmark[old_day]["close"]) - 1
        observed_month = sorted(day for day in sessions if day[:7] == month and day <= row["observation_date"])
        if len(observed_month) >= 3 and all(
            day in benchmark and chronology.available_by(benchmark[day]["available_at"], cutoff)
            for day in observed_month
        ):
            closes = [float(benchmark[day]["close"]) for day in observed_month]
            row["realized_volatility"] = stdev(b / a - 1 for a, b in zip(closes, closes[1:])) * math.sqrt(252)
        output.append(row)
    return output


def source_inventory(conn):
    specs = {
        "stock_prices_daily": ("date", "symbol", "daily", "Observed OHLCV; symbol only; fetched_at is retrieval time."),
        "market_index_daily": ("date", "index_name", "daily", "Yahoo fallback for Nifty 200; no official reconciliation."),
        "stock_prices_monthly": ("month", "symbol", "monthly", "Legacy close proxy; no executable opening auction."),
        "market_index_monthly": ("month", "index_name", "monthly", "Monthly close proxy and unverified vintage."),
        "factor_scores_monthly": ("month", "symbol", "monthly", "Derived scores; no row-level frozen strategy evidence."),
        "fundamentals_monthly": ("month", "symbol", "monthly", "Available date and source_file; original filing/vintage not reconciled."),
        "regime_features_monthly": ("month", None, "monthly", "Legacy feature vintages unverified."),
        "macro_monthly": ("month", None, "monthly", "No release timestamp or revision lineage."),
        "sector_index_monthly": ("month", "index_name", "monthly", "Research context; sector export mismatch deferred."),
        "news_features_monthly": ("month", None, "monthly", "Publication lineage unverified; strict replay excludes."),
        "news_articles_raw": ("published_at", "source", "article", "Display context only; historical archive availability unverified."),
        "eod_refresh_runs": ("started_at", None, "run", "Operational retrieval evidence, not original release metadata."),
        "data_inventory": (None, None, "file", "Inventory mentions external files; it does not contain their contents."),
    }
    result = {}
    for table, (time, entity, frequency, limits) in specs.items():
        fields = (f"min({time}),max({time})" if time else "NULL,NULL")
        count, first, last, entities = conn.execute(
            f"SELECT count(*),{fields},{f'count(distinct {entity})' if entity else 'NULL'} FROM {table}"
        ).fetchone()
        result[table] = {
            "rows": count, "first": first, "last": last, "entities": entities, "frequency": frequency,
            "columns": [r[1] for r in conn.execute(f"PRAGMA table_info({table})")],
            "indexes": [r[1] for r in conn.execute(f"PRAGMA index_list({table})")],
            "provenance_and_limitations": limits,
        }
    result["fundamentals_monthly"]["availability_checks"] = dict(zip(
        ("missing_or_invalid", "after_row_month", "first_available", "last_available"), conn.execute(
            "SELECT sum(date(available_date) IS NULL),sum(date(available_date)>date(month)),"
            "min(available_date),max(available_date) FROM fundamentals_monthly").fetchone()))
    historical = load_json(PUBLIC / "historical_price_data_report.json")
    archive = load_json(ROOT / "data_input" / "nse_trading_universe.json")
    result["reported_historical_raw_archive"] = {
        key: historical[key] for key in ("coverage_start", "coverage_end", "source_rows", "daily_rows",
                                        "source_isins", "session_count", "membership_snapshots",
                                        "corporate_actions", "unmatched_actions", "execution_price_lineage_count")
    } | {"raw_archive_present": (ROOT / "historical_data" / "nse_cm_bhavcopy_daily.parquet").is_file(),
         "use": "Provenance leads and baseline scope only"}
    result["exchange_trading_archive"] = {
        key: archive[key] for key in ("archive_floor", "archive_ceiling", "months_covered",
                                     "symbols_observed", "source")
    } | {"failed_months": len(archive["failed_months"]), "use": "Trading eligibility proxy; no index membership or execution opens"}
    result["nifty500_discovery"] = {"use": "Current discovery only",
                                    "source": "data_input/ind_nifty500list.csv",
                                    "historical_membership_verified": False}
    return result


def period_coverage(conn, timing, outcomes, rejected, benchmark):
    history = load_json(PUBLIC / "historical_universe_resolution.json")
    legacy = {r["signal_date"][:7]: r for r in load_json(PUBLIC / "backtest_stock_level.json")
              if r.get("signal_date")}
    def group(table, date_field, predicate="1"):
        return {month: count for month, count in conn.execute(
            f"SELECT substr({date_field},1,7), count(*) FROM {table} WHERE {predicate} GROUP BY 1")}
    stock_counts = group("stock_prices_daily", "date")
    benchmark_counts = group("market_index_daily", "date", "index_name='NIFTY 200'")
    monthly_counts = group("factor_scores_monthly", "month")
    proxy = {row["month"]: row for row in load_json(PUBLIC / "factor_returns.json")}
    outcome_map = {row["signal_month"]: row for row in outcomes}
    records = []
    for month, signal in sorted(timing.items()):
        resolution = history.get(month, {})
        lead = legacy.get(month, {})
        start = signal["execution_date"]
        end = timing.get(chronology.month_after(month), {}).get("execution_date")
        candidate_start = start or lead.get("execution_date")
        candidate_end = end or legacy.get(chronology.month_after(month), {}).get("execution_date")
        prices = {}
        for day in (candidate_start, candidate_end):
            if day:
                raw, with_timestamp = conn.execute(
                    "SELECT count(open),count(fetched_at) FROM stock_prices_daily WHERE date=?", (day,)
                ).fetchone()
                prices[day] = {"local_symbol_opens": raw, "local_retrieval_timestamps": with_timestamp,
                               "verified_benchmark_open": day in benchmark,
                               "staged_dated_isin_opens": conn.execute(
                                   "SELECT count(*) FROM phase2a_raw_prices WHERE session=? AND identity_basis='dated_isin_eq'",
                                   (day,)).fetchone()[0],
                               "local_nifty_200_opens": conn.execute(
                                   "SELECT count(open) FROM market_index_daily WHERE date=? AND index_name='NIFTY 200'",
                                   (day,)).fetchone()[0]}
        observation = outcome_map.get(month, {})
        records.append({
            **signal,
            "required_information_cutoff": signal["information_cutoff"] if signal["signal_date"] else None,
            "required_exit_session": end, "legacy_signal_date_unverified": resolution.get("signal_date") or lead.get("signal_date"),
            "legacy_cutoff_unverified": lead.get("information_cutoff"),
            "legacy_execution_dates_unverified": [lead.get("execution_date"),
                legacy.get(chronology.month_after(month), {}).get("execution_date")],
            "local_stock_daily_rows_in_signal_month": stock_counts.get(month, 0),
            "local_benchmark_rows_in_signal_month": benchmark_counts.get(month, 0),
            "local_factor_score_rows": monthly_counts.get(month, 0),
            "legacy_close_proxy_sleeves": [key for key in FACTOR_KEYS
                if proxy.get(chronology.month_after(month), {}).get(key + "_return") is not None],
            "verified_sleeves": [key for key in FACTOR_KEYS if observation.get(key + "_return") is not None],
            "execution_observations": prices,
            "verified_outcome_available_at": observation.get("outcome_available_at"),
            "membership_snapshot_date_unverified": resolution.get("snapshot_date"),
            "members_resolved_in_legacy_report": resolution.get("matched_count"),
            "members_unresolved_in_legacy_report": resolution.get("unresolved_count"),
            "membership_and_adjustment": "Validated bundle required; legacy summary is not a security/session action ledger.",
            "first_rejection_rule": rejected.get(month),
            "unverified_independent_inputs": [] if observation else [
                "complete dated constituent and basket evidence", "ISIN execution opens",
                "official price benchmark opens", "corporate-action interval coverage", "outcome availability"],
        })
    return records


def readiness(as_of, stock_rows, stock_sessions, eligible, verified, common, feature_count):
    def component(status, coverage, required, available, missing, codes, permitted, prohibited):
        return dict(status=status, evaluated_at=as_of, coverage=coverage, required_inputs=required,
                    available_inputs=available, missing_inputs=missing, reason_codes=codes,
                    permitted_uses=permitted, prohibited_uses=prohibited)
    return {
        "regime_detection": component("partial", {"verified_feature_months": feature_count},
            ["timely exchange session and named market features"], ["legacy causal research inputs"],
            ["verified feature vintages and warm-up history"], ["STRICT_FEATURE_HISTORY_INCOMPLETE"],
            ["descriptive research"], ["strict regime claim"]),
        "factor_scoring": component("partial", {"live_scope": 189},
            ["dated membership, score inputs and corporate actions"], ["legacy scores and fundamental dates"],
            ["verified historical constituent and score lineage"], ["POINT_IN_TIME_SCORE_LINEAGE_MISSING"],
            ["research scores"], ["verified historical investability"]),
        "strategic_allocation": component("partial", {"eligible_signals": eligible, "realized": verified},
            ["verified signals and enough realized training and validation outcomes"], ["tested Phase 1 fallback"],
            ["verified training and holdout depth"], ["STRICT_TRAINING_DEPTH_UNAVAILABLE"],
            ["research previews and fallback"], ["executable allocation claim"]),
        "current_stock_quote_availability": component("partial" if stock_rows else "unavailable",
            {"raw_rows": stock_rows, "sessions": stock_sessions},
            ["positive raw OHLCV, session, identity and freshness"], ["recorded raw source and retrieval timestamps"],
            ["historical ISIN mapping and independent use-time session/freshness verification"],
            ["SYMBOL_ONLY_SOURCE"], ["dated raw quote inspection"], ["unverified live quote or execution"]),
        "personalized_trade_sizing": component("unavailable", {}, ["fresh mapped raw quote and validated sizing controls"],
            ["dated raw quotes"], ["validated user and stock-level execution path"], ["SIZING_NOT_IN_SCOPE"],
            [], ["personalized orders"]),
        "daily_stock_risk_monitoring": component("partial", {"observed_sessions": stock_sessions},
            ["consecutive dated prices and action lineage"], ["raw session observations"],
            ["action-adjusted daily return and session coverage"], ["DAILY_ADJUSTMENT_UNVERIFIED"],
            ["price coverage checks"], ["automated risk or sell alerts"]),
        "stock_replacement_analysis": component("unavailable", {}, ["eligible peer histories, comparable scores and costs"],
            ["discovery candidates"], ["verified peer comparisons and suitability"], ["REPLACEMENT_NOT_IN_SCOPE"],
            ["discovery"], ["replacement recommendation"]),
        "historical_factor_evaluation": component("partial" if verified else "unavailable", {"verified": verified, "common_outer": common},
            ["all sleeve and benchmark outcomes on common outer periods"], ["committed legacy reports"],
            ["adequate verified aligned outcomes"], ["OUTER_VALIDATION_UNVERIFIED"], ["baseline inspection"],
            ["current performance or continuous compounding claims"]),
        "historical_executable_stock_evaluation": component("unavailable", {},
            ["ISIN-level targets, adjusted execution-open returns, cash and turnover"], ["118 legacy period summaries"],
            ["historical raw archive and action lineage"], ["ISIN_EXECUTION_PATH_MISSING"], ["baseline inspection"],
            ["executable stock performance claims"]),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--replay-output", type=Path, required=True)
    parser.add_argument("--as-of", required=True)
    parser.add_argument("--bundle", type=Path)
    args = parser.parse_args()
    db = args.database.resolve()
    output = args.output.resolve()
    replay = args.replay_output.resolve()
    if any(path.is_relative_to(ROOT) for path in (db, output, replay)):
        parser.error("use an isolated SQLite copy and output outside the checkout")
    if datetime.fromisoformat(args.as_of).utcoffset() is None:
        parser.error("as-of requires a timezone offset")
    output.mkdir(parents=True, exist_ok=True)
    replay.mkdir(parents=True, exist_ok=True)
    bundle_bytes = args.bundle.read_bytes() if args.bundle else b""
    bundle = json.loads(bundle_bytes) if bundle_bytes else {}
    calendar = bundle.get("calendar", {"sessions": [], "first_complete_month": None})
    sessions = list(map(session, calendar["sessions"]))
    if len(set(sessions)) != len(sessions) or (bundle and (not calendar.get("source") or not bundle.get("usage_basis"))):
        raise ValueError("Exchange calendar provenance, unique sessions and usage basis required")
    benchmark = benchmark_rows(bundle, set(sessions))
    with read_only(db) as conn:
        months = [row[0] for row in conn.execute("SELECT DISTINCT substr(month,1,7) FROM regime_features_monthly ORDER BY 1")]
        stock_rows, stock_sessions = conn.execute("SELECT count(*), count(distinct session) FROM phase2a_raw_prices").fetchone()
        verified_quotes = quote_records(conn)
        observed = list(benchmark) if bundle else [day for day, stamp in conn.execute(
            "SELECT date,fetched_at FROM market_index_daily WHERE index_name='NIFTY 200'")
            if chronology.available_by(stamp, args.as_of)]
        timely = [day for day, row in benchmark.items() if chronology.available_by(
            row["available_at"], chronology.end_of_day(day))
            and chronology.available_by(row["available_at"], args.as_of)]
        timing = chronology.decision_calendar(months, sessions, observed, args.as_of,
                                               calendar.get("first_complete_month"), timely)
        outcomes, rejected = build_outcomes(timing, verified_quotes, bundle, benchmark, args.as_of)
        features = build_market_features(timing, benchmark, sessions)
        records = period_coverage(conn, timing, outcomes, rejected, benchmark)
        inventory = source_inventory(conn)
        integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
    if integrity != "ok":
        raise ValueError(f"SQLite integrity check failed: {integrity}")
    if bundle:
        # Accepted official observations are available to the shared Phase 1
        # calendar gate. Keep this write confined to the isolated copy.
        with sqlite3.connect(db) as conn:
            for day, row in sorted(benchmark.items()):
                if chronology.available_by(row["available_at"], args.as_of):
                    conn.execute("INSERT OR REPLACE INTO market_index_daily "
                                 "(date,index_name,open,high,low,close,source,fetched_at) VALUES (?,?,?,?,?,?,?,?)",
                                 (day, SCOPE, *validate_ohlcv(row, with_volume=False)[:4],
                                  row["source"], row["available_at"]))
    finalized = sum(row["decision_status"] == "finalized" for row in records)
    openings = sum(row["execution_date"] is not None and row["required_exit_session"] is not None for row in records)
    complete = [row for row in outcomes if row["universe_equal_weight_turnover"] is not None]
    from ensemble_optimizer import eligible_history, select_for_outer_decision
    verified = {r["signal_month"]: {**r, "month": r["signal_month"]} for r in outcomes}
    estimated = frozen = outer = 0
    selection = None
    comparable = {r["signal_month"] for r in complete}
    for month, signal in sorted(timing.items()):
        if signal["decision_status"] != "finalized":
            continue
        cutoff = signal["information_cutoff"]
        estimated += len(eligible_history(verified, cutoff, month)) >= 12
        if selection is None:
            selection = select_for_outer_decision(verified, timing, month, cutoff)
        if selection:
            frozen += 1
            outer += month in comparable
    coverage = {
        "as_of": args.as_of, "bundle_sha256": digest(bundle_bytes) if bundle_bytes else None, "sqlite_integrity": integrity,
        "funnel": {"candidate_signal_buckets": len(months), "verified_calendar_supplied": bool(sessions),
                   "timely_finalized_signals": finalized, "paired_execution_dates": openings,
                   "verified_sleeve_and_benchmark_outcomes": len(outcomes), "common_with_turnover": len(complete),
                   "signals_with_training_depth": estimated, "inner_validation_periods": len((selection or {}).get("validation_months", [])),
                   "outer_signals_with_frozen_parameters": frozen, "common_outer_periods": outer},
        "rejections_by_first_rule": Counter(rejected.values()), "periods": records,
    }
    save(output / "historical_coverage.json", coverage)
    save(output / "data_inventory.json", inventory)
    save(output / "component_readiness.json", readiness(args.as_of, stock_rows, stock_sessions, finalized,
                                                        len(outcomes), outer, len(features)))
    save(replay / "trading_calendar.json", {**calendar, "verified_observation_sessions": sorted(timely)})
    save(replay / "verified_regime_features.json", features)
    save(replay / "verified_outcomes.json", outcomes)
    print(json.dumps(coverage["funnel"]))


if __name__ == "__main__":
    main()
