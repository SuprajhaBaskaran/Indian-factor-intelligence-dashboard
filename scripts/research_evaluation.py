"""Deterministic point-in-time metrics. Callers retain the returned eligibility ledger."""
from __future__ import annotations

from datetime import datetime
from math import isfinite, prod, sqrt
from statistics import mean, median, stdev


def timestamp(value):
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed if parsed.utcoffset() is not None else None
    except (AttributeError, ValueError):
        return None


def number(value):
    return isinstance(value, (float, int)) and not isinstance(value, bool) and isfinite(value)


def ratio(numerator, denominator):
    return numerator / denominator if denominator else None


def evaluate_ledger(rows, as_of, mode="real"):
    """Keep original rows, including rejected/pending and separate fixture mode."""
    now = timestamp(as_of)
    if now is None or mode not in {"real", "fictional"}:
        raise ValueError("An explicit timezone-aware as-of and evidence mode are required")
    counts = {}
    for row in rows:
        key = (row.get("mode"), row.get("signal_id"))
        counts[key] = counts.get(key, 0) + 1
    ledger = []
    for row in rows:
        cutoff, generated, start, end, available = map(
            timestamp, (row.get(k) for k in ("cutoff", "generated", "start", "end", "available"))
        )
        reason = None
        status = "rejected"
        if row.get("mode") != mode:
            reason = "SEPARATE_EVIDENCE_MODE"
        elif row.get("partition") != "outer":
            status, reason = "excluded_partition", "NOT_OUTER_EVALUATION"
        elif not all(row.get(k) for k in (
            "signal_id", "identity", "source", "snapshot", "configuration", "return_definition", "adjustment"
        )) or not (type(row.get("horizon")) is int and row["horizon"] > 0):
            reason = "PROVENANCE_OR_HORIZON_MISSING"
        elif counts[(mode, row["signal_id"])] > 1:
            reason = "DUPLICATE_SIGNAL"
        elif not cutoff or not generated or not start or not end or not cutoff <= generated < start < end:
            reason = "INVALID_SIGNAL_OUTCOME_CHRONOLOGY"
        elif ("feature_at" in row and (feature := timestamp(row["feature_at"])) is None) or (
            "feature_at" in row and feature > cutoff
        ):
            reason = "POST_CUTOFF_OR_INVALID_FEATURE_TIMESTAMP"
        elif generated > now:
            reason = "SIGNAL_NOT_YET_GENERATED"
        elif available is not None and available < end:
            reason = "OUTCOME_AVAILABLE_BEFORE_HORIZON_END"
        elif end > now or (available is not None and available > now):
            status, reason = "pending", "OUTCOME_NOT_AVAILABLE_AS_OF"
        elif not available or row.get("verified") is not True:
            reason = "FINAL_OUTCOME_EVIDENCE_UNAVAILABLE"
        else:
            status = "eligible"
        ledger.append({**row, "status": status, "reason": reason})
    return ledger


def forecast_metrics(ledger):
    rows = [r for r in ledger if r["status"] == "eligible" and number(r.get("prediction")) and number(r.get("actual"))]
    excluded = [{"signal_id":r["signal_id"],"reason":"NUMERIC_PREDICTION_OR_OUTCOME_MISSING"} for r in ledger
                if r["status"] == "eligible" and not (number(r.get("prediction")) and number(r.get("actual")))]
    if not rows:
        return {"status": "unavailable", "n": 0, "mae": None, "rmse": None, "predictions": [], "excluded":excluded}
    def metrics(predictions):
        errors = [predicted - row["actual"] for predicted, row in zip(predictions, rows)]
        return {"mae": mean(abs(x) for x in errors), "rmse": sqrt(mean(x*x for x in errors)),
                "bias": mean(errors)}
    def sign(x):
        return (x > 0) - (x < 0)
    predictions = [r["prediction"] for r in rows]
    matrix = {str(actual): {str(predicted): 0 for predicted in (-1, 0, 1)} for actual in (-1, 0, 1)}
    for row in rows:
        matrix[str(sign(row["actual"]))][str(sign(row["prediction"]))] += 1
    classes = {key: {"support": sum(values.values()), "recall": ratio(values[key], sum(values.values())),
                     "precision": ratio(values[key], sum(col[key] for col in matrix.values()))}
               for key, values in matrix.items()}
    return {"status": "available", "n": len(rows), **metrics(predictions),
            "zero_baseline": metrics([0] * len(rows)),
            "trailing_mean_baseline": metrics([r["trailing_mean"] for r in rows]) if all(
                number(r.get("trailing_mean")) and (as_of := timestamp(r.get("trailing_mean_as_of"))) is not None
                and as_of <= timestamp(r["cutoff"]) for r in rows) else None,
            "excluded":excluded, "confusion": matrix, "classes": classes,
            "directional_accuracy": sum(values[key] for key, values in matrix.items()) / len(rows),
            "balanced_accuracy": mean(row["recall"] for row in classes.values() if row["support"]),
            "predictions": [{k: row[k] for k in ("signal_id", "start", "prediction", "actual")} for row in rows]}


def strategy_comparison(ledger, names, expected_periods, periods_per_year=12):
    rows = sorted((r for r in ledger if r["status"] == "eligible"), key=lambda r: r["start"])
    ids = [r.get("period") for r in rows]
    if not rows or not names or ids != expected_periods or len(ids) != len(set(ids)) or periods_per_year <= 0 or any(
        timestamp(a["end"]) != timestamp(b["start"]) for a, b in zip(rows, rows[1:])
    ) or len({(r["return_definition"], r["adjustment"]) for r in rows}) != 1 or any(
        not all(number(r.get("returns", {}).get(n)) and number(r.get("costs", {}).get(n))
                and r["costs"][n] >= 0 and r["returns"][n] - r["costs"][n] > -1 for n in names) for r in rows
    ):
        return {"status": "unavailable", "n": len(rows), "reason": "INCOMPLETE_OR_NONCOMPARABLE_PATH", "metrics": {}}
    metrics = {}
    for name in names:
        net = [r["returns"][name] - r["costs"][name] for r in rows]
        wealth = peak = 1
        drawdown = 0
        for value in net:
            wealth *= 1 + value
            peak = max(peak, wealth)
            drawdown = min(drawdown, wealth / peak - 1)
        enough = len(net) >= max(12, periods_per_year)
        cagr = wealth**(periods_per_year / len(net)) - 1 if enough else None
        volatility = stdev(net) * sqrt(periods_per_year) if enough else None
        downside = sqrt(mean(min(0, value)**2 for value in net))
        metrics[name] = {
            "cumulative": wealth - 1, "cagr": cagr, "max_drawdown": drawdown, "annual_volatility": volatility,
            "sharpe": ratio(mean(net)*periods_per_year, volatility),
            "sortino": ratio(mean(net)*sqrt(periods_per_year), downside) if enough else None,
            "calmar": ratio(cagr, -drawdown) if enough else None,
            "sum_period_cost_rates": sum(r["costs"][name] for r in rows),
            "mean_period_turnover": mean(r["turnover"][name] for r in rows) if all(
                number(r.get("turnover", {}).get(name)) for r in rows
            ) else None,
        }
    baseline = metrics[names[-1]]["cumulative"]
    for value in metrics.values():
        value["benchmark_relative_cumulative_difference"] = value["cumulative"] - baseline
    return {"status": "available", "n": len(rows), "metrics": metrics, "periods": ids, "risk_free": 0}


def alert_metrics(ledger):
    # One predeclared, nonoverlapping opportunity per identity and time block.
    rows = sorted((r for r in ledger if r["status"] == "eligible"), key=lambda r: (r["identity"], r["start"]))
    counts = dict(tp=0, fp=0, fn=0, tn=0)
    generated_leads, delivered_leads, rejected = [], [], []
    prior_end = {}
    seen_alerts = set()
    for row in rows:
        start, end = timestamp(row["start"]), timestamp(row["end"])
        identity = row["identity"]
        if "event_at" not in row:
            rejected.append({"signal_id":row["signal_id"],"reason":"EVENT_STATUS_UNSPECIFIED"})
            continue
        event = timestamp(row.get("event_at"))
        if row["event_at"] is not None and (event is None or not start <= event <= end):
            rejected.append({"signal_id": row["signal_id"], "reason": "EVENT_OUTSIDE_HORIZON"})
            continue
        if identity in prior_end and start <= prior_end[identity]:
            rejected.append({"signal_id": row["signal_id"], "reason": "OVERLAPPING_OPPORTUNITY"})
            continue
        trigger, delivery = timestamp(row.get("alert_at")), timestamp(row.get("delivered_at"))
        alert = row.get("alert_id")
        predicted = bool(alert and alert not in seen_alerts and trigger and trigger <= timestamp(row["generated"]))
        prior_end[identity] = end
        if predicted:
            seen_alerts.add(alert)
        counts["tp" if predicted and event else "fp" if predicted else "fn" if event else "tn"] += 1
        if predicted and event:
            generated_leads.append((event-trigger).total_seconds()/86400)
            if delivery and delivery >= trigger:
                delivered_leads.append((event-delivery).total_seconds()/86400)
    tp, fp, fn, tn = (counts[k] for k in ("tp","fp","fn","tn"))
    n = sum(counts.values())
    return {"status": "available" if n else "unavailable", "n": n, **counts,
            "precision": ratio(tp,tp+fp), "recall": ratio(tp,tp+fn), "f1": ratio(2*tp,2*tp+fp+fn),
            "false_alarm_rate": ratio(fp,fp+tn), "alert_frequency": ratio(tp+fp,n),
            "generation_lead_days": generated_leads, "delivery_lead_days": delivered_leads,
            "median_generation_lead_days": median(generated_leads) if generated_leads else None,
            "median_delivery_lead_days": median(delivered_leads) if delivered_leads else None,
            "rejected": rejected}


def replacement_metrics(ledger):
    pairs, excluded = [], []
    for row in ledger:
        if row["status"] != "eligible":
            continue
        selected = row.get("candidate")
        if not selected or selected not in row.get("frozen_universe", []) or row.get("execution_eligible") is not True:
            excluded.append({"signal_id": row["signal_id"], "reason": "NO_FROZEN_ELIGIBLE_SELECTION"})
            continue
        if not all(number(row.get(k)) for k in ("held_return","candidate_return","switching_cost")) or not (
            row["held_return"] >= -1 and row["candidate_return"] >= -1 and 0 <= row["switching_cost"] < 1
        ):
            excluded.append({"signal_id": row["signal_id"], "reason": "PAIR_RETURN_OR_COST_UNAVAILABLE"})
            continue
        held, candidate, cost = (row[k] for k in ("held_return","candidate_return","switching_cost"))
        pairs.append({"signal_id": row["signal_id"], "held": held, "candidate": candidate, "estimated_cost": cost,
                      "gross_difference": candidate-held, "net_difference": (1-cost)*(1+candidate)-1-held})
    return {"status":"available" if pairs else "unavailable","n":len(pairs),
            "withheld":len(ledger)-len(pairs),"pairs":pairs,"excluded":excluded,
            "coverage":ratio(len(pairs),len(ledger))}
