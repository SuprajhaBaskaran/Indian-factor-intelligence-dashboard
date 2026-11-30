#!/usr/bin/env python3
"""
Regime feature selection and honest GMM fitting.

Two problems this module exists to prevent, both observed in the shipped
dashboard output:

1. **Data-pipeline columns leaking into the model.** `regime_features_monthly`
   carries `stock_coverage_x` / `stock_coverage_y` (how many symbols the
   pipeline happened to have that month) and `sector_count_x` / `sector_count_y`
   (a constant 18). These describe the dataset, not the market. The coverage
   columns correlate +0.98 with the month index, so a model that uses them is
   partly clustering *data-availability eras* and will call them "regimes".
   They are excluded here by name.

2. **In-sample confidence read as skill.** The previous fit reported a
   Gaussian mixture's `predict_proba` on the very rows it was trained on. With
   5 full-covariance components over ~25 standardised features that is 115 free
   parameters fitted to 153 monthly observations, so it memorised the sample and
   reported confidence 1.0 for 143 of 153 months. `walk_forward` below reports
   a walk-forward, out-of-sample probability instead, and the number of free
   parameters is kept proportionate to the sample.
"""

from __future__ import annotations

import numpy as np
from scipy.optimize import linear_sum_assignment
from sklearn.mixture import GaussianMixture

# Columns in `regime_features_monthly` that describe the pipeline's own data
# coverage rather than market state. Excluded by name.
DATA_ARTIFACT_COLUMNS = frozenset({
    "stock_coverage_x",
    "stock_coverage_y",
    "sector_count_x",
    "sector_count_y",
    "sector_breadth",
    "month",
})

# Market-state features, in a fixed order. Kept explicit so the feature set is
# auditable and stable across runs.
MARKET_FEATURE_COLUMNS = [
    "nifty_1m_return",
    "nifty_3m_return",
    "nifty_6m_return",
    "nifty_12m_return",
    "realized_volatility",
    "india_vix_level",
    "india_vix_change",
    "market_breadth",
]

# Free parameters for a Gaussian mixture with `k` components over `d` features
# using a spherical covariance: k means, k variances, k-1 mixing weights.
def spherical_param_count(k: int, d: int) -> int:
    return k * (d + 1) + (k - 1)


#: A feature must be present in at least this share of months to be used.
#:
#: The previous test was "does it have any non-null values at all", which let
#: `fii_dii_trend` through on the strength of a single populated month out of
#: 153. Forward-filling then smeared that one value across the whole sample,
#: producing a column that was constant and had to be discarded again a few
#: lines later. A feature observed in one month has not been observed; it is a
#: data-entry artefact, and filling it invents 152 observations that never
#: happened.
MIN_FEATURE_COVERAGE = 0.10


def finite(value):
    try:
        return value is not None and np.isfinite(float(value))
    except (TypeError, ValueError):
        return False


def preprocess_fold(rows, t):
    """Use training-only eligibility and scale, forward-filling from the past.

    Withhold leading incomplete rows. A feature must be observed at least
    twice and vary in the training prefix.
    """
    columns = []
    filled = []
    for name in MARKET_FEATURE_COLUMNS:
        raw = [row.get(name) for row in rows[:t + 1]]
        observed = [float(v) for v in raw[:-1] if finite(v)]
        if len(observed) < max(2, t * MIN_FEATURE_COVERAGE) or min(observed) == max(observed):
            continue
        last = np.nan
        series = []
        for value in raw:
            if finite(value):
                last = float(value)
            series.append(last)
        columns.append(name)
        filled.append(series)
    if not columns:
        return None
    matrix = np.asarray(filled).T
    indices = np.flatnonzero(np.isfinite(matrix[:-1]).all(axis=1))
    if not len(indices) or not np.isfinite(matrix[-1]).all():
        return None
    train = matrix[indices]
    scale = train.std(axis=0)
    keep = scale > 0
    if not keep.any():
        return None
    mean = train.mean(axis=0)[keep]
    names = [name for name, kept in zip(columns, keep) if kept]
    return names, indices, (train[:, keep] - mean) / scale[keep], (matrix[-1, keep] - mean) / scale[keep]


def align_components(indices, raw_labels, history, count):
    overlap = np.zeros((count, count), dtype=int)
    for index, raw in zip(indices, raw_labels):
        if index in history:
            overlap[raw, history[index]] += 1
    raw_ids, stable_ids = linear_sum_assignment(-overlap)
    permutation = np.empty(count, dtype=int)
    permutation[raw_ids] = stable_ids
    return permutation


def economic_labels(rows, indices, assignments, count):
    """Freeze semantics at the first eligible fit. Unsupported roles stay null."""
    def average(slot, feature):
        values = [float(rows[i][feature]) for i, c in zip(indices, assignments)
                  if c == slot and finite(rows[i].get(feature))]
        return float(np.mean(values)) if values else None

    remaining = set(range(count))
    names = {}

    def claim(label, feature, highest):
        values = [(average(slot, feature), slot) for slot in sorted(remaining)]
        values = [(value, slot) for value, slot in values if value is not None]
        if values:
            _, slot = sorted(values, key=lambda pair: ((-1 if highest else 1) * pair[0], pair[1]))[0]
            names[slot] = label
            remaining.remove(slot)

    if count >= 4:
        claim("High Volatility / Risk-Off", "realized_volatility", True)
    claim("Bear / Stress", "nifty_12m_return", False)
    claim("Bull / Expansion", "nifty_12m_return", True)
    if len(remaining) >= 2:
        claim("Recovery", "nifty_3m_return", True)
    if remaining and names:
        names[min(remaining)] = "Sideways / Neutral"
    return names


def walk_forward(rows, min_train=60, n_clusters=5, seed=42):
    results = [None] * len(rows)
    history = {}
    names = None
    for t in range(min_train, len(rows)):
        fold = preprocess_fold(rows, t)
        if fold is None:
            continue
        features, indices, train, held_out = fold
        if len(indices) < max(min_train, n_clusters):
            continue
        model = GaussianMixture(n_components=n_clusters, covariance_type="spherical",
                                random_state=seed, max_iter=300, reg_covar=1e-4)
        model.fit(train)
        raw_labels = model.predict(train)
        permutation = align_components(indices, raw_labels, history, n_clusters)
        stable_labels = permutation[raw_labels]
        if names is None:
            names = economic_labels(rows, indices, stable_labels, n_clusters)
        for index, stable in zip(indices, stable_labels):
            history.setdefault(int(index), int(stable))
        posterior = model.predict_proba(held_out.reshape(1, -1))[0][np.argsort(permutation)]
        stable_id = int(np.argmax(posterior))
        history[t] = stable_id
        assert np.isclose(posterior.sum(), 1)
        results[t] = {
            "stable_id": stable_id, "posterior": posterior.tolist(), "names": names,
            "features": features, "training_start": rows[int(indices[0])]["month"],
            "training_end": rows[int(indices[-1])]["month"], "training_observations": len(indices),
        }
    return results


def cluster_separation(outcomes, labels):
    """One-way ANOVA, exploratory only. Assumes independent, homoskedastic errors."""
    from scipy.stats import f_oneway

    groups = {}
    for outcome, label in zip(outcomes, labels):
        if label is not None and finite(outcome):
            groups.setdefault(label, []).append(float(outcome))
    groups = {label: values for label, values in groups.items() if len(values) >= 2}
    sample = sum(map(len, groups.values()))
    if len(groups) < 2:
        return {"available": False, "reason": "Fewer than two groups with two verified outcomes",
                "observations": sample, "group_counts": {str(k): len(v) for k, v in groups.items()}}
    statistic, p_value = f_oneway(*groups.values())
    if not finite(statistic) or not finite(p_value):
        return {"available": False, "reason": "Degenerate ANOVA", "observations": sample}
    return {"available": True, "observations": sample, "groups": len(groups),
            "group_counts": {str(k): len(v) for k, v in groups.items()},
            "f_statistic": float(statistic), "p_value": float(p_value),
            "df_between": len(groups) - 1, "df_within": sample - len(groups),
            "clusters_separate_returns": bool(p_value < 0.05),
            "limitation": "Exploratory ANOVA assumes independence and equal variance; no predictive calibration."}
