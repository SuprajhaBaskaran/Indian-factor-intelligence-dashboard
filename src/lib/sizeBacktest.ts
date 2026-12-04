/**
 * Indicative comparison of the model restricted to company-size bands.
 *
 * Each month the model's published target weights are kept only for stocks in
 * the chosen band, scaled back up to the same invested total, capped per stock,
 * and held for the following month at monthly closes, less 0.10% per traded
 * side. All three bands use the same simplified method, so they can be compared
 * with each other. They cannot be compared with the official backtest on
 * Trust: today's index members are applied to every past month and the
 * model's warm-up period is not modelled.
 */
import { getAllPortfolioTargets, getAllStockPrices } from "@/lib/data";
import { inScope, type SizeScope } from "@/lib/sizeBands";

const COST = 0.001;
const CAP = 0.10;

export interface SizeTrack {
  scope: SizeScope;
  months: string[];
  curve: number[];        // growth of 100, one point per month plus the start
  cagr: number;
  drawdown: number;
  vol: number;
  avgStocks: number;
}

let cache: SizeTrack[] | null = null;

export function getSizeBacktest(): SizeTrack[] {
  if (cache) return cache;
  const prices = new Map<string, number>();
  const monthSet = new Set<string>();
  for (const p of getAllStockPrices()) {
    if (p.close && p.close > 0) { prices.set(`${p.symbol}|${p.month}`, p.close); monthSet.add(p.month); }
  }
  const priceMonths = [...monthSet].sort();
  const next = new Map(priceMonths.map((m, i) => [m, priceMonths[i + 1]]));

  const byMonth = new Map<string, { symbol: string; weight: number }[]>();
  for (const t of getAllPortfolioTargets()) {
    if (!(t.target_weight > 0)) continue;
    const list = byMonth.get(t.month) ?? [];
    list.push({ symbol: t.symbol, weight: t.target_weight });
    byMonth.set(t.month, list);
  }
  const months = [...byMonth.keys()].sort().filter((m) => next.get(m));
  if (months.length < 12) return (cache = []);

  cache = (["200", "100", "50"] as SizeScope[]).map((scope) => {
    const curve = [100];
    const rets: number[] = [];
    let prev = new Map<string, number>();
    let stocks = 0;
    for (const m of months) {
      const nm = next.get(m)!;
      const rows = byMonth.get(m)!;
      const total = rows.reduce((s, r) => s + r.weight, 0);
      const kept = rows.filter((r) => inScope(r.symbol, scope) && prices.has(`${r.symbol}|${m}`) && prices.has(`${r.symbol}|${nm}`));
      const keptTotal = kept.reduce((s, r) => s + r.weight, 0);
      const weights = new Map(kept.map((r) => [r.symbol, keptTotal > 0 ? Math.min(CAP, (r.weight * total) / keptTotal) : 0]));
      const turnover = [...new Set([...weights.keys(), ...prev.keys()])].reduce((s, k) => s + Math.abs((weights.get(k) ?? 0) - (prev.get(k) ?? 0)), 0);
      let ret = -turnover * COST;
      for (const [symbol, w] of weights) {
        const r = prices.get(`${symbol}|${nm}`)! / prices.get(`${symbol}|${m}`)! - 1;
        // Unadjusted closes: a move this large is almost always a split or bonus, not a return.
        if (r > -0.5 && r < 1) ret += w * r;
      }
      rets.push(ret);
      curve.push(curve.at(-1)! * (1 + ret));
      stocks += kept.length;
      prev = weights;
    }
    let peak = 100, drawdown = 0;
    for (const v of curve) { peak = Math.max(peak, v); drawdown = Math.min(drawdown, v / peak - 1); }
    const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
    const vol = Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length - 1)) * Math.sqrt(12);
    return { scope, months: months.map((m) => next.get(m)!), curve, cagr: (curve.at(-1)! / 100) ** (12 / rets.length) - 1, drawdown, vol, avgStocks: stocks / months.length };
  });
  return cache;
}
