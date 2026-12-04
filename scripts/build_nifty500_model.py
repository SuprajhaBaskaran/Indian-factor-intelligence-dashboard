#!/usr/bin/env python3
"""
Build the published Nifty 500 and Nifty 200 plan targets, and their backtests.

Rule (both lists): score Momentum (12-1 / 6 / 3 month returns) and Low
Volatility (6 / 12 month volatility, deepest 12-month fall) as z-scores within
the list; mix them by the regime model's label for the month (Momentum in Bull
or Recovery, Low Volatility in Bear or High Volatility, half each otherwise);
hold the top 50 equally under 5% per stock and 30% per sector. The stock rule
was chosen on 2016-2020 only; the regime mix was fixed before testing.

For comparison it also rebuilds the previous rule (top 30 per factor across
Momentum, Value, Quality and Low Volatility, stacked as in run_pipeline.py)
and the same stocks on a fixed half-and-half mix.

Inputs (the Nifty 500 data bundle, plus the published snapshot):
  * nifty500_membership_pit.csv: monthly members by ISIN, used only once
    its pit_available_date has passed. The current NSE list is used for the
    months after the reconstruction ends.
  * nifty500_historical_daily_prices_by_isin.parquet: raw NSE closes. ISINs
    that change on a face-value split are joined into one history, and
    one-day moves that match a standard split or bonus ratio are adjusted.
  * fin_tidy.csv.gz: annual statements (CC BY 4.0, PhdSatyam/Phddata). They
    carry no filing date, so a fiscal year ending March Y is used only from
    the end of September Y, after annual reports are out.
  * Months after the bundle's prices end come from the published snapshot
    and public/data/universe/nifty500_extension.json.

usage: python scripts/build_nifty500_model.py <bundle dir>
writes public/data/universe/nifty500_model.json and nifty200_model.json
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import math
import os
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import factor_engine  # noqa: E402
from portfolio_construction import PortfolioConstraints, build_target_weights  # noqa: E402

APP = HERE.parent
bundle = Path(sys.argv[1]).resolve()


def long_path(rel: str) -> Path:
    """Deep checkouts pass Windows' 260-character path limit; opt out of it there."""
    p = (APP / rel).resolve()
    return Path("\\\\?\\" + str(p)) if os.name == "nt" else p


# The snapshot the dashboard serves, from its pointer file.
SNAP = long_path("public/data/snapshots/" + json.loads(long_path("public/data/snapshot-pointer.json").read_text())["generation_id"])
EXT = long_path("public/data/universe/nifty500_extension.json")
OUT = long_path("public/data/universe/nifty500_model.json")
OUT200 = long_path("public/data/universe/nifty200_model.json")
LIST = long_path("data_input/nse_index_lists/ind_nifty500list.csv")

TOP_K = 30
PICKS = 50                  # names in the published Momentum + Low Volatility portfolio
MIN_PRICE_MONTHS = 13
REPORT_LAG_MONTHS = 6       # FY ending March Y is usable from end-September Y
COST = 0.001                # per side, for the comparison backtest
CONSTRAINTS = PortfolioConstraints(max_weight=0.05, min_weight=0.0, max_sector_weight=0.30, min_names=20, max_names=60)
SPLIT_RATIOS = (1.5, 2, 2.5, 3, 4, 5, 10, 20)
FACTORS = ["Momentum", "Value", "Quality", "Low Volatility"]
WKEYS = {"Momentum": "momentum", "Value": "value", "Quality": "quality", "Low Volatility": "low_volatility"}



def month_end(m: str) -> str:
    y, mo = map(int, m.split("-"))
    nxt = dt.date(y + (mo == 12), mo % 12 + 1, 1)
    return (nxt - dt.timedelta(days=1)).isoformat()


def add_months(m: str, k: int) -> str:
    y, mo = map(int, m.split("-"))
    i = y * 12 + mo - 1 + k
    return f"{i // 12}-{i % 12 + 1:02d}"


# ── Prices: one split-adjusted history per company ────────────────────────
px = pd.read_parquet(bundle / "nifty500_historical_daily_prices_by_isin.parquet",
                     columns=["date", "symbol", "isin", "close", "traded_value"])
px = px[px.close > 0].sort_values(["date", "isin"])
px["date"] = px.date.astype(str)

# Join ISINs: a new ISIN whose first symbol is the symbol an older ISIN last
# traded under, starting within 10 days, continues that company.
span = px.groupby("isin").agg(first=("date", "min"), last=("date", "max"))
first_sym = px.drop_duplicates("isin", keep="first").set_index("isin").symbol
last_sym = px.drop_duplicates("isin", keep="last").set_index("isin").symbol
parent = {i: i for i in span.index}


def root(i):
    while parent[i] != i:
        parent[i] = parent[parent[i]]
        i = parent[i]
    return i


ending = defaultdict(list)
for isin, sym in last_sym.items():
    ending[sym].append(isin)
for isin, sym in first_sym.items():
    for old in ending.get(sym, []):
        if old == isin:
            continue
        gap = (dt.date.fromisoformat(span.at[isin, "first"]) - dt.date.fromisoformat(span.at[old, "last"])).days
        if 0 < gap <= 10:
            parent[root(isin)] = root(old)
px["entity"] = px["isin"].map(root)
# An entity is named by the symbol its newest ISIN last traded under.
newest = px.sort_values("date").drop_duplicates("entity", keep="last").set_index("entity").symbol.to_dict()
isin_entity = {i: root(i) for i in span.index}
entity_symbols = px.groupby("entity").symbol.unique().apply(set).to_dict()

px = px.sort_values(["entity", "date"]).drop_duplicates(["entity", "date"], keep="last")
px["prior"] = px.groupby("entity").close.shift(1)
ratio = px.prior / px.close
# A one-day fall of over 25% whose size is within 15% of a standard split or
# bonus ratio is a corporate action (the stock can also move on the day).
ratios = np.array(SPLIT_RATIOS)
nearest = pd.Series(ratios[np.abs(np.log(ratio.fillna(1).to_numpy()[:, None] / ratios)).argmin(axis=1)], index=px.index)
split = nearest.where((ratio > 1 / 0.75) & ((ratio / nearest - 1).abs() <= 0.15))
px["ret"] = np.where(split.notna(), px.close * split / px.prior - 1, px.close / px.prior - 1)
px["ret"] = px.ret.fillna(0.0)
splits_found = int(split.notna().sum())
px["idx"] = (1 + px.ret).groupby(px.entity).cumprod()
px["month"] = px.date.str[:7]
monthly = px.groupby(["entity", "month"]).agg(idx=("idx", "last"), close=("close", "last"), date=("date", "last"), tv=("traded_value", "median")).reset_index()
bundle_last_month = px.month.max()

# Extend past the bundle with the snapshot (model stocks) and the extension
# file (the rest), chaining raw month-on-month moves onto the adjusted index.
recent: dict[str, dict[str, float]] = defaultdict(dict)
for r in json.loads((SNAP / "stock_prices.json").read_text()):
    if r.get("close"):
        recent[r["symbol"]][r["month"]] = float(r["close"])
ext = json.loads(EXT.read_text())
for sym, rows in ext["monthly"].items():
    for m, close, *_ in rows:
        if close:
            recent[sym].setdefault(m, float(close))
sym_entity = {v: k for k, v in newest.items()}
extra_rows = []
last_by_entity = monthly.sort_values("month").groupby("entity").last()
for ent, row in last_by_entity.iterrows():
    if row.month != bundle_last_month:
        continue
    series = recent.get(newest[ent], {})
    idx, prev = row.idx, series.get(row.month)
    m = add_months(row.month, 1)
    while prev and m in series:
        move = series[m] / prev
        if not 0.55 < move < 1.9:   # unexplained jump: stop rather than guess
            break
        idx *= move
        extra_rows.append({"entity": ent, "month": m, "idx": idx, "close": series[m], "date": month_end(m)})
        prev = series[m]
        m = add_months(m, 1)
monthly = pd.concat([monthly, pd.DataFrame(extra_rows)], ignore_index=True).sort_values(["entity", "month"])

# Price features, as in daily_eod_refresh.recompute_stock_rolling_features.
all_months = sorted(monthly.month.unique())
wide = monthly.pivot(index="month", columns="entity", values="idx").reindex(all_months)
ret1 = wide / wide.shift(1) - 1
feat = {
    "momentum_12_1": wide.shift(1) / wide.shift(12) - 1,
    "return_6m": wide / wide.shift(6) - 1,
    "return_3m": wide / wide.shift(3) - 1,
    "volatility_6m": ret1.rolling(6, min_periods=3).std(),
    "volatility_12m": ret1.rolling(12, min_periods=6).std(),
    "max_drawdown_12m": (wide / wide.cummax() - 1).rolling(12, min_periods=3).min(),
}
history = wide.notna().cumsum()

# ── Membership ────────────────────────────────────────────────────────────
mem = pd.read_csv(bundle / "nifty500_membership_pit.csv", usecols=["year_month", "pit_available_date", "isin", "industry", "rank"])
mem = mem[mem["rank"] <= 500]
snapshots = {m: g for m, g in mem.groupby("year_month")}
rank_of = {k: {isin_entity[i]: int(r) for i, r in zip(g["isin"], g["rank"]) if i in isin_entity} for k, g in snapshots.items()}
current = list(csv.DictReader(LIST.open(encoding="utf-8")))
current_isin_entity = {}
for r in current:
    ent = isin_entity.get(r["ISIN Code"].strip()) or sym_entity.get(r["Symbol"].strip())
    if ent:
        current_isin_entity[ent] = r["Industry"].strip()


def members(m: str) -> tuple[dict[str, str], str]:
    """Entity -> industry for the latest membership list public by month-end m."""
    cutoff = month_end(m)
    usable = [k for k, g in snapshots.items() if k <= m and g.pit_available_date.max() <= cutoff]
    if m > max(snapshots):
        return dict(current_isin_entity), "NSE list, 4 Dec 2026"
    if not usable:
        return {}, ""
    k = max(usable)
    g = snapshots[k]
    out = {}
    for isin, ind in zip(g["isin"], g["industry"]):
        ent = isin_entity.get(isin)
        if ent:
            out[ent] = str(ind)
    return out, k


# ── Annual fundamentals ───────────────────────────────────────────────────
fin = pd.read_csv(bundle / "fin_tidy.csv.gz")
fin = fin[fin.flagged_scale_outlier.fillna(0) == 0]
fin["value"] = pd.to_numeric(fin.value_crore_or_as_printed, errors="coerce")
fields = ["revenue_from_operations", "total_income", "profit_for_year", "profit_after_tax", "net_profit",
          "eps_basic", "total_equity", "equity_share_capital", "other_equity", "borrowings",
          "current_borrowings", "non_current_borrowings"]
fin = fin[fin.field.isin(fields)]
wide_fin = fin.pivot_table(index=["symbol", "basis", "fy_end_year"], columns="field", values="value", aggfunc="first").reset_index()
# One basis per company: consolidated where it exists.
pref = wide_fin.assign(c=(wide_fin.basis == "consolidated").astype(int)).groupby("symbol").c.max()
wide_fin = wide_fin[wide_fin.basis == np.where(wide_fin.symbol.map(pref) == 1, "consolidated", "standalone")]


def col(df, *names):
    out = pd.Series(np.nan, index=df.index)
    for n in names:
        if n in df:
            out = out.fillna(df[n])
    return out


wide_fin = wide_fin.sort_values(["symbol", "fy_end_year"])
wide_fin["rev"] = col(wide_fin, "revenue_from_operations", "total_income")
wide_fin["profit"] = col(wide_fin, "profit_for_year", "profit_after_tax", "net_profit")
wide_fin["eps"] = col(wide_fin, "eps_basic")
equity = col(wide_fin, "total_equity").fillna(col(wide_fin, "equity_share_capital") + col(wide_fin, "other_equity"))
borrow = col(wide_fin, "borrowings").fillna(col(wide_fin, "current_borrowings").fillna(0) + col(wide_fin, "non_current_borrowings").fillna(0))
g = wide_fin.groupby("symbol")
prev_rev, prev_profit, prev_year = g.rev.shift(1), g.profit.shift(1), g.fy_end_year.shift(1)
consecutive = prev_year == wide_fin.fy_end_year - 1
wide_fin["profit_margin"] = (wide_fin.profit / wide_fin.rev).where(wide_fin.rev > 0)
wide_fin["revenue_growth"] = (wide_fin.rev / prev_rev - 1).where(consecutive & (prev_rev > 0))
wide_fin["earnings_growth"] = (wide_fin.profit / prev_profit - 1).where(consecutive & (prev_profit > 0))
wide_fin["debt_equity"] = (borrow / equity).where(equity > 0)
fund: dict[str, list[tuple[int, dict]]] = defaultdict(list)
for r in wide_fin.itertuples():
    fund[r.symbol].append((int(r.fy_end_year), {
        "eps": r.eps, "profit_margin": r.profit_margin, "revenue_growth": r.revenue_growth,
        "earnings_growth": r.earnings_growth, "debt_equity": r.debt_equity,
    }))


def latest_fundamentals(ent: str, m: str):
    """Newest fiscal year usable at month m: FY ending March Y counts from (Y)-09."""
    best = None
    for sym in {newest[ent], *entity_symbols.get(ent, ())}:
        for year, vals in fund.get(sym, []):
            if f"{year}-{3 + REPORT_LAG_MONTHS:02d}" <= m and (best is None or year > best[0]):
                best = (year, vals)
    return best


def raw_close(ent: str, m: str):
    s = monthly[(monthly.entity == ent) & (monthly.month == m)]
    return None if s.empty else float(s.close.iloc[0])


month_close = monthly.set_index(["entity", "month"])


def nz(v):
    return v is not None and not (isinstance(v, float) and math.isnan(v))


def zscore(s: pd.Series, higher=True) -> pd.Series:
    v = s if higher else -s
    sd = v.std()
    return (v - v.mean()) / sd if sd and not math.isnan(sd) else v * np.nan


def nifty200_of(m: str, universe: dict[str, str]) -> set[str]:
    """The Nifty 200 as known at m: the top 200 of the point-in-time list, or today's published Nifty 200 after it ends."""
    if m > max(snapshots):
        return {e for e in today200 if e in universe}
    usable = [k for k in rank_of if k <= m and snapshots[k].pit_available_date.max() <= month_end(m)]
    return {e for e, r in rank_of[max(usable)].items() if r <= 200} if usable else set()


def regime_mix(m: str) -> float:
    """Share of the score given to Momentum (the rest to Low Volatility), from the regime model's label for month m.
    Fixed before testing: lean into Momentum when the market is rising, into Low Volatility when it is under stress."""
    label = allocations[m].get("regime_label") or ""
    return 1.0 if label in ("Bull / Expansion", "Recovery") else 0.0 if label in ("Bear / Stress", "High Volatility / Risk-Off") else 0.5


def mlv_portfolio(ents: list[str], sectors: dict[str, str], mix: float):
    """The PICKS best on mix x Momentum + (1 - mix) x Low Volatility z-scores, equal weight, same limits."""
    frame = pd.DataFrame({k: v.loc[m, ents] for k, v in feat.items()})
    mom = pd.concat([zscore(frame.momentum_12_1), zscore(frame.return_6m), zscore(frame.return_3m)], axis=1).mean(axis=1)
    lv = pd.concat([zscore(frame.volatility_6m, False), zscore(frame.volatility_12m, False), zscore(frame.max_drawdown_12m)], axis=1).mean(axis=1)
    top = (mix * mom + (1 - mix) * lv).dropna().sort_values(ascending=False).head(PICKS)
    alloc = build_target_weights({e: 1.0 for e in top.index}, sectors={e: sectors[e] for e in top.index}, constraints=CONSTRAINTS)
    return {e: round(w, 6) for e, w in alloc.weights.items() if round(w, 6) > 0}, top


today200 = {sym_entity[s["symbol"]] for s in json.loads((SNAP / "stocks.json").read_text()) if s["symbol"] in sym_entity}
n200_by_month: dict[str, dict[str, float]] = {}
static_by_month: dict[str, dict[str, float]] = {}
static200_by_month: dict[str, dict[str, float]] = {}
latest200: list[dict] = []

# ── Monthly scores, baskets and targets ───────────────────────────────────
allocations = {a["month"]: a for a in json.loads((SNAP / "factor_allocations.json").read_text()) if a.get("applied_factor_weights")}
targets_by_month: dict[str, dict[str, float]] = {}
previous_by_month: dict[str, dict[str, float]] = {}
latest_rows, latest_baskets, coverage = [], {}, []
for m in sorted(allocations):
    if m not in wide.index or m < all_months[0]:
        continue
    universe, source = members(m)
    if not universe:
        continue
    ents = [e for e in universe if e in wide.columns and history.at[m, e] >= MIN_PRICE_MONTHS and not math.isnan(wide.at[m, e])]
    fundamentals = {}
    for e in ents:
        f = latest_fundamentals(e, m)
        if not f:
            continue
        year, vals = f
        metrics = {k: float(vals[k]) for k in ("profit_margin", "revenue_growth", "earnings_growth", "debt_equity") if nz(vals[k])}
        eps = vals["eps"]
        fy_month = f"{year}-03"
        if nz(eps) and (e, fy_month) in month_close.index:
            # Price now on the fiscal year's share basis: year-end close moved by the adjusted index.
            price = month_close.at[(e, fy_month), "close"] * wide.at[m, e] / month_close.at[(e, fy_month), "idx"]
            metrics["earnings_yield_ttm"] = eps / price
            if eps > 0:
                metrics["monthly_pe"] = price / eps
        fundamentals[e] = metrics
    # Same rule as the Nifty 200 model: a stock needs fundamentals to be modelled.
    scored = [e for e in ents if fundamentals.get(e)]
    coverage.append({"month": m, "members": len(universe), "priced": len(ents), "modelled": len(scored), "membership": source})
    if len(scored) < 60:
        continue
    frame = pd.DataFrame({k: v.loc[m, scored] for k, v in feat.items()})
    scores = {
        "Momentum": pd.concat([zscore(frame.momentum_12_1), zscore(frame.return_6m), zscore(frame.return_3m)], axis=1).mean(axis=1),
        "Low Volatility": pd.concat([zscore(frame.volatility_6m, False), zscore(frame.volatility_12m, False), zscore(frame.max_drawdown_12m)], axis=1).mean(axis=1),
    }
    sectors = {e: universe[e] for e in scored}
    fs, _ = factor_engine.build_factor_scores({e: fundamentals[e] for e in scored}, sectors)
    scores["Value"] = pd.Series({e: v for e, v in fs.get("Value", {}).items() if v is not None}, dtype=float)
    scores["Quality"] = pd.Series({e: v for e, v in fs.get("Quality", {}).items() if v is not None}, dtype=float)

    weights = allocations[m]["applied_factor_weights"]
    appetite, sources, baskets = defaultdict(float), defaultdict(list), {}
    for fname in FACTORS:
        top = scores[fname].dropna().sort_values(ascending=False).head(TOP_K)
        baskets[fname] = [newest[e] for e in top.index]
        fw = float(weights[WKEYS[fname]])
        if fw <= 0 or top.empty:
            continue
        lo, spread = top.min(), top.max() - top.min()
        for e, v in top.items():
            appetite[e] += fw * (1.0 if spread <= 1e-12 else (v - lo) / spread)
            sources[e].append(fname)
    # Previous rule, kept for comparison: factor sleeves stacked by allocation.
    alloc = build_target_weights(dict(appetite), sectors={e: sectors[e] for e in appetite}, constraints=CONSTRAINTS)
    previous_by_month[m] = {e: round(w, 6) for e, w in alloc.weights.items() if round(w, 6) > 0}
    # Published rule (Momentum + Low Volatility). Chosen on 2016-2020 results only
    # and confirmed on 2021-2026 (see the validation block in the output).
    mix = regime_mix(m)
    tw, mlv = mlv_portfolio(scored, sectors, mix)
    targets_by_month[m] = tw
    static_by_month[m] = mlv_portfolio(scored, sectors, 0.5)[0]
    # Same rule on the Nifty 200 alone, scored within that list.
    in200 = nifty200_of(m, universe)
    s200 = [e for e in scored if e in in200]
    if len(s200) >= 60:
        tw200, top200 = mlv_portfolio(s200, sectors, mix)
        n200_by_month[m] = tw200
        static200_by_month[m] = mlv_portfolio(s200, sectors, 0.5)[0]
        latest200 = [{"month": m, "symbol": newest[e], "target_weight": w, "factor_sources": ["Momentum"] if mix == 1 else ["Low Volatility"] if mix == 0 else ["Momentum", "Low Volatility"],
                      "combined_score": round(float(top200[e]), 6), "sector": current_isin_entity.get(e, sectors[e]),
                      "regime_label": allocations[m].get("regime_label")}
                     for e, w in sorted(tw200.items(), key=lambda kv: (-kv[1], -float(top200[kv[0]])))]
    latest_rows = [{
        "month": m, "symbol": newest[e], "target_weight": w, "factor_sources": ["Momentum"] if mix == 1 else ["Low Volatility"] if mix == 0 else ["Momentum", "Low Volatility"],
        "combined_score": round(float(mlv[e]), 6), "sector": current_isin_entity.get(e, sectors[e]),
        "regime_label": allocations[m].get("regime_label"),
    } for e, w in sorted(tw.items(), key=lambda kv: (-kv[1], -float(mlv[kv[0]])))]
    latest_baskets = {"month": m, "weights": weights, "baskets": baskets}

# ── Comparison backtest on one price basis ────────────────────────────────
n200 = defaultdict(dict)
for t in json.loads((SNAP / "portfolio_targets.json").read_text()):
    ent = sym_entity.get(t["symbol"])
    if ent and t["target_weight"] > 0:
        n200[t["month"]][ent] = t["target_weight"]
idx200 = {r["month"]: r["close"] for r in json.loads((SNAP / "market_index.json").read_text()) if r["index_name"] == "NIFTY 200" and r.get("close")}


def run(book: dict[str, dict[str, float]], months: list[str]):
    rets, prev = [], {}
    for m in months:
        nm = add_months(m, 1)
        w = book.get(m, {})
        turnover = sum(abs(w.get(k, 0) - prev.get(k, 0)) for k in set(w) | set(prev))
        r = -turnover * COST
        for e, wt in w.items():
            a, b = wide.at[m, e] if e in wide.columns else np.nan, wide.at[nm, e] if (e in wide.columns and nm in wide.index) else np.nan
            if not (math.isnan(a) or math.isnan(b)):
                r += wt * (b / a - 1)
        rets.append(r)
        prev = w
    return rets


def stats(rets, months):
    curve = [100.0]
    for r in rets:
        curve.append(curve[-1] * (1 + r))
    peak, dd = 100.0, 0.0
    for v in curve:
        peak = max(peak, v)
        dd = min(dd, v / peak - 1)
    mean = sum(rets) / len(rets)
    vol = math.sqrt(sum((r - mean) ** 2 for r in rets) / (len(rets) - 1)) * math.sqrt(12)
    cagr = (curve[-1] / 100) ** (12 / len(rets)) - 1
    return {"cagr": round(cagr, 4), "vol": round(vol, 4), "maxDrawdown": round(dd, 4), "sharpeLike": round(cagr / vol, 2) if vol else None,
            "curve": [round(v, 2) for v in curve]}


common = [m for m in sorted(targets_by_month) if m in n200 and add_months(m, 1) in wide.index and m in idx200 and add_months(m, 1) in idx200]
ew, ew_today = {}, {}
for m in common:
    today = [e for e in current_isin_entity if e in wide.columns and not math.isnan(wide.at[m, e])]
    ew_today[m] = {e: 1 / len(today) for e in today}
    uni, _ = members(m)
    names = [e for e in uni if e in wide.columns and not math.isnan(wide.at[m, e])]
    ew[m] = {e: 1 / len(names) for e in names}
index_rets = [idx200[add_months(m, 1)] / idx200[m] - 1 for m in common]

ew200 = {m: {e: 1 / len(x) for e in x} for m in common for x in [[e for e in nifty200_of(m, members(m)[0]) if e in wide.columns and not math.isnan(wide.at[m, e])]] if x}
backtest = {
    "months": [add_months(m, 1) for m in common],
    "start": common[0] if common else None,
    "method": "Each month's targets held from that month-end close to the next, on split-adjusted closes (dividends excluded), less 0.10% per traded side. Nifty 200 lines use the real Nifty 200 of each month, except the published one, which uses today's list.",
    "nifty500Model": stats(run(targets_by_month, common), common),
    "nifty500Static": stats(run(static_by_month, common), common),
    "nifty500Previous": stats(run(previous_by_month, common), common),
    "nifty200Model": stats(run(n200_by_month, common), common),
    "nifty200Static": stats(run(static200_by_month, common), common),
    "nifty200Published": stats(run(n200, common), common),
    "nifty500EqualWeight": stats(run(ew, common), common),
    # Same stocks chosen with hindsight: only companies in today's index. The
    # gap to the line above is survivorship bias, which also flatters any
    # backtest run on today's Nifty 200 list.
    "todaysMembersEqualWeight": stats(run(ew_today, common), common),
    "nifty200Index": stats(index_rets, common),
    "nifty200EqualWeight": stats(run(ew200, common), common),
    # Regime model label behind each month's picks (None before it starts).
    "regimes": [allocations[m].get("regime_label") for m in common],
}

def split_stats(book):
    out = {}
    for label, ms in (("train", [m for m in common if m <= "2020-12"]), ("test", [m for m in common if m >= "2021-01"])):
        st = stats(run(book, ms), ms)
        out[label] = {k: st[k] for k in ("cagr", "maxDrawdown", "sharpeLike")}
    return out


validation = {
    "rule": f"Top {PICKS} stocks on Momentum and Low Volatility, mixed by the regime model: Momentum in Bull or Recovery, Low Volatility in Bear or High Volatility, half each when Sideways. Equal weight, 5% per stock, 30% per sector.",
    "selection": "The stock rule was chosen on 2016-2020 only; the regime mix was fixed before any test. The regime model only labels months from 2020, so most of its evidence is 2021-2026.",
    "trainMonths": [m for m in common if m <= "2020-12"][0:1] + [m for m in common if m <= "2020-12"][-1:],
    "testMonths": [m for m in common if m >= "2021-01"][0:1] + [m for m in common if m >= "2021-01"][-1:],
    "model": split_stats(targets_by_month),
    "static": split_stats(static_by_month),
    "previous": split_stats(previous_by_month),
    "equalWeight": split_stats(ew),
}
validation200 = {
    "model": split_stats(n200_by_month),
    "static": split_stats(static200_by_month),
    "published": split_stats(n200),
    "equalWeight": split_stats(ew200),
}

latest = coverage[-1] if coverage else {}
modelled_now = {r["symbol"] for r in latest_rows}
doc = {
    "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
    "modelMonth": latest_rows[0]["month"] if latest_rows else None,
    "targets": latest_rows,
    "baskets": latest_baskets,
    "coverage": {"latest": latest, "history": coverage, "splitsAdjusted": splits_found, "pricesThrough": bundle_last_month,
                 "reportLagMonths": REPORT_LAG_MONTHS},
    "backtest": backtest,
    "validation": validation,
    "validation200": validation200,
    "sources": [
        "Membership: Nifty 500 point-in-time reconstruction (third party), used from each list's availability date; current NSE list after Sep 2026.",
        "Prices: NSE daily closes, split-adjusted by joining ISINs and standard split/bonus ratios; recent months from NSE archives.",
        "Financials: annual statements from public NSE annual reports, PhdSatyam/Phddata (CC BY 4.0); a fiscal year is used six months after it ends.",
    ],
}
OUT.write_text(json.dumps(doc, separators=(",", ":")))
# Small file the dashboard loads at start: the Nifty 200 plan targets on the same rule.
OUT200.write_text(json.dumps({"generatedAt": doc["generatedAt"], "modelMonth": latest200[0]["month"] if latest200 else None,
                              "rule": validation["rule"], "regime": allocations[latest200[0]["month"]].get("regime_label") if latest200 else None,
                              "targets": latest200}, separators=(",", ":")))
print(json.dumps({
    "modelMonth": doc["modelMonth"], "targets": len(latest_rows), "coverageLatest": latest, "splits": splits_found,
    "months": len(targets_by_month), "backtest": {k: {kk: vv for kk, vv in v.items() if kk != "curve"} for k, v in backtest.items() if isinstance(v, dict)},
    "backtestRange": [backtest["start"], backtest["months"][-1] if backtest["months"] else None],
    "bytes": OUT.stat().st_size, "n200Targets": len(latest200), "validation200": validation200,
}, indent=1))

