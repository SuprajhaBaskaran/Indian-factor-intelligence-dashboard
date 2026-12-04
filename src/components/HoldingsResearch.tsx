import { useMemo, useState } from "react";
import { History } from "lucide-react";
import { Card, Metric, Table } from "@/components/UI";
import { formatPercent } from "@/lib/data";
import { GuardrailNotice, SizeTag } from "@/components/Pro";
import { useGuardrails } from "@/lib/guardrails";
import { inScope, SIZE_SCOPES, useSizeScope } from "@/lib/sizeBands";
import {
  buildHoldingsResearch, buildResearchPlan, RESEARCH_FEE, RESEARCH_MINIMUM_ORDER,
  type HoldingsResearch, type ModelUniverse, type ResearchHolding,
} from "@/lib/holdingsResearch";
import { useNifty500Model } from "@/lib/nifty500";
import type { RiskPreference } from "@/lib/portfolioInputs";

const inr = (n: number, digits = 2) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
const inr0 = (n: number) => inr(n, 0);
const day = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const signed = (n: number, text: string) => <span className={n > 0 ? "text-gain" : n < 0 ? "text-loss" : "text-slate-600"}>{n > 0 ? "+" : ""}{text}</span>;
const pct = (n: number) => signed(n, formatPercent(n, 2));

export function ResearchDivider({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="pt-4">
      <div className="flex items-center gap-3">
        <span className="grid h-8 w-8 place-items-center rounded-md bg-amber-50 text-amber-700 ring-1 ring-amber-200"><History size={16} /></span>
        <div>
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <p className="text-xs text-slate-500">{detail}</p>
        </div>
      </div>
    </div>
  );
}

function useResearch(holdings: ResearchHolding[], universe: ModelUniverse = "200", ready = true) {
  const key = holdings.map((h) => `${h.symbol}:${h.quantity}:${h.avgPrice ?? ""}`).join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => ready ? buildHoldingsResearch(holdings, universe) : null, [key, universe, ready]);
}

function Unavailable({ title }: { title: string }) {
  return <Card title={title}><p className="text-sm text-slate-500">Historical research needs saved holdings and dated daily closes in the selected snapshot.</p></Card>;
}

/* ─────────────────────────────── My Plan ─────────────────────────────── */

export function HistoricalModelPlan({ holdings, cash: savedCash, preference = "moderate" }:
  { holdings: ResearchHolding[]; cash: number; preference?: RiskPreference }) {
  const [scope] = useSizeScope();
  const guardrails = useGuardrails();
  const n500 = useNifty500Model(scope === "500");
  const research = useResearch(holdings, scope === "500" ? "500" : "200", scope !== "500" || !!n500);
  const scopeInfo = SIZE_SCOPES.find((o) => o.value === scope)!;
  const [cashText, setCashText] = useState<string | null>(null);
  const cash = cashText === null ? savedCash : Math.max(0, Math.min(100_000_000, Number(cashText) || 0));
  if (scope === "500" && !n500) return <Card title="Historical model-based plan"><p className="text-sm text-slate-500">Loading the Nifty 500 model…</p></Card>;
  if (!research || (!research.stocks.length && !research.candidates.length)) return <Unavailable title="Historical model-based plan" />;
  const plan = buildResearchPlan(research, cash, preference, scope, guardrails);
  const trades = plan.rows.filter((r) => r.buy || r.sell).length;

  return (
    <Card title="Historical model-based plan"
      subtitle={`Illustrative allocation · ${research.modelMonth} model targets · ${scopeInfo.label} (${scopeInfo.short}) · ${day(research.last)} observed closes · ${preference} limits`}>
      <GuardrailNotice guardrails={guardrails} className="mb-4" />
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-sm font-medium text-slate-700">
          Scenario cash
          <div className="mt-1 flex items-center rounded-md border border-slate-300 bg-white focus-within:ring-2 focus-within:ring-brand-500">
            <span className="pl-3 text-slate-400">₹</span>
            <input aria-label="Scenario cash" className="w-40 border-0 bg-transparent py-2 pl-1 pr-3 tabular-nums focus:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0"
              type="number" min={0} value={cashText ?? String(savedCash)} onChange={(e) => setCashText(e.target.value)} />
          </div>
        </label>
        {cashText !== null && <button type="button" className="btn-ghost" onClick={() => setCashText(null)}>Reset to recorded cash</button>}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Hypothetical trades" value={String(trades)} detail={`${plan.rows.length} positions shown`} />
        <Metric label="Estimated cost" value={inr(plan.totalCost)} detail={`${(RESEARCH_FEE * 100).toFixed(2)}% per side`} />
        <Metric label="Settled cash left" value={inr0(plan.settled)} detail={`Reserve ${inr0(plan.reserve)}`} />
        <Metric label="Cash after settlement" value={inr0(plan.remaining)} detail={`Sale proceeds ${inr0(plan.proceeds)}`} />
      </div>

      <div className="mt-4">
        <Table maxHeight="520px"
          columns={[
            { key: "symbol", label: "Stock" },
            { key: "target", label: "Model target", align: "right" },
            { key: "action", label: "Hypothetical action", align: "center" },
            { key: "shares", label: "Resulting shares", align: "right" },
            { key: "weight", label: "Resulting weight", align: "right" },
            { key: "cost", label: "Est. cost", align: "right" },
            { key: "reason", label: "Reason" },
          ]}
          data={plan.rows.map((r) => {
            const action = r.buy ? (r.stock.held ? `Add ${r.buy}` : `Buy ${r.buy}`) : r.sell ? (r.quantity ? `Reduce ${r.sell}` : `Sell ${r.sell}`) : r.heldBack && !r.stock.held ? "Held back" : "Hold";
            const tone = r.buy ? "pill-gain" : r.sell ? "pill-loss" : r.heldBack ? "pill-warn" : "pill-neutral";
            const outside = !inScope(r.stock.symbol, scope);
            const reason = r.heldBack && !r.buy && !r.sell
              ? `Model wants more, but held back: ${r.heldBack}`
              : r.heldBack ? `${r.stock.factors.join(", ") || "Model"} pick. ${r.heldBack}`
              : outside
              ? `Outside your chosen size (${scopeInfo.label}). ${r.sell ? "The scenario reduces it." : "A sale would be under the order minimum or is held back."}`
              : r.stock.targetWeight > 0 && r.desired === 0
              ? `${r.stock.factors.join(", ") || "Model"} sleeve assigns only ${formatPercent(r.stock.targetWeight, 2)}, less than one whole share at this price.`
              : r.stock.targetWeight > 0
              ? `${r.stock.factors.join(", ") || "Model"} sleeve assigns ${formatPercent(r.stock.targetWeight, 2)}${r.stock.targetWeight > plan.limits.holding ? `, capped at ${formatPercent(plan.limits.holding, 1)}` : ""}. Whole shares, settled cash only.`
              : r.sell ? "No model weight this month. The scenario reduces the position."
              : `No model weight this month. A sale would be under the ${inr0(RESEARCH_MINIMUM_ORDER)} order minimum or is held back.`;
            return {
              symbol: <div><span className="flex items-center gap-1.5 font-semibold text-slate-900">{r.stock.symbol}<SizeTag symbol={r.stock.symbol} /></span><p className="text-xs text-slate-400">{r.stock.sector}</p></div>,
              target: formatPercent(r.stock.targetWeight, 2),
              action: <span className={`pill whitespace-nowrap ${tone}`}>{action}</span>,
              shares: r.quantity,
              weight: formatPercent((r.quantity * r.stock.close) / plan.postNav, 2),
              cost: r.cost ? inr(r.cost) : "—",
              reason: <span className="block min-w-[300px] max-w-[420px] text-xs leading-5 text-slate-600">{reason}</span>,
            };
          })} />
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {[...plan.sectors].sort((a, b) => b[1] - a[1]).map(([sector, weight]) => (
          <span key={sector} className={`pill ${weight > plan.limits.sector ? "pill-warn" : "pill-neutral"}`}>{sector} {formatPercent(weight, 1)}</span>
        ))}
      </div>
      {plan.breaches.length > 0 && (
        <div role="status" className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
          <p className="font-semibold">Limits not fully met after minimum orders, fees and the cash reserve</p>
          <ul className="mt-1 list-disc pl-4">{plan.breaches.slice(0, 6).map((b) => <li key={b}>{b}</li>)}</ul>
        </div>
      )}
      {research.unpriced.length > 0 && <p className="mt-3 text-xs text-slate-500">Left out because no dated close was found: {research.unpriced.join(", ")}.</p>}
      <p className="mt-3 text-xs leading-5 text-slate-500">
        Uses your saved holdings and the {research.modelMonth} research targets. {plan.limits.reserve * 100}% cash reserve, {inr0(RESEARCH_MINIMUM_ORDER)} order minimum,
        estimated fees of {(RESEARCH_FEE * 100).toFixed(2)}% per side, and sale proceeds stay unsettled while buys are sized.
        This scenario cannot place orders, change holdings or establish strategy performance.
      </p>
    </Card>
  );
}

/* ────────────────────────────── Portfolio ────────────────────────────── */

export function HistoricalPortfolioResearch({ holdings, cash, preference = "moderate", onStock }:
  { holdings: ResearchHolding[]; cash: number; preference?: RiskPreference; onStock?: (symbol: string) => void }) {
  const research = useResearch(holdings);
  if (!research || !research.stocks.length) return <Unavailable title="Historical portfolio research" />;
  return <>
    <Valuation research={research} cash={cash} preference={preference} onStock={onStock} />
    <Analytics research={research} />
  </>;
}

function Valuation({ research, cash, preference, onStock }:
  { research: HoldingsResearch; cash: number; preference: RiskPreference; onStock?: (symbol: string) => void }) {
  const limits = buildResearchPlan(research, cash, preference).limits;
  const securities = research.stocks.reduce((s, x) => s + x.value, 0);
  const costed = research.stocks.filter((x) => x.acquisition !== null);
  const invested = costed.reduce((s, x) => s + x.acquisition!, 0);
  const costedValue = costed.reduce((s, x) => s + x.value, 0);
  const pnl = costedValue - invested;
  const nav = securities + cash;
  const total = research.stocks.length + research.unpriced.length;
  const sectors = new Map<string, number>();
  for (const s of research.stocks) sectors.set(s.sector, (sectors.get(s.sector) ?? 0) + s.value / nav);
  const sectorRows = [...sectors].sort((a, b) => b[1] - a[1]);

  return <>
    <Card title="Historical portfolio valuation" subtitle={`${day(research.last)} closes · ${research.stocks.length}/${total} holdings priced`}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Metric label="Acquisition cost" value={costed.length ? inr(invested) : "Unavailable"} detail={`${costed.length}/${research.stocks.length} with average price`} />
        <Metric label="Holdings market value" value={inr(securities)} />
        <Metric label="Recorded cash" value={inr(cash)} />
        <Metric label="Total including cash" value={inr(nav)} />
        <Metric label="Unrealized P&L" value={costed.length ? signed(pnl, inr(Math.abs(pnl)).replace("₹", pnl < 0 ? "−₹" : "₹")) : "Unavailable"} />
        <Metric label="Unrealized return" value={costed.length && invested ? pct(pnl / invested) : "Unavailable"} />
      </div>
      <div className="mt-4">
        <Table maxHeight="480px"
          columns={[
            { key: "stock", label: "Stock" }, { key: "shares", label: "Shares", align: "right" },
            { key: "cost", label: "Acquisition cost", align: "right" }, { key: "close", label: "Observed close", align: "right" },
            { key: "value", label: "Market value", align: "right" }, { key: "pnl", label: "Unrealized P&L", align: "right" },
            { key: "weight", label: "Weight", align: "right" },
          ]}
          data={research.stocks.map((x) => {
            const p = x.acquisition === null ? null : x.value - x.acquisition;
            return {
              stock: onStock
                ? <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => onStock(x.symbol)}>{x.symbol}</button>
                : <span className="font-semibold">{x.symbol}</span>,
              shares: x.quantity,
              cost: x.acquisition === null ? "—" : inr(x.acquisition),
              close: inr(x.close),
              value: inr(x.value),
              pnl: p === null ? "—" : signed(p, inr(Math.abs(p)).replace("₹", p < 0 ? "−₹" : "₹")),
              weight: <span className={x.value / nav > limits.holding ? "font-semibold text-amber-700" : ""}>{formatPercent(x.value / nav, 2)}</span>,
            };
          })} />
      </div>
    </Card>

    <Card title="Sector exposure vs risk limits" subtitle={`Weights include recorded cash · ${preference} limit ${formatPercent(limits.sector, 0)} per sector`}>
      <div className="space-y-3">
        {sectorRows.map(([sector, weight]) => {
          const over = weight > limits.sector;
          return (
            <div key={sector}>
              <div className="flex items-baseline justify-between text-sm">
                <span className="text-slate-700">{sector}</span>
                <span className={`tabular-nums font-semibold ${over ? "text-amber-700" : "text-slate-900"}`}>{formatPercent(weight, 2)}{over && <span className="ml-2 text-xs font-medium">above limit</span>}</span>
              </div>
              <div className="relative mt-1 h-1.5 rounded-full bg-slate-100">
                <div className={`h-1.5 rounded-full ${over ? "bg-amber-500" : "bg-brand-500"}`} style={{ width: `${Math.min(100, weight * 100)}%` }} />
                <div className="absolute -top-1 h-3.5 w-px bg-slate-400" style={{ left: `${limits.sector * 100}%` }} title="Sector limit" />
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  </>;
}

function Analytics({ research }: { research: HoldingsResearch }) {
  const bench = research.universeMove;
  const anyAction = research.stocks.some((x) => x.corporateActionSuspected);
  return (
    <Card title={`${research.stocks.length}-stock exploratory analysis`}
      subtitle={`${day(research.first)} to ${day(research.last)} · ${research.sessions} sessions · raw, unadjusted closes`}>
      <Table maxHeight="520px"
        columns={[
          { key: "symbol", label: "Stock" }, { key: "close", label: "Dated close · range", align: "right" },
          { key: "average", label: "Mean close", align: "right" }, { key: "change", label: bench === null ? "Raw move" : "Raw move · vs universe", align: "right" },
          { key: "volatility", label: "Volatility / session", align: "right" }, { key: "drawdown", label: "Max drawdown", align: "right" },
          { key: "factor", label: `${research.modelMonth} model factor` },
        ]}
        data={research.stocks.map((x) => ({
          symbol: <div><span className="font-semibold text-slate-900">{x.symbol}</span>{x.corporateActionSuspected && <span className="ml-1 text-amber-600" title="A single-session fall of 35% or more suggests a split or bonus">*</span>}<p className="text-xs text-slate-400">{x.sector}</p></div>,
          close: <div className="tabular-nums">{inr(x.close)}<p className="text-xs text-slate-400">{inr0(x.low)} – {inr0(x.high)}</p></div>,
          average: inr(x.average),
          change: <div className="tabular-nums">{pct(x.priceChange)}{bench !== null && <p className="text-xs">{signed(x.priceChange - bench, `${((x.priceChange - bench) * 100).toFixed(2)} pp`)}</p>}</div>,
          volatility: formatPercent(x.volatility, 2),
          drawdown: <span className={x.drawdown <= -0.05 ? "text-loss" : ""}>{formatPercent(x.drawdown, 2)}</span>,
          factor: x.factors.length ? <span className="pill pill-brand">{x.factors.join(", ")}</span> : <span className="text-xs text-slate-400">No {research.modelMonth} selection</span>,
        }))} />
      <p className="mt-3 text-xs leading-5 text-slate-500">
        {bench !== null && <>The comparison is the equal-weight average raw move of every tracked Nifty 200 stock over the same sessions ({formatPercent(bench, 2)}). </>}
        Volatility is the standard deviation of session-to-session changes. Raw closes are not adjusted for dividends, splits or bonuses, so moves and drawdowns include those effects.
        {anyAction && " * marks a single-session fall large enough to suggest a corporate action."}
      </p>
    </Card>
  );
}
