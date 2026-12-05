import { useEffect, useState } from "react";
import type { UserProfile } from "@/lib/auth";
import { getUserJourney, readUserExperience } from "@/lib/userExperience";
import { AlertTriangle, ArrowRight, Bell, CalendarClock, Compass, TrendingUp, TrendingDown, Minus, Sparkles } from "lucide-react";
import { Metric, ProgressBar } from "@/components/UI";
import { UpdateItem } from "@/components/ResearchNotifications";
import { buildHoldingsResearch } from "@/lib/holdingsResearch";
import type { ResearchNoticeState } from "@/lib/researchNotices";
import { buildStarterPlan } from "@/lib/starterPlan";
import { TermTooltip } from "@/components/TermTooltip";
import { formatPercent, getOverviewData, getMarketIndex, getMacroData, getLatestMacroReading, getLiveFactorMix } from "@/lib/data";
import { formatCurrency, getDecisionSnapshot, buildTradePlan, explainInvestorModel } from "@/lib/product";
import { useUserData } from "@/lib/userData";

function getMarketStanceLabel(regime: string | undefined): { label: string; color: string; icon: React.ReactNode } {
  if (!regime || regime === "Unscored") return { label: "UNKNOWN", color: "slate", icon: <Minus className="h-4 w-4" /> };
  if (regime === "Bull / Expansion") return { label: "FAVOURABLE", color: "green", icon: <TrendingUp className="h-4 w-4" /> };
  if (regime === "Bear / Stress") return { label: "UNFAVOURABLE", color: "red", icon: <TrendingDown className="h-4 w-4" /> };
  if (regime === "High Volatility / Risk-Off") return { label: "CAUTIOUS", color: "amber", icon: <AlertTriangle className="h-4 w-4" /> };
  if (regime === "Recovery") return { label: "IMPROVING", color: "blue", icon: <TrendingUp className="h-4 w-4" /> };
  return { label: "NEUTRAL", color: "slate", icon: <Minus className="h-4 w-4" /> };
}

export type HomeTarget = "my-plan" | "trust" | "notifications" | "stocks" | "market" | "portfolio";

export function CommandCenterPage({
  onNavigate,
  user,
  updates,
}: {
  onNavigate: (page: HomeTarget) => void;
  user: UserProfile;
  updates?: ResearchNoticeState;
}) {
  const userData = useUserData();
  const [holdings, setHoldings] = useState<{symbol:string;quantity:number;avgPrice?:number}[]>([]);
  const [cash, setCash] = useState(0);
  const [version,setVersion] = useState<number|null>(null);
  const [portfolioLoading, setPortfolioLoading] = useState(true);
  const [portfolioError, setPortfolioError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    userData.getPortfolioState().then(({holdings:h,cash:c,version}) => {
      if (!cancelled) { setHoldings(h); setCash(c); setVersion(version); setPortfolioLoading(false); }
    }).catch(() => { if (!cancelled) { setPortfolioError(true); setPortfolioLoading(false); } });
    return () => { cancelled = true; };
  }, [userData]);
  const overview = getOverviewData();
  const { decision, allocation, risk, latestMonth, latestEod } = getDecisionSnapshot();
  const experience = readUserExperience(user.id);
  const preview = buildTradePlan(holdings, cash, 1000, experience?.riskPreference, version);
  const result = preview.intelligence;
  const journey = getUserJourney(experience);
  const firstName = user.name?.trim().split(/\s+/)[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const homeSubtitle = journey === "new-investor"
    ? "Start with an amount that feels comfortable, then review the model’s latest monthly plan."
    : journey === "existing-investor-fresh-money"
    ? "Review your saved holdings alongside the additional amount you may want to invest."
    : "See how your saved holdings compare with the model’s latest monthly targets.";

  const regime = overview?.regime_label;
  const liveMix = getLiveFactorMix();
  const marketStance = getMarketStanceLabel(regime);

  const marketIndex = getMarketIndex();
  const latestMarket = marketIndex[marketIndex.length - 1];
  const macroData = getMacroData();
  const latestMacro = macroData[macroData.length - 1];

  const research = buildHoldingsResearch(holdings);
  const held = research?.stocks ?? [];
  const marketValue = held.reduce((sum, s) => sum + s.value, 0);
  const costBasis = held.every((s) => s.acquisition !== null) ? held.reduce((sum, s) => sum + (s.acquisition ?? 0), 0) : null;
  const gain = costBasis !== null && costBasis > 0 ? marketValue - costBasis : null;
  const inPicks = held.filter((s) => s.targetWeight > 0).length;
  const freshAmount = experience?.freshMoneyPending ? experience.freshMoneyAmount : 0;
  const starter = holdings.length === 0 && (freshAmount || cash) > 0 ? buildStarterPlan(freshAmount || cash, experience?.riskPreference ?? "moderate") : null;
  const stanceTone = marketStance.color === "green" ? "text-gain" : marketStance.color === "red" ? "text-loss" : marketStance.color === "amber" ? "text-amber-600" : "text-slate-900";
  const picksMonth = research?.modelMonth ?? latestMonth;
  const picksDate = new Date((picksMonth || "2026-01") + "-01T00:00:00");
  const picksLabel = picksDate.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const nextUpdate = (() => { const d = new Date(picksDate); d.setMonth(d.getMonth() + 2); return d.toLocaleDateString("en-IN", { month: "long", year: "numeric" }); })();
  const unreadUpdates = updates ? updates.items.filter((i) => !updates.acknowledged.includes(i.id)) : [];
  const shownUpdates = (unreadUpdates.length ? unreadUpdates : updates?.items ?? []).slice(0, 4);
  const stanceText = decision?.decision === "RETAIN" ? "Hold steady, add slowly"
    : decision?.decision === "DEFENSIVE" ? "Play it safe"
    : decision?.decision === "REBALANCE" ? "Rebalance the mix"
    : decision?.decision ?? "—";

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">{greeting}{firstName ? `, ${firstName}` : ""}</h2>
          <p className="mt-1 text-sm text-slate-500">{homeSubtitle}</p>
        </div>
      </div>

      {/* Market strip */}
      {overview ? <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="surface-card p-4">
          <p className="section-eyebrow flex items-center gap-1.5"><Compass size={12} /> Market</p>
          <p className={`mt-1.5 flex items-center gap-1.5 text-lg font-semibold ${stanceTone}`}>{marketStance.icon}{regime ?? "Unknown"}</p>
          <p className="mt-0.5 text-xs text-slate-500">Daily risk check: <span className={risk.status === "Normal" ? "font-medium text-gain" : "font-medium text-amber-600"}>{risk.status}</span></p>
        </div>
        <div className="surface-card p-4">
          <p className="section-eyebrow">Model stance</p>
          <p className="mt-1.5 text-lg font-semibold text-slate-900">{stanceText}</p>
          <p className="mt-0.5 text-xs text-slate-500"><TermTooltip term="factor">Signal: {decision?.decision ?? "—"}</TermTooltip></p>
        </div>
        <div className="surface-card p-4">
          <p className="section-eyebrow flex items-center gap-1.5"><CalendarClock size={12} /> Model picks</p>
          <p className="mt-1.5 text-lg font-semibold text-slate-900">{picksLabel}</p>
          <p className="mt-0.5 text-xs text-slate-500">Next update early {nextUpdate}</p>
        </div>
        <div className="surface-card p-4">
          <p className="section-eyebrow">Nifty 200 · VIX</p>
          <p className="mt-1.5 text-lg font-semibold tabular-nums text-slate-900">{latestMarket?.close?.toLocaleString("en-IN", { maximumFractionDigits: 0 }) ?? "—"}<span className="ml-2 text-sm font-medium text-slate-500">VIX {latestMacro?.india_vix?.toFixed(1) ?? "—"}</span></p>
          <p className="mt-0.5 text-xs text-slate-500">Closing data to {latestEod}</p>
        </div>
      </section> : <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">The market summary has not loaded yet. Refresh the page in a moment.</div>}

      <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        {/* Next step / portfolio */}
        <section className="surface-card overflow-hidden">
          {portfolioLoading ? <p className="p-5 text-sm text-slate-500">Loading your portfolio…</p>
          : portfolioError ? <p role="alert" className="p-5 text-sm text-loss">Your saved portfolio could not be loaded. Try again in a moment.</p>
          : holdings.length === 0 ? <>
            <div className="border-b border-slate-100 bg-gradient-to-r from-brand-50 to-white px-5 py-4">
              <p className="section-eyebrow flex items-center gap-1.5 text-brand-700"><Sparkles size={12} /> Your next step</p>
              <h3 className="mt-1 text-lg font-semibold text-slate-900">{starter ? `Your starter plan for ${formatCurrency(freshAmount || cash)} is ready` : "Build your starter plan"}</h3>
              <p className="mt-1 text-sm text-slate-600">{starter
                ? `${starter.rows.length} stocks from the ${starter.modelMonth} picks, bought in ${starter.stages.length === 1 ? "one go" : `${starter.stages.length} steps`}. ${starter.stages.length > 1 ? `Step 1 is ${formatCurrency(starter.stages[0].amount)} at the next trading session.` : ""}`
                : "Tell My Plan how much you want to invest. It lists the stocks, share counts, prices and when to buy each part."}</p>
            </div>
            {starter && <div className="divide-y divide-slate-100 px-5">
              {starter.rows.slice(0, 5).map((r) => (
                <div key={r.stock.symbol} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0"><p className="font-semibold text-slate-900">{r.stock.symbol}</p><p className="truncate text-xs text-slate-500">{r.stock.sector}</p></div>
                  <p className="text-right tabular-nums text-slate-700">{r.shares} × {formatCurrency(r.price)}<span className="block text-xs text-slate-400">{formatCurrency(r.amount)}</span></p>
                </div>
              ))}
              {starter.rows.length > 5 && <p className="py-2.5 text-xs text-slate-500">+ {starter.rows.length - 5} more in the full plan</p>}
            </div>}
            <div className="px-5 py-4"><button onClick={() => onNavigate("my-plan")} className="btn-primary">{starter ? "Open my starter plan" : "Start My Plan"} <ArrowRight size={15} /></button></div>
          </> : <>
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div><p className="section-eyebrow">Your portfolio</p><h3 className="mt-1 text-lg font-semibold text-slate-900">{held.length} holdings · {inPicks} in this month's picks</h3></div>
              <button onClick={() => onNavigate("portfolio")} className="btn-ghost">Open portfolio <ArrowRight size={15} /></button>
            </div>
            <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
              <Metric label="Market value" value={formatCurrency(marketValue)} detail={research ? `at ${research.last} closes` : undefined} />
              <Metric label="Gain / loss" value={gain === null ? "—" : <span className={gain >= 0 ? "text-gain" : "text-loss"}>{gain >= 0 ? "+" : "−"}{formatCurrency(Math.abs(gain))}</span>} detail={gain !== null && costBasis ? `${gain >= 0 ? "+" : ""}${((gain / costBasis) * 100).toFixed(1)}% on cost` : "Add buy prices to see this"} />
              <Metric label="Cash" value={formatCurrency(cash || 0)} detail="recorded in My Plan" />
              <Metric label="Not in picks" value={String(held.length - inPicks)} detail="review at next rebalance" />
            </div>
            <div className="px-5 pb-5"><button onClick={() => onNavigate("my-plan")} className="btn-primary">Review my plan <ArrowRight size={15} /></button></div>
          </>}
        </section>

        {/* Updates */}
        <section className="surface-card flex flex-col">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div className="flex items-center gap-2"><Bell size={15} className="text-slate-500" /><h3 className="text-sm font-semibold text-slate-900">Latest updates</h3>
              {unreadUpdates.length > 0 && <span className="rounded-full bg-rose-600 px-1.5 text-[10px] font-bold text-white">{unreadUpdates.length}</span>}</div>
            <button onClick={() => onNavigate("notifications")} className="text-xs font-semibold text-brand-700 hover:underline">See all</button>
          </div>
          <div className="flex-1 divide-y divide-slate-100 px-5">
            {shownUpdates.length ? shownUpdates.map((item) => <UpdateItem key={item.id} item={item} compact done={updates?.acknowledged.includes(item.id) ?? false} />)
              : <p className="py-4 text-sm text-slate-500">You're all caught up.</p>}
          </div>
        </section>
      </div>

      {/* Model view */}
      {overview && <section className="surface-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">What the model favours</h3>
            <TermTooltip term="factor"><span className="text-xs text-slate-400">Factor mix of the live picks for {liveMix?.month ?? latestMonth}</span></TermTooltip>
          </div>
          <button onClick={() => onNavigate("trust")} className="text-xs font-semibold text-brand-700 hover:underline">How has it performed?</button>
        </div>
        <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
          <div className="space-y-3">
            {[
              ["Momentum", liveMix?.momentum ?? 0],
              ["Low Volatility", liveMix?.lowVolatility ?? 0],
            ].map(([label, value]) => (
              <div key={label as string}>
                <div className="mb-1 flex justify-between text-xs text-slate-600">
                  <TermTooltip term={label as string}><span>{label}</span></TermTooltip>
                  <span className="tabular-nums">{formatPercent(value as number, 0)}</span>
                </div>
                <ProgressBar value={value as number} color="#2563eb" />
              </div>
            ))}
          </div>
          <div>
            <p className="text-sm leading-6 text-slate-600">{liveMix
              ? `Picks for ${liveMix.month} were made in a ${liveMix.regime ?? "unknown"} market, so the model weighed Momentum ${Math.round(liveMix.momentum * 100)}% and Low Volatility ${Math.round(liveMix.lowVolatility * 100)}%.${liveMix.next ? ` Early ${liveMix.next.month} reading: ${liveMix.next.regime}. If it holds at month end, next month goes ${Math.round(liveMix.next.momentum * 100)}% Momentum / ${Math.round((1 - liveMix.next.momentum) * 100)}% Low Volatility.` : ""} Risk overlay: ${risk.status.toLowerCase()}.`
              : explainInvestorModel(regime, allocation, decision?.decision, risk.status, result.proposalEligible).replace(/ ?Personal proposals are withheld[^.]*\./, "")}</p>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              {[["10Y G-Sec", getLatestMacroReading("ten_year_yield") ? `${getLatestMacroReading("ten_year_yield")!.value.toFixed(2)}%` : "—"], ["USD/INR", getLatestMacroReading("usd_inr")?.value.toFixed(2) ?? "—"]].map(([k, v]) => (
                <div key={k} className="rounded-md border border-slate-200 px-3 py-2"><p className="text-slate-500">{k}</p><p className="mt-0.5 font-semibold tabular-nums text-slate-900">{v}</p></div>
              ))}
            </div>
            <button onClick={() => onNavigate("my-plan")} className="btn-ghost mt-4">View My Plan</button>
          </div>
        </div>
      </section>}
    </div>
  );
}
