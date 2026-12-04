/**
 * Descriptive notices for the user's saved holdings, computed in the browser
 * from the same dated closes and model targets as the historical research
 * sections. They do not need the server-side monitoring service, so they stay
 * available when live monitoring is offline. Acknowledgements are kept in
 * this browser per user.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatPercent, getLatestDecision, getLatestRegime } from "@/lib/data";
import { buildHoldingsResearch, type HoldingsResearch } from "@/lib/holdingsResearch";
import { portfolioRules } from "@/lib/portfolioEngine";
import type { RiskPreference } from "@/lib/portfolioInputs";
import { useUserData } from "@/lib/userData";
import { readUserExperience } from "@/lib/userExperience";

export const researchCategories = ["Market", "Getting started", "Model picks", "Concentration", "Historical risk", "Allocation"] as const;
export type ResearchCategory = typeof researchCategories[number];

export interface ResearchNotice {
  id: string;
  category: ResearchCategory;
  severity: "info" | "review" | "warning";
  subject: string;
  title: string;
  detail: string;
  action?: { label: string; page: "trade-plan" | "stock-inspector" | "market-view" | "my-portfolio" };
}

const monthText = (month: string) => new Date(month + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const dayText = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const inr = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

/**
 * Updates everyone gets, holdings or not: the market stance, the latest model
 * picks, the latest prices and, for someone starting out, their starter plan.
 */
export function marketUpdates(research: HoldingsResearch, context: { freshMoney?: number; hasHoldings: boolean }): ResearchNotice[] {
  const notices: ResearchNotice[] = [];
  const decision = getLatestDecision();
  const regime = getLatestRegime()?.regime_label ?? "";
  const cautious = /bear|stress|risk-off|high volatility/i.test(regime) || /DEFENSIVE|RETAIN/.test(decision?.decision ?? "");
  if (regime || decision) notices.push({
    id: `market-${decision?.month ?? research.modelMonth}-${regime}-${decision?.decision ?? ""}`, category: "Market", severity: cautious ? "review" : "info", subject: "market",
    title: cautious ? `Market is cautious: ${regime || "risk elevated"}` : `Market is ${regime || "steady"}`,
    detail: cautious
      ? `The model's stance is ${(decision?.decision ?? "cautious").toLowerCase()}. New money is better invested in steps over the next few months rather than all at once.`
      : `The model's stance is ${(decision?.decision ?? "neutral").toLowerCase()}. Fresh money can be invested on the normal schedule for your risk level.`,
    action: { label: "See market", page: "market-view" },
  });
  const picks = research.candidates.length + research.stocks.filter((s) => s.targetWeight > 0).length;
  const sectors = new Set([...research.candidates, ...research.stocks.filter((s) => s.targetWeight > 0)].map((s) => s.sector)).size;
  const next = new Date(research.modelMonth + "-01T00:00:00"); next.setMonth(next.getMonth() + 2);
  notices.push({
    id: `picks-${research.modelMonth}`, category: "Model picks", severity: "info", subject: "model",
    title: `${monthText(research.modelMonth)} model picks are out`,
    detail: `${picks} stocks across ${sectors} sectors. The next update is expected early ${next.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}.`,
    action: { label: "See the picks", page: "stock-inspector" },
  });
  notices.push({
    id: `prices-${research.last}`, category: "Market", severity: "info", subject: "prices",
    title: `Prices updated to ${dayText(research.last)}`,
    detail: research.universeMove === null
      ? `${research.sessions} sessions of closing prices are loaded.`
      : `The average tracked stock moved ${research.universeMove >= 0 ? "+" : ""}${(research.universeMove * 100).toFixed(1)}% over the last ${research.sessions} sessions (${dayText(research.first)} to ${dayText(research.last)}).`,
  });
  if (!context.hasHoldings) notices.push({
    id: `starter-${research.modelMonth}-${context.freshMoney ?? 0}`, category: "Getting started", severity: "review", subject: "plan",
    title: context.freshMoney ? `Your starter plan for ${inr(context.freshMoney)} is ready` : "Build your starter plan",
    detail: context.freshMoney
      ? "See which stocks to buy, how many shares, at what price and when, based on this month's picks and your risk level."
      : "Tell My Plan how much you want to invest and it lists the stocks, share counts, prices and buy dates.",
    action: { label: "Open My Plan", page: "trade-plan" },
  });
  return notices;
}

const DRAWDOWN_THRESHOLD = -0.05;
const VOLATILITY_THRESHOLD = 0.025;
const DRIFT_THRESHOLD = 0.02;

export function researchConditions(research: HoldingsResearch, cash: number, preference: RiskPreference = "moderate"): ResearchNotice[] {
  const limits = portfolioRules[preference] ?? portfolioRules.moderate;
  const nav = research.stocks.reduce((s, x) => s + x.value, cash);
  if (!(nav > 0)) return [];
  const window = `${research.first} to ${research.last}`;
  const sectors = new Map<string, number>();
  for (const s of research.stocks) sectors.set(s.sector, (sectors.get(s.sector) ?? 0) + s.value / nav);
  const notices: ResearchNotice[] = [];

  for (const s of research.stocks) {
    const weight = s.value / nav;
    if (weight > limits.holding) notices.push({
      id: `${s.symbol}-weight`, category: "Concentration", severity: weight > limits.holding * 1.5 ? "warning" : "review", subject: s.symbol,
      title: `${s.symbol} holding concentration`,
      detail: `${formatPercent(weight, 2)} of portfolio · ${preference} limit ${formatPercent(limits.holding, 2)}`,
    });
  }
  for (const [sector, weight] of [...sectors].sort((a, b) => b[1] - a[1])) {
    if (weight > limits.sector) notices.push({
      id: `${sector}-sector-weight`, category: "Concentration", severity: "warning", subject: sector,
      title: `${sector} concentration`,
      detail: `${formatPercent(weight, 2)} of portfolio · ${preference} limit ${formatPercent(limits.sector, 2)}`,
    });
  }
  for (const s of research.stocks) {
    const weight = s.value / nav;
    if (s.targetWeight > 0 && Math.abs(weight - s.targetWeight) > DRIFT_THRESHOLD) notices.push({
      id: `${s.symbol}-allocation-${research.modelMonth}`, category: "Allocation", severity: "review", subject: s.symbol,
      title: `${s.symbol} differs from the ${research.modelMonth} model target`,
      detail: `${formatPercent(weight, 2)} observed weight versus ${formatPercent(s.targetWeight, 2)} research weight · threshold ${DRIFT_THRESHOLD * 100} percentage points`,
    });
    if (s.targetWeight === 0) notices.push({
      id: `${s.symbol}-not-picked-${research.modelMonth}`, category: "Model picks", severity: "review", subject: s.symbol,
      title: `${s.symbol} is not in the ${monthText(research.modelMonth)} picks`,
      detail: `You hold it at ${formatPercent(weight, 1)} of your portfolio. It is not a reason to sell on its own; review it at your next rebalance.`,
      action: { label: "Open stock", page: "stock-inspector" },
    });
    if (s.drawdown <= DRAWDOWN_THRESHOLD) notices.push({
      id: `${s.symbol}-drawdown`, category: "Historical risk", severity: s.drawdown <= 2 * DRAWDOWN_THRESHOLD ? "warning" : "review", subject: s.symbol,
      title: `${s.symbol} raw price drawdown`,
      detail: `${formatPercent(s.drawdown, 2)} over ${window} · threshold ${formatPercent(DRAWDOWN_THRESHOLD, 0)}`,
    });
    if (s.volatility >= VOLATILITY_THRESHOLD) notices.push({
      id: `${s.symbol}-volatility`, category: "Historical risk", severity: "review", subject: s.symbol,
      title: `${s.symbol} raw price volatility`,
      detail: `${formatPercent(s.volatility, 2)} per session over ${window} · threshold ${formatPercent(VOLATILITY_THRESHOLD, 1)}`,
    });
  }
  return notices;
}

const ackKey = (userId: string) => `ifi-research-notice-ack:${userId}`;

function readAcknowledged(userId: string | undefined): string[] {
  if (!userId || typeof window === "undefined") return [];
  try {
    const value = JSON.parse(window.localStorage.getItem(ackKey(userId)) ?? "[]");
    return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}

export function useResearchNotices(userId: string | undefined, enabled: boolean, reloadKey?: unknown) {
  const userData = useUserData();
  const [research, setResearch] = useState<HoldingsResearch | null>(null);
  const [cash, setCash] = useState(0);
  const [hasHoldings, setHasHoldings] = useState(false);
  const [error, setError] = useState("");
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState<string[]>(() => readAcknowledged(userId));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => { setAcknowledged(readAcknowledged(userId)); }, [userId]);

  useEffect(() => {
    if (!enabled || !userId) return;
    let active = true;
    userData.getPortfolioState().then(({ holdings, cash: savedCash }) => {
      if (!active) return;
      setResearch(buildHoldingsResearch(holdings));
      setHasHoldings(holdings.some((h) => h.quantity > 0));
      setCash(savedCash);
      setError("");
      setCheckedAt(new Date().toISOString());
    }).catch(() => { if (active) setError("Your saved holdings could not be loaded for research notices."); });
    return () => { active = false; };
  }, [enabled, userId, userData, attempt, reloadKey]);

  const experience = userId ? readUserExperience(userId) : null;
  const preference = experience?.riskPreference ?? "moderate";
  const freshMoney = experience?.freshMoneyPending ? experience.freshMoneyAmount : 0;
  const items = useMemo(() => research
    ? [...marketUpdates(research, { freshMoney, hasHoldings }), ...researchConditions(research, cash, preference)]
    : [], [research, cash, preference, freshMoney, hasHoldings]);

  const acknowledge = useCallback((id: string) => {
    setAcknowledged((current) => {
      const next = [...new Set([...current, id])];
      if (userId) try { window.localStorage.setItem(ackKey(userId), JSON.stringify(next)); } catch { /* storage full or blocked */ }
      return next;
    });
  }, [userId]);
  const refresh = useCallback(() => setAttempt((x) => x + 1), []);

  return {
    items, acknowledged, acknowledge, refresh, error, checkedAt,
    window: research ? { first: research.first, last: research.last, modelMonth: research.modelMonth } : null,
    unread: items.filter((item) => !acknowledged.includes(item.id)).length,
  };
}

export type ResearchNoticeState = ReturnType<typeof useResearchNotices>;
