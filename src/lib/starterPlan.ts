/**
 * Starter plan for someone investing fresh money with no holdings.
 *
 * It picks a small, diversified basket from the latest published model
 * targets, filtered by the user's risk choice, sizes it in whole shares at the
 * latest dated closes and splits the purchase into staged buys whose number
 * depends on the risk choice and the current market stance. It is an
 * illustrative research plan and never places orders.
 */
import { inScope, sizeBand, type SizeScope } from "@/lib/sizeBands";
import { NO_GUARDRAILS, type Guardrails } from "@/lib/guardrails";
import { getLatestDecision, getLatestRegime } from "@/lib/data";
import { buildHoldingsResearch, RESEARCH_FEE, RESEARCH_MINIMUM_ORDER, type ResearchStock } from "@/lib/holdingsResearch";
import { portfolioRules } from "@/lib/portfolioEngine";
import type { RiskPreference } from "@/lib/portfolioInputs";

interface Profile {
  label: string;
  basket: number;            // stocks to aim for
  maxStock: number;          // max share of investable cash in one stock
  perSector: number;         // max stocks per sector
  volatilityPercentile: number; // keep stocks at or below this percentile of model picks
  maxDrawdown: number;       // exclude picks that fell more than this in the window
  stages: number;            // staged buys in a calm market
  description: string;
}

export const starterProfiles: Record<RiskPreference, Profile> = {
  conservative: { label: "Careful", basket: 8, maxStock: 0.14, perSector: 2, volatilityPercentile: 0.5, maxDrawdown: -0.08, stages: 3,
    description: "steadier stocks only, spread across sectors, bought in three steps" },
  moderate: { label: "Balanced", basket: 10, maxStock: 0.15, perSector: 2, volatilityPercentile: 0.8, maxDrawdown: -0.15, stages: 2,
    description: "the model's stronger picks minus the most volatile ones, bought in two steps" },
  aggressive: { label: "Growth", basket: 12, maxStock: 0.2, perSector: 3, volatilityPercentile: 1, maxDrawdown: -1, stages: 1,
    description: "the model's strongest picks, bought together" },
};

export interface StarterRow {
  stock: ResearchStock;
  weight: number;
  price: number;
  shares: number;
  amount: number;
  stages: number[];   // shares per stage
  why: string;
}

export interface StarterStage { index: number; label: string; when: string; amount: number; shares: number }

export interface StarterPlan {
  profile: Profile;
  rows: StarterRow[];
  stages: StarterStage[];
  invested: number;
  fees: number;
  reserve: number;
  leftover: number;
  modelMonth: string;
  priceDate: string;
  marketNote: string;
  stagedForMarket: boolean;
  skippedExpensive: string[];
}

const monthName = (date: Date) => date.toLocaleDateString("en-IN", { month: "long", year: "numeric" });

function percentile(values: number[], p: number) {
  if (!values.length) return Infinity;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
}

export function buildStarterPlan(cash: number, preference: RiskPreference = "moderate", scope: SizeScope = "200", guardrails: Guardrails = NO_GUARDRAILS): StarterPlan | null {
  const all = buildHoldingsResearch([], scope === "500" ? "500" : "200");
  const research = all && { ...all, candidates: all.candidates.filter((c) => inScope(c.symbol, scope)) };
  if (!research || !research.candidates.length || !(cash > 0)) return null;
  if (guardrails.paused) return null;
  const baseProfile = starterProfiles[preference] ?? starterProfiles.moderate;
  // The user's guardrails can only tighten the profile.
  const profile = { ...baseProfile, maxStock: Math.min(baseProfile.maxStock, guardrails.maxStock ?? Infinity) };
  const reserveRate = Math.max((portfolioRules[preference] ?? portfolioRules.moderate).reserve, guardrails.minReserve ?? 0);
  const reserve = cash * reserveRate;
  const investable = Math.min(cash - reserve, guardrails.maxNewMoney ?? Infinity);

  // Market stance: stage more slowly when the model or regime is cautious.
  const decision = getLatestDecision();
  const regime = getLatestRegime()?.regime_label ?? "";
  const cautiousMarket = /bear|stress|risk-off|high volatility/i.test(regime) || /DEFENSIVE|RETAIN/.test(decision?.decision ?? "");
  const stageCount = Math.min(3, profile.stages + (cautiousMarket && profile.stages < 3 ? 1 : 0));

  // Candidate filter by risk choice.
  const vols = research.candidates.map((c) => c.volatility);
  const volCap = percentile(vols, profile.volatilityPercentile);
  const ranked = research.candidates
    .filter((c) => c.volatility <= volCap && c.drawdown >= profile.maxDrawdown && !c.corporateActionSuspected)
    .sort((a, b) => b.targetWeight - a.targetWeight);

  // How many stocks the amount can sensibly hold (each position at least ~₹1,500).
  const affordableCount = Math.max(1, Math.floor(investable / 1500));
  const goal = Math.min(profile.basket, affordableCount);

  const chosen: ResearchStock[] = [];
  const perSector = new Map<string, number>();
  const skippedExpensive: string[] = [];
  // Smaller companies: at most this many of the basket, by the user's limit.
  const smallSlots = guardrails.maxSmall === null ? Infinity : Math.floor(guardrails.maxSmall * goal + 1e-9);
  // Sector limit: weights are close to equal, so cap stocks per sector by share of the basket.
  const sectorSlots = Math.min(profile.perSector, guardrails.maxSector === null ? Infinity : Math.max(1, Math.floor(guardrails.maxSector * goal + 1e-9)));
  let smallCount = 0;
  for (const c of ranked) {
    if (chosen.length >= goal) break;
    if ((perSector.get(c.sector) ?? 0) >= sectorSlots) continue;
    const small = sizeBand(c.symbol) === "Small";
    if (small && smallCount >= smallSlots) continue;
    // A single share must fit inside this stock's maximum slice.
    if (c.close > investable * Math.max(profile.maxStock, 1 / goal) * 1.25) { skippedExpensive.push(c.symbol); continue; }
    chosen.push(c);
    if (small) smallCount += 1;
    perSector.set(c.sector, (perSector.get(c.sector) ?? 0) + 1);
  }
  if (!chosen.length) return null;

  // Weights follow the model's target weights, capped per stock, then renormalised.
  const cap = Math.max(profile.maxStock, 1 / chosen.length);
  let weights = chosen.map((c) => c.targetWeight);
  for (let i = 0; i < 5; i++) {
    const total = weights.reduce((s, w) => s + w, 0);
    weights = weights.map((w) => Math.min(cap, w / total));
  }
  const total = weights.reduce((s, w) => s + w, 0);
  weights = weights.map((w) => w / total);

  let rows: StarterRow[] = chosen.map((stock, i) => {
    const budget = investable * weights[i] / (1 + RESEARCH_FEE);
    const shares = Math.floor(budget / stock.close);
    return { stock, weight: weights[i], price: stock.close, shares, amount: shares * stock.close, stages: [], why: "" };
  }).filter((r) => r.shares > 0 && r.amount >= RESEARCH_MINIMUM_ORDER);

  // Spend what whole-share rounding left over, one share at a time, on the cheapest-to-top-up rows.
  let spent = rows.reduce((s, r) => s + r.amount * (1 + RESEARCH_FEE), 0);
  for (let guard = 0; guard < 200; guard++) {
    const next = rows
      .filter((r) => spent + r.price * (1 + RESEARCH_FEE) <= investable && (r.amount + r.price) / investable <= cap + 0.02)
      .sort((a, b) => (a.amount / investable - a.weight) - (b.amount / investable - b.weight))[0];
    if (!next) break;
    next.shares += 1; next.amount += next.price; spent += next.price * (1 + RESEARCH_FEE);
  }

  // Split shares across stages; a stage buy below the order minimum is folded into the first stage.
  rows = rows.map((r) => {
    const base = Math.floor(r.shares / stageCount);
    let stages = Array.from({ length: stageCount }, (_, i) => base + (i < r.shares % stageCount ? 1 : 0));
    if (stageCount > 1 && stages.slice(1).some((s) => s > 0 && s * r.price < RESEARCH_MINIMUM_ORDER)) stages = [r.shares, ...Array(stageCount - 1).fill(0)];
    const vol = research.candidates.filter((c) => c.volatility < r.stock.volatility).length / research.candidates.length;
    const why = `${r.stock.factors.join(" + ") || "Model"} pick, ${(r.stock.targetWeight * 100).toFixed(1)}% model weight. Steadier than ${Math.round((1 - vol) * 100)}% of this month's picks.`;
    return { ...r, stages, why };
  });

  const lastDate = new Date(research.last + "T00:00:00");
  const stages: StarterStage[] = Array.from({ length: stageCount }, (_, i) => {
    const date = new Date(lastDate.getFullYear(), lastDate.getMonth() + i, 1);
    const shares = rows.reduce((s, r) => s + r.stages[i], 0);
    const amount = rows.reduce((s, r) => s + r.stages[i] * r.price, 0);
    return {
      index: i + 1, shares, amount,
      label: i === 0 ? "Buy now" : `Buy ${i + 1}`,
      when: i === 0 ? "Next trading session" : `Early ${monthName(date)}, after the ${monthName(new Date(date.getFullYear(), date.getMonth() - 1, 1))} model update`,
    };
  });

  const invested = rows.reduce((s, r) => s + r.amount, 0);
  const fees = rows.reduce((s, r) => s + r.amount * RESEARCH_FEE, 0);
  const marketNote = cautiousMarket
    ? `The market regime is ${regime || "cautious"} and the model's stance is ${decision?.decision ?? "cautious"}, so the buys are spread out to avoid putting everything in at one price.`
    : `The market regime is ${regime || "steady"}, so the plan follows your ${profile.label.toLowerCase()} profile without extra staging.`;

  return {
    profile, rows: rows.sort((a, b) => b.amount - a.amount), stages, invested, fees, reserve,
    leftover: Math.max(0, investable - invested - fees), modelMonth: research.modelMonth, priceDate: research.last,
    marketNote, stagedForMarket: cautiousMarket && stageCount > profile.stages, skippedExpensive,
  };
}
