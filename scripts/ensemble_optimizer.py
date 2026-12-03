"""Chronological selection for the existing factor allocation ensemble."""
from __future__ import annotations

import math
from typing import Any

import numpy as np

from chronology import available_by

FACTOR_KEYS = ("momentum", "value", "quality", "low_volatility")
FACTOR_LABELS = ("Momentum", "Value", "Quality", "Low Volatility")
MODEL_KEYS = ("gmm_regime", "hmm_persistence", "jump_risk", "bayesian_recent")


def _month(row: dict[str, Any]) -> str:
    return str(row.get("month", ""))[:7]


def _float(value: Any, default: float = 0.0) -> float:
    try:
        x = float(value)
        return x if math.isfinite(x) else default
    except (TypeError, ValueError):
        return default


def news_stress_score(news: dict[str, Any] | None) -> float:
    if not news:
        return 0.0
    sentiment = _float(news.get("news_sentiment", news.get("sentiment_score")), 0.0)
    negative = max(0.0, min(1.0, _float(news.get("negative_news_ratio", news.get("negative_ratio")), 0.0)))
    events = max(0.0, _float(news.get("risk_event_count"), 0.0))
    confidence = max(0.0, min(1.0, _float(news.get("news_confidence"), 0.0)))
    raw = 0.45 * negative + 0.35 * min(1.0, events / 50.0) + 0.20 * max(0.0, -sentiment)
    return round(max(0.0, min(1.0, raw * max(confidence, 0.35))), 4)


def _regime_tilt(
    regime: dict[str, Any],
    base_er: np.ndarray,
    news_stress: float,
    model_weights: dict[str, float],
) -> np.ndarray:
    label = str(regime.get("regime_label") or "Sideways / Neutral")
    confidence = max(0.0, min(1.0, _float(regime.get("regime_confidence"), 0.5)))
    transition = max(0.0, min(1.0, _float(regime.get("transition_risk"), 0.5)))

    gmm_profile = {
        "Bull / Expansion": np.array([0.014, 0.006, 0.004, -0.006]),
        "Recovery": np.array([0.009, 0.010, 0.006, -0.004]),
        "Sideways / Neutral": np.array([-0.002, 0.004, 0.008, 0.006]),
        "Bear / Stress": np.array([-0.014, -0.007, 0.010, 0.014]),
        "High Volatility / Risk-Off": np.array([-0.016, -0.010, 0.012, 0.016]),
    }.get(label, np.zeros(4))

    # HMM-style persistence: a stable state lets the current factor trend keep
    # more influence; a likely transition shifts toward quality/low volatility.
    persistence = 1.0 - transition
    recent_direction = np.tanh(base_er * 30.0) * 0.006
    hmm_profile = persistence * recent_direction + transition * np.array([-0.006, -0.003, 0.005, 0.008])

    # Jump-risk sleeve: abrupt regime/news stress suppresses cyclical risk.
    jump = max(transition, news_stress)
    jump_profile = jump * np.array([-0.012, -0.008, 0.009, 0.013])

    # Bayesian recent-reliability sleeve: shrink noisy forecasts toward zero
    # while keeping the sign of stronger recent evidence.
    bayes_profile = np.tanh(base_er * 18.0) * 0.008

    return (
        model_weights.get("gmm_regime", 0.0) * confidence * gmm_profile
        + model_weights.get("hmm_persistence", 0.0) * hmm_profile
        + model_weights.get("jump_risk", 0.0) * jump_profile
        + model_weights.get("bayesian_recent", 0.0) * bayes_profile
    )


def adjusted_expected_returns(
    base_er: np.ndarray,
    regime: dict[str, Any],
    news: dict[str, Any] | None,
    model_weights: dict[str, float],
    news_multiplier: float = 1.0,
) -> np.ndarray:
    ns = news_stress_score(news)
    er = base_er + _regime_tilt(regime, base_er, ns, model_weights)
    if ns > 0:
        er = er + news_multiplier * ns * np.array([-0.035, -0.020, 0.012, 0.018])
    return er


def _select_weights(
    er: np.ndarray,
    cov: np.ndarray,
    prev_weights: np.ndarray,
    redundancy: float,
    turnover_penalty: float,
    concentration_penalty: float,
) -> tuple[np.ndarray, float]:
    best_w = np.array([0.25, 0.25, 0.25, 0.25])
    best_util = -1e9
    for w0 in np.arange(0, 0.55, 0.05):
        for w1 in np.arange(0, 0.55, 0.05):
            for w2 in np.arange(0, 0.55, 0.05):
                w3 = 1 - w0 - w1 - w2
                if w3 < -0.001 or w3 > 0.501:
                    continue
                w = np.array([w0, w1, w2, w3])
                if w.sum() <= 0:
                    continue
                wn = w / w.sum()
                mu = float(np.dot(wn, er))
                sd = math.sqrt(max(1e-12, float(wn @ cov @ wn)))
                turnover = float(np.sum(np.abs(wn - prev_weights)))
                concentration = float(np.sum(wn * wn))
                util = (
                    mu / sd
                    - turnover_penalty * turnover
                    - concentration_penalty * (redundancy + 0.25) * concentration
                )
                if util > best_util:
                    best_util = util
                    best_w = wn.copy()
    return best_w / best_w.sum(), best_util


def _trailing_er(history: list[dict[str, Any]], halflife: float) -> np.ndarray:
    ages = np.arange(len(history) - 1, -1, -1, dtype=float)
    decay = 0.5 ** (ages / max(1.0, halflife))
    decay = decay / decay.sum()
    return np.array(
        [
            float(np.dot(decay, [_float(h.get(k + "_return"), 0.0) for h in history]))
            for k in FACTOR_KEYS
        ]
    )



MIN_TRAIN = 12
MIN_VALIDATION = 12
FALLBACK = {
    "er_window": 24, "er_halflife": 12, "turnover_penalty": 0.02,
    "concentration_penalty": 0.05, "news_multiplier": 1.0,
    "model_weights": dict(zip(MODEL_KEYS, (0.35, 0.30, 0.20, 0.15))),
}
CANDIDATES = (
    FALLBACK,
    {**FALLBACK, "er_window": 36, "er_halflife": 6},
    {**FALLBACK, "turnover_penalty": 0.04, "concentration_penalty": 0.03},
    {**FALLBACK, "model_weights": dict(zip(MODEL_KEYS, (1.0, 0.0, 0.0, 0.0)))},
)
MODEL_DEFINITIONS = {
    "gmm_regime": "Fitted GMM classification with deterministic economic tilts.",
    "hmm_persistence": "Transition persistence heuristic. No HMM is fitted.",
    "jump_risk": "Transition and news stress heuristic. No jump model is fitted.",
    "bayesian_recent": "Bounded recent-return heuristic. No Bayesian model is fitted.",
}


def eligible_history(outcomes, cutoff, month):
    return [row for key, row in sorted(outcomes.items()) if key < month
            and available_by(row.get("outcome_available_at"), cutoff)
            and all(math.isfinite(_float(row.get(k + "_return"), float("nan"))) for k in FACTOR_KEYS)]


def eligible_regime(signal):
    return signal if signal.get("input_scope") == "verified_point_in_time" else {"regime_label": "Unscored",
                                                                                 "regime_confidence": 0,
                                                                                 "transition_risk": 0}


def review_allocation(candidate, weights, er, covariance, utility, previous, signal):
    if signal.get("decision_status") != "finalized" or utility is None:
        return "RETAIN", None
    prior_risk = math.sqrt(max(1e-12, float(previous @ covariance @ previous)))
    prior_utility = float(previous @ er) / prior_risk - candidate["concentration_penalty"] * 0.25 * float(previous @ previous)
    improvement = utility - prior_utility
    turnover = float(abs(weights - previous).sum())
    if improvement > 0.02 and turnover > 0.15:
        return "REBALANCE", improvement
    if (signal.get("input_scope") == "verified_point_in_time" and (signal.get("transition_risk") or 0) > 0.6
            and signal["regime_label"] in {"Bear / Stress", "High Volatility / Risk-Off", "Sideways / Neutral"}):
        return "DEFENSIVE", improvement
    return "RETAIN", improvement


def allocate(candidate, history, regime, news, previous):
    window = history[-candidate["er_window"]:]
    if len(window) < MIN_TRAIN:
        return np.full(4, 0.25), None, None, None, len(window)
    matrix = np.array([[row[k + "_return"] for k in FACTOR_KEYS] for row in window], dtype=float)
    cov = np.cov(matrix.T) + np.eye(4) * 1e-8
    er = adjusted_expected_returns(_trailing_er(window, candidate["er_halflife"]), regime,
                                   news, candidate["model_weights"], candidate["news_multiplier"])
    weights, utility = _select_weights(er, cov, previous, 0.0,
                                       candidate["turnover_penalty"], candidate["concentration_penalty"])
    return weights, er, cov, utility, len(window)


def select_for_outer_decision(outcomes, signals, month, cutoff):
    """Select once from an inner walk-forward validation window, then freeze.

    The caller retains the first result for every subsequent outer decision.
    Each inner decision estimates exclusively from outcomes it could know.
    """
    observable = eligible_history(outcomes, cutoff, month)
    validation = []
    for outcome in observable:
        key = outcome["month"]
        signal = signals.get(key, {})
        if signal.get("decision_status") != "finalized":
            continue
        history = eligible_history(outcomes, signal["information_cutoff"], key)
        if len(history) >= MIN_TRAIN:
            validation.append((outcome, signal, history))
    if len(validation) < MIN_VALIDATION:
        return None
    validation = validation[-MIN_VALIDATION:]
    scores = []
    cost_per_side = 0.002
    for candidate in CANDIDATES:
        previous = np.full(4, 0.25)
        returns = []
        for outcome, signal, history in validation:
            weights, er, cov, utility, _ = allocate(candidate, history, eligible_regime(signal), {}, previous)
            decision, _ = review_allocation(candidate, weights, er, cov, utility, previous, signal)
            if decision == "RETAIN":
                weights = previous
            realized = np.array([outcome[k + "_return"] for k in FACTOR_KEYS], dtype=float)
            returns.append(float(weights @ realized - cost_per_side * abs(weights - previous).sum()))
            previous = weights
        sigma = float(np.std(returns, ddof=1))
        scores.append(float(np.mean(returns)) / sigma if sigma > 1e-9 else -math.inf)
    best = int(np.argmax(scores))
    return {
        "candidate": CANDIDATES[best], "selected_at": cutoff,
        "validation_months": [row[0]["month"] for row in validation],
        "validation_score": scores[best] if math.isfinite(scores[best]) else None,
    }
