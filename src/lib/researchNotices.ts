/**
 * Descriptive notices for the user's saved holdings, computed in the browser
 * from the same dated closes and model targets as the historical research
 * sections. They do not need the server-side monitoring service, so they stay
 * available when live monitoring is offline. Acknowledgements are kept in
 * this browser per user.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatPercent } from "@/lib/data";
import { buildHoldingsResearch, type HoldingsResearch } from "@/lib/holdingsResearch";
import { portfolioRules } from "@/lib/portfolioEngine";
import type { RiskPreference } from "@/lib/portfolioInputs";
import { useUserData } from "@/lib/userData";
import { readUserExperience } from "@/lib/userExperience";

export const researchCategories = ["Concentration", "Historical risk", "Allocation"] as const;
export type ResearchCategory = typeof researchCategories[number];

export interface ResearchNotice {
  id: string;
  category: ResearchCategory;
  severity: "review" | "warning";
  subject: string;
  title: string;
  detail: string;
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
      setCash(savedCash);
      setError("");
      setCheckedAt(new Date().toISOString());
    }).catch(() => { if (active) setError("Your saved holdings could not be loaded for research notices."); });
    return () => { active = false; };
  }, [enabled, userId, userData, attempt, reloadKey]);

  const preference = (userId ? readUserExperience(userId)?.riskPreference : undefined) ?? "moderate";
  const items = useMemo(() => research ? researchConditions(research, cash, preference) : [], [research, cash, preference]);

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
