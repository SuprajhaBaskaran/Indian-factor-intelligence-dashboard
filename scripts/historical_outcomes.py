"""Construct Phase 1 outcomes from documented, dated historical inputs."""

import math

import chronology
from ensemble_optimizer import FACTOR_KEYS
from historical_ingestion import session, timestamp, valid_isin, validate_ohlcv


class Unavailable(ValueError):
    pass


def latest_stamp(stamps):
    return max(stamps, key=timestamp)


def indexed(rows, key):
    result = {}
    for row in rows:
        value = row[key]
        if value in result:
            raise ValueError(f"Duplicate {key}: {value}")
        result[value] = row
    return result


def constituents(signal, cutoff):
    membership = signal["membership"]
    day = signal["signal_date"]
    ids = membership["isin"]
    if (membership.get("index") != "NIFTY 200" or membership.get("basis") != "historical_as_of"
            or not membership.get("source") or not membership.get("complete")
            or not membership["effective_from"] <= day <= membership["effective_through"]
            or not chronology.available_by(membership.get("available_at"), cutoff)
            or len(ids) != 200 or len(set(ids)) != len(ids) or not all(valid_isin(i) for i in ids)):
        raise Unavailable("membership_not_complete_point_in_time")
    baskets = signal["baskets"]
    sets = {}
    for key in FACTOR_KEYS:
        basket = baskets.get(key, {})
        selected = basket.get("isin", [])
        if (not selected or len(selected) != len(set(selected)) or not set(selected) <= set(ids)
                or not basket.get("lineage") or not chronology.available_by(basket.get("available_at"), cutoff)):
            raise Unavailable(f"{key}_basket_not_point_in_time")
        sets[key] = selected
    return ids, sets


def security_return(isin, start, end, quotes, lineage):
    coverage = lineage.get(isin, {})
    if (not coverage.get("complete") or not coverage.get("source")
            or not coverage["start"] <= start < end <= coverage["end"]):
        raise Unavailable("missing_adjustment_lineage")
    action_dates = set()
    current, multiplier = isin, 1.0
    entry = quotes.get((current, start))
    if entry is None:
        raise Unavailable("missing_entry_open")
    stamps = [entry["available_at"], coverage["available_at"]]
    for event in sorted(coverage.get("actions", []), key=lambda row: row["ex_date"]):
        day = session(event["ex_date"])
        if not start < day <= end:
            continue
        if day in action_dates or event["from_isin"] != current:
            raise Unavailable("ambiguous_corporate_action_chain")
        action_dates.add(day)
        if event["kind"] == "cash_dividend" and event["to_isin"] == current:
            stamps.append(event["available_at"])
            continue
        if event["kind"] not in {"split", "bonus", "consolidation"}:
            raise Unavailable("unsupported_corporate_action")
        factor = float(event["share_factor"])
        current = event["to_isin"]
        if not valid_isin(current) or not math.isfinite(factor) or factor <= 0:
            raise Unavailable("invalid_corporate_action_lineage")
        multiplier *= factor
        stamps.append(event["available_at"])
    exit_quote = quotes.get((current, end))
    if exit_quote is None:
        raise Unavailable("missing_exit_open")
    ret = exit_quote["open"] * multiplier / entry["open"] - 1
    if not math.isfinite(ret) or ret <= -1:
        raise Unavailable("invalid_adjusted_return")
    return ret, latest_stamp(stamps + [exit_quote["available_at"]]), current


def benchmark_rows(bundle, sessions):
    result = indexed(bundle.get("benchmark", []), "session")
    for day, row in result.items():
        available_day = timestamp(row["available_at"]).astimezone(chronology.IST).date().isoformat()
        if (session(day) not in sessions or row.get("index") != "NIFTY 200"
                or row.get("definition") != "price_index" or not row.get("source")
                or available_day < day):
            raise ValueError(f"Invalid benchmark provenance: {day}")
        validate_ohlcv(row, with_volume=False)
    return result


def build_outcomes(timing, quotes, bundle, benchmark, as_of):
    signals = indexed(bundle.get("signals", []), "signal_month")
    lineage = indexed(bundle.get("action_coverage", []), "isin")
    outcomes, rejected = [], {}
    previous_end, previous_weights = None, {}
    for month, signal in sorted(timing.items()):
        start = signal["execution_date"]
        end = timing.get(chronology.month_after(month), {}).get("execution_date")
        try:
            if not start or not end:
                raise Unavailable("execution_sessions_unverified")
            if not chronology.available_by(chronology.end_of_day(end), as_of):
                raise Unavailable("holding_period_incomplete")
            record = signals.get(month)
            if not record or record.get("signal_date") != signal["signal_date"]:
                raise Unavailable("dated_signal_inputs_missing")
            ids, sleeves = constituents(record, signal["information_cutoff"])
            if start not in benchmark or end not in benchmark:
                raise Unavailable("benchmark_execution_open_missing")
            values = {isin: security_return(isin, start, end, quotes, lineage) for isin in ids}
            if len({terminal for _, _, terminal in values.values()}) != len(ids):
                raise Unavailable("ambiguous_terminal_security_identity")
            stamps = [stamp for _, stamp, _ in values.values()]
            stamps += [benchmark[start]["available_at"], benchmark[end]["available_at"], chronology.end_of_day(end)]
            available_at = latest_stamp(stamps)
            if not chronology.available_by(available_at, as_of):
                raise Unavailable("outcome_not_yet_available")
            ret = {isin: value for isin, (value, _, _) in values.items()}
            gross = sum(ret.values()) / len(ids)
            weights = {isin: 1 / len(ids) for isin in ids}
            turnover = (sum(abs(weights.get(i, 0) - previous_weights.get(i, 0))
                            for i in sorted(weights.keys() | previous_weights.keys()))
                        if previous_end == start else None)
            previous_end = end
            previous_weights = {
                terminal: weights[isin] * (1 + ret[isin]) / (1 + gross)
                for isin, (_, _, terminal) in values.items()
            }
            outcomes.append({
                "signal_month": month, "execution_date": start, "return_end_date": end,
                "outcome_available_at": available_at, "return_definition": "split_bonus_adjusted_price_return",
                "nifty_200_return": float(benchmark[end]["open"]) / float(benchmark[start]["open"]) - 1,
                "universe_equal_weight_return": gross, "universe_equal_weight_turnover": turnover,
                **{key + "_return": sum(ret[i] for i in chosen) / len(chosen) for key, chosen in sleeves.items()},
            })
        except Unavailable as exc:
            rejected[month] = str(exc)
    return outcomes, rejected
