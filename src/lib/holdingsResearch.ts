/**
 * Historical research on the user's own saved holdings.
 *
 * Everything here is descriptive and illustrative: it uses the dated daily
 * closes and the latest published monthly model targets in the selected
 * snapshot. It never places orders or changes holdings.
 */
import { inScope, sizeBand, type SizeScope } from "@/lib/sizeBands";
import { NO_GUARDRAILS, type Guardrails } from "@/lib/guardrails";
import { getDailyStockPrices, getNifty500Targets, getPortfolioTargets, getStocks, getUniverseExtension } from "@/lib/data";
import { portfolioRules } from "@/lib/portfolioEngine";
import type { RiskPreference } from "@/lib/portfolioInputs";

export const RESEARCH_FEE = 0.002;          // estimated cost per side
export const RESEARCH_MINIMUM_ORDER = 1000; // ₹ order minimum
const WINDOW_SESSIONS = 21;                 // about one trading month
const CORPORATE_ACTION_JUMP = -0.35;        // single-interval fall that suggests a split or bonus

export interface ResearchHolding { symbol: string; quantity: number; avgPrice?: number }

export interface ResearchStock {
  symbol: string;
  sector: string;
  quantity: number;
  avgPrice: number | null;
  close: number;
  low: number;
  high: number;
  average: number;
  priceChange: number;
  volatility: number;
  drawdown: number;
  count: number;
  value: number;
  acquisition: number | null;
  targetWeight: number;
  factors: string[];
  held: boolean;
  corporateActionSuspected: boolean;
}

export interface HoldingsResearch {
  stocks: ResearchStock[];          // held stocks with usable prices
  candidates: ResearchStock[];      // model targets not currently held
  unpriced: string[];               // held symbols without a usable window
  first: string;
  last: string;
  sessions: number;
  modelMonth: string;
  universeMove: number | null;      // equal-weight move of every tracked stock over the window
}

function sessionWindow(): string[] {
  const days = new Set<string>();
  for (const row of getDailyStockPrices("RELIANCE")) days.add(row.session_date);
  // Fall back to every symbol if the reference stock is missing.
  if (days.size < 2) for (const stock of getStocks()) for (const row of getDailyStockPrices(stock.symbol)) days.add(row.session_date);
  return [...days].sort().slice(-WINDOW_SESSIONS);
}

function describe(symbol: string, window: string[]) {
  const bySession = new Map<string, number>();
  for (const row of getDailyStockPrices(symbol)) {
    if (row.close > 0 && Number.isFinite(row.close) && !bySession.has(row.session_date)) bySession.set(row.session_date, row.close);
  }
  const prices = window.map((day) => bySession.get(day)).filter((x): x is number => x !== undefined);
  if (prices.length < 3) return null;
  const changes = prices.slice(1).map((price, i) => price / prices[i] - 1);
  const mean = changes.reduce((s, x) => s + x, 0) / changes.length;
  const volatility = Math.sqrt(changes.reduce((s, x) => s + (x - mean) ** 2, 0) / (changes.length - 1));
  let peak = prices[0], drawdown = 0;
  for (const price of prices) { peak = Math.max(peak, price); drawdown = Math.min(drawdown, price / peak - 1); }
  return {
    close: prices.at(-1)!, low: Math.min(...prices), high: Math.max(...prices),
    average: prices.reduce((s, x) => s + x, 0) / prices.length,
    priceChange: prices.at(-1)! / prices[0] - 1, volatility, drawdown, count: prices.length,
    corporateActionSuspected: changes.some((x) => x <= CORPORATE_ACTION_JUMP),
  };
}

/** Which model's targets to use: the published Nifty 200 one, or the Nifty 500 rerun (load it first). */
export type ModelUniverse = "200" | "500";

export function buildHoldingsResearch(holdings: ResearchHolding[], universe: ModelUniverse = "200"): HoldingsResearch | null {
  const window = sessionWindow();
  if (window.length < 3) return null;
  const targets: { month: string; symbol: string; target_weight: number; factor_sources: string[]; sector?: string }[] =
    universe === "500" ? getNifty500Targets() : getPortfolioTargets();
  const modelMonth = targets[0]?.month ?? "Unavailable";
  const sectorOf = new Map<string, string>([
    ...(getUniverseExtension()?.stocks ?? []).map((s) => [s.symbol, s.industry] as [string, string]),
    ...targets.filter((t) => t.sector).map((t) => [t.symbol, t.sector!] as [string, string]),
    ...getStocks().filter((s) => s.sector).map((s) => [s.symbol, s.sector] as [string, string]),
  ]);
  const targetBySymbol = new Map(targets.map((t) => [t.symbol, t]));

  const merged = new Map<string, ResearchHolding>();
  for (const h of holdings) {
    if (!h.symbol || !(h.quantity > 0)) continue;
    const prior = merged.get(h.symbol);
    if (!prior) { merged.set(h.symbol, { ...h }); continue; }
    const qty = prior.quantity + h.quantity;
    const cost = prior.avgPrice !== undefined && h.avgPrice !== undefined
      ? (prior.avgPrice * prior.quantity + h.avgPrice * h.quantity) / qty : undefined;
    merged.set(h.symbol, { symbol: h.symbol, quantity: qty, avgPrice: cost });
  }

  const build = (symbol: string, quantity: number, avgPrice: number | undefined, held: boolean): ResearchStock | null => {
    const stats = describe(symbol, window);
    if (!stats) return null;
    const target = targetBySymbol.get(symbol);
    return {
      symbol, quantity, held, ...stats,
      sector: sectorOf.get(symbol) ?? "Unknown",
      avgPrice: avgPrice ?? null,
      value: stats.close * quantity,
      acquisition: avgPrice !== undefined ? avgPrice * quantity : null,
      targetWeight: target?.target_weight ?? 0,
      factors: target?.factor_sources ?? [],
    };
  };

  const stocks: ResearchStock[] = [], unpriced: string[] = [];
  for (const h of merged.values()) {
    const row = build(h.symbol, h.quantity, h.avgPrice, true);
    if (row) stocks.push(row); else unpriced.push(h.symbol);
  }
  const candidates = targets
    .filter((t) => !merged.has(t.symbol) && t.target_weight > 0)
    .map((t) => build(t.symbol, 0, undefined, false))
    .filter((x): x is ResearchStock => x !== null);

  const moves = getStocks().map((s) => describe(s.symbol, window)?.priceChange).filter((x): x is number => x !== undefined);
  const universeMove = moves.length ? moves.reduce((s, x) => s + x, 0) / moves.length : null;

  stocks.sort((a, b) => b.value - a.value);
  return { stocks, candidates, unpriced, first: window[0], last: window.at(-1)!, sessions: window.length, modelMonth, universeMove };
}

export interface PlanRow { stock: ResearchStock; target: number; desired: number; quantity: number; buy: number; sell: number; cost: number; heldBack: string | null }

export function buildResearchPlan(research: HoldingsResearch, cash: number, preference: RiskPreference = "moderate", scope: SizeScope = "200", guardrails: Guardrails = NO_GUARDRAILS) {
  // The user's own guardrails can only tighten the model's limits.
  const base = portfolioRules[preference] ?? portfolioRules.moderate;
  const limits = {
    holding: Math.min(base.holding, guardrails.maxStock ?? Infinity),
    sector: Math.min(base.sector, guardrails.maxSector ?? Infinity),
    reserve: Math.max(base.reserve, guardrails.minReserve ?? 0),
  };
  // Narrowing the size band keeps the same invested total: in-band model
  // weights are scaled up, then capped per stock below. Out-of-band holdings
  // get no target, so the plan reduces them.
  const all = [...research.stocks, ...research.candidates];
  const totalTarget = all.reduce((s, x) => s + x.targetWeight, 0);
  const keptTarget = all.filter((x) => inScope(x.symbol, scope)).reduce((s, x) => s + x.targetWeight, 0);
  const scale = keptTarget > 0 ? totalTarget / keptTarget : 0;
  const universe = all.filter((x) => x.held || inScope(x.symbol, scope))
    .map((x) => inScope(x.symbol, scope) ? { ...x, targetWeight: x.targetWeight * scale } : { ...x, targetWeight: 0 });
  const nav = research.stocks.reduce((s, x) => s + x.value, cash);
  const friction = (gross: number) => Math.ceil(Math.abs(gross) * RESEARCH_FEE * 100) / 100;
  const reserve = nav * limits.reserve;
  let settled = cash;

  // Sells first. Sale proceeds stay unsettled, so they do not fund buys.
  const rows: PlanRow[] = universe.map((stock) => {
    const target = Math.min(stock.targetWeight, limits.holding);
    const desired = Math.floor((nav * target) / stock.close);
    const excess = Math.max(0, stock.quantity - desired);
    const gross = excess * stock.close;
    const sell = excess > 0 && gross >= RESEARCH_MINIMUM_ORDER && settled - friction(gross) >= 0 ? excess : 0;
    if (sell) settled -= friction(gross);
    return { stock, target, desired, quantity: stock.quantity - sell, sell, buy: 0, cost: sell ? friction(gross) : 0, heldBack: null as string | null };
  });

  // Buys in order of model weight, funded only by settled cash above the reserve
  // and kept inside the user's guardrails (sector, smaller companies, new money).
  const sectorValue = new Map<string, number>();
  let smallValue = 0, newMoney = 0;
  for (const r of rows) {
    const v = r.quantity * r.stock.close;
    sectorValue.set(r.stock.sector, (sectorValue.get(r.stock.sector) ?? 0) + v);
    if (sizeBand(r.stock.symbol) === "Small") smallValue += v;
  }
  for (const row of [...rows].sort((a, b) => b.target - a.target)) {
    const wanted = Math.max(0, row.desired - row.quantity);
    if (!wanted) continue;
    if (guardrails.paused) { row.heldBack = "New buys are paused in your guardrails."; continue; }
    const price = row.stock.close * (1 + RESEARCH_FEE);
    const small = sizeBand(row.stock.symbol) === "Small";
    const rooms: [number, string][] = [[Math.floor((settled - reserve) / price), ""]];
    if (guardrails.maxSector !== null) rooms.push([Math.floor((limits.sector * nav - (sectorValue.get(row.stock.sector) ?? 0)) / row.stock.close), `your ${(limits.sector * 100).toFixed(0)}% sector limit`]);
    if (small && guardrails.maxSmall !== null) rooms.push([Math.floor((guardrails.maxSmall * nav - smallValue) / row.stock.close), `your ${(guardrails.maxSmall * 100).toFixed(0)}% limit on smaller companies`]);
    if (guardrails.maxNewMoney !== null) rooms.push([Math.floor((guardrails.maxNewMoney - newMoney) / price), `your ₹${Math.round(guardrails.maxNewMoney).toLocaleString("en-IN")} limit on new money per plan`]);
    const [room, why] = rooms.reduce((a, b) => (b[0] < a[0] ? b : a));
    const shares = Math.max(0, Math.min(wanted, room));
    if (shares < wanted && why) row.heldBack = `${shares ? `Cut from ${wanted} to ${shares} shares` : "Not bought"} by ${why}.`;
    const gross = shares * row.stock.close;
    if (shares > 0 && gross >= RESEARCH_MINIMUM_ORDER) {
      row.cost += friction(gross); row.buy = shares; row.quantity += shares; settled -= gross + friction(gross);
      newMoney += gross;
      sectorValue.set(row.stock.sector, (sectorValue.get(row.stock.sector) ?? 0) + gross);
      if (small) smallValue += gross;
    }
  }

  const totalCost = rows.reduce((s, r) => s + r.cost, 0);
  const proceeds = rows.reduce((s, r) => s + r.sell * r.stock.close, 0);
  const postNav = nav - totalCost;
  const sectors = new Map<string, number>();
  for (const r of rows) if (r.quantity > 0) sectors.set(r.stock.sector, (sectors.get(r.stock.sector) ?? 0) + (r.quantity * r.stock.close) / postNav);
  const breaches = [
    ...rows.filter((r) => (r.quantity * r.stock.close) / postNav > limits.holding + 1e-9)
      .map((r) => `${r.stock.symbol} stays above the ${(limits.holding * 100).toFixed(1)}% holding limit`),
    ...[...sectors].filter(([, w]) => w > limits.sector + 1e-9)
      .map(([s]) => `${s} stays above the ${(limits.sector * 100).toFixed(0)}% sector limit`),
  ];
  const visible = rows.filter((r) => r.stock.held || r.buy > 0 || r.heldBack)
    .sort((a, b) => Number(b.buy + b.sell > 0) - Number(a.buy + a.sell > 0) || b.quantity * b.stock.close - a.quantity * a.stock.close);
  return { rows: visible, nav, postNav, totalCost, settled, proceeds, remaining: settled + proceeds, sectors, breaches, limits, reserve, scope, guardrails };
}
