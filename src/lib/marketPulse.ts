/**
 * Market-wide summaries built from the retained daily closes of every tracked
 * Nifty 200 stock: movers, breadth, sector performance and an equal-weight
 * index. Everything is descriptive and dated to the last retained session.
 */
import { getAllDailyStockPrices, getPortfolioTargets, getStocks } from "@/lib/data";

export type Period = "1D" | "1W" | "1M";
const LOOKBACK: Record<Period, number> = { "1D": 1, "1W": 5, "1M": 21 };

export interface StockPulse {
  symbol: string;
  name: string;
  sector: string;
  close: number;
  change: Record<Period, number | null>;
  volume: number;
  volumeRatio: number | null; // last volume / 20-session average
  high: number;               // highest close in the retained window
  low: number;
  inPicks: boolean;
  spark: number[];            // last 21 closes
}

export interface SectorPulse { sector: string; count: number; change: Record<Period, number | null> }

export interface MarketPulse {
  sessions: string[];
  last: string;
  stocks: StockPulse[];
  sectors: SectorPulse[];
  breadth: { up: number; down: number; flat: number };
  nearHigh: number;
  nearLow: number;
  index: { date: string; value: number }[]; // equal-weight, 100 at first session
  closes: Map<string, Map<string, { close: number; volume: number }>>;
}

let cache: MarketPulse | null = null;

const avg = (xs: number[]) => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;

export function getMarketPulse(): MarketPulse | null {
  if (cache) return cache;
  const rows = getAllDailyStockPrices();
  if (!rows.length) return null;
  const sessions = [...new Set(rows.map((r) => r.session_date))].sort();
  if (sessions.length < 3) return null;
  const meta = new Map(getStocks().map((s) => [s.symbol, s]));
  const picks = new Set(getPortfolioTargets().filter((t) => t.target_weight > 0).map((t) => t.symbol));

  const bySymbol = new Map<string, Map<string, { close: number; volume: number }>>();
  for (const r of rows) {
    if (!(r.close > 0)) continue;
    let m = bySymbol.get(r.symbol);
    if (!m) bySymbol.set(r.symbol, (m = new Map()));
    if (!m.has(r.session_date)) m.set(r.session_date, { close: r.close, volume: r.volume });
  }

  const stocks: StockPulse[] = [];
  for (const [symbol, m] of bySymbol) {
    const series = sessions.map((d) => m.get(d)).filter((x): x is { close: number; volume: number } => !!x);
    if (series.length < 3 || !m.has(sessions.at(-1)!)) continue;
    const closes = series.map((x) => x.close);
    const close = closes.at(-1)!;
    const change = (n: number) => closes.length > n ? close / closes[closes.length - 1 - n] - 1 : null;
    const vols = series.slice(-21, -1).map((x) => x.volume);
    const avgVol = avg(vols);
    stocks.push({
      symbol, name: meta.get(symbol)?.name ?? symbol, sector: meta.get(symbol)?.sector ?? "Other",
      close, change: { "1D": change(1), "1W": change(5), "1M": change(21) },
      volume: series.at(-1)!.volume, volumeRatio: avgVol ? series.at(-1)!.volume / avgVol : null,
      high: Math.max(...closes), low: Math.min(...closes), inPicks: picks.has(symbol), spark: closes.slice(-21),
    });
  }

  const sectorMap = new Map<string, StockPulse[]>();
  for (const s of stocks) sectorMap.set(s.sector, [...(sectorMap.get(s.sector) ?? []), s]);
  const sectors = [...sectorMap].map(([sector, list]) => ({
    sector, count: list.length,
    change: Object.fromEntries((Object.keys(LOOKBACK) as Period[]).map((p) => [p, avg(list.map((s) => s.change[p]).filter((x): x is number => x !== null))])) as Record<Period, number | null>,
  })).sort((a, b) => (b.change["1M"] ?? 0) - (a.change["1M"] ?? 0));

  const breadth = { up: 0, down: 0, flat: 0 };
  for (const s of stocks) { const c = s.change["1D"]; if (c === null) continue; if (c > 0.0005) breadth.up++; else if (c < -0.0005) breadth.down++; else breadth.flat++; }

  // Equal-weight index: average daily return of every stock priced on both days.
  const index = [{ date: sessions[0], value: 100 }];
  for (let i = 1; i < sessions.length; i++) {
    const rets: number[] = [];
    for (const m of bySymbol.values()) {
      const a = m.get(sessions[i - 1]), b = m.get(sessions[i]);
      if (a && b) { const r = b.close / a.close - 1; if (Math.abs(r) < 0.25) rets.push(r); }
    }
    index.push({ date: sessions[i], value: index[i - 1].value * (1 + (avg(rets) ?? 0)) });
  }

  cache = {
    sessions, last: sessions.at(-1)!, stocks, sectors, breadth, index, closes: bySymbol,
    nearHigh: stocks.filter((s) => s.close >= s.high * 0.98).length,
    nearLow: stocks.filter((s) => s.close <= s.low * 1.02).length,
  };
  return cache;
}

/** Daily value of a set of holdings over the retained sessions, carrying the last close forward. */
export function holdingsValueHistory(holdings: { symbol: string; quantity: number }[]): { date: string; value: number }[] {
  const pulse = getMarketPulse();
  if (!pulse) return [];
  const last = new Map<string, number>();
  return pulse.sessions.map((date) => {
    let value = 0, priced = 0;
    for (const h of holdings) {
      const c = pulse.closes.get(h.symbol)?.get(date)?.close;
      if (c !== undefined) last.set(h.symbol, c);
      const v = last.get(h.symbol);
      if (v !== undefined) { value += v * h.quantity; priced++; }
    }
    return priced === holdings.length ? { date, value } : null;
  }).filter((x): x is { date: string; value: number } => x !== null);
}
