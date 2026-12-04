import { useMemo, useState } from "react";
import { CalendarClock, Check, ClipboardCopy, Download, ShieldCheck, Sparkles } from "lucide-react";
import { Card, Metric, Table } from "@/components/UI";
import { getStocks, getUniverseExtension } from "@/lib/data";
import { useNifty500Model } from "@/lib/nifty500";
import { RESEARCH_FEE } from "@/lib/holdingsResearch";
import type { RiskPreference } from "@/lib/portfolioInputs";
import { buildStarterPlan, starterProfiles } from "@/lib/starterPlan";
import { GuardrailNotice, SizeTag } from "@/components/Pro";
import { useGuardrails } from "@/lib/guardrails";
import { SIZE_SCOPES, useSizeScope } from "@/lib/sizeBands";

const inr = (n: number, digits = 0) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
const day = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function StarterPlan({ cash, preference: saved = "moderate", onRecordBought }:
  { cash: number; preference?: RiskPreference; onRecordBought?: (rows: { symbol: string; quantity: number; avgPrice: number }[]) => void }) {
  const [preference, setPreference] = useState<RiskPreference>(saved);
  const [scope] = useSizeScope();
  const n500 = useNifty500Model(scope === "500");
  const waiting = scope === "500" && !n500;
  const guardrails = useGuardrails();
  const plan = useMemo(() => waiting ? null : buildStarterPlan(cash, preference, scope, guardrails), [cash, preference, scope, waiting, guardrails]);
  const scopeLabel = SIZE_SCOPES.find((o) => o.value === scope)!.label.toLowerCase();
  // Not memoised: the Nifty 500 names arrive with the extension after first render.
  const names = new Map([
    ...(getUniverseExtension()?.stocks ?? []).map((s) => [s.symbol, s.name] as [string, string]),
    ...getStocks().filter((s) => s.name && s.name !== s.symbol).map((s) => [s.symbol, s.name] as [string, string]),
  ]);
  const [copied, setCopied] = useState(false);

  if (waiting && cash > 0) return <Card title="Your starter plan"><p className="text-sm text-slate-600">Loading the Nifty 500 model…</p></Card>;
  if (!(cash > 0)) return <Card title="Your starter plan"><p className="text-sm text-slate-600">Enter the amount you want to invest to see which stocks to buy, how many shares and when.</p></Card>;
  if (guardrails.paused) return (
    <Card title="Your starter plan">
      <p className="text-sm text-slate-600">New buys are paused in your guardrails, so no starter plan is built.</p>
      <a href="/guardrails" className="mt-3 inline-block text-sm font-semibold text-brand-700 hover:underline">Open Guardrails to resume</a>
    </Card>
  );
  if (!plan || !plan.rows.length) return (
    <Card title="Your starter plan">
      <p className="text-sm text-slate-600">{cash < 5000
        ? `${inr(cash)} is too small to spread across several stocks with whole shares. Most model picks need at least ₹1,000–₹2,000 each; try ₹5,000 or more.`
        : "The latest model picks or prices are not available in this snapshot, so a starter plan cannot be built right now."}</p>
    </Card>
  );

  const stage1 = plan.stages[0];
  const multi = plan.stages.length > 1;
  const text = [
    `Starter plan (${plan.profile.label}) · ${inr(cash)} · prices as of ${day(plan.priceDate)}`,
    ...plan.stages.map((s) => `${s.label} – ${s.when}: ${plan.rows.filter((r) => r.stages[s.index - 1] > 0).map((r) => `${r.stock.symbol} ${r.stages[s.index - 1]}`).join(", ")}`),
  ].join("\n");
  const csv = ["Symbol,Name,Sector,Price,Total shares," + plan.stages.map((s) => s.label).join(",") + ",Amount",
    ...plan.rows.map((r) => [r.stock.symbol, `"${names.get(r.stock.symbol) ?? ""}"`, `"${r.stock.sector}"`, r.price.toFixed(2), r.shares, ...r.stages, r.amount.toFixed(2)].join(","))].join("\n");

  return (
    <section className="surface-card overflow-hidden">
      <div className="border-b border-slate-100 bg-gradient-to-r from-brand-50 to-white px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-md bg-brand-600 text-white"><Sparkles size={17} /></span>
            <div>
              <h3 className="text-base font-semibold text-slate-900">Your starter plan</h3>
              <p className="text-xs text-slate-500">{plan.rows.length} stocks from the {plan.modelMonth} model picks ({scopeLabel}) · {plan.profile.label}: {plan.profile.description} · prices as of {day(plan.priceDate)}</p>
            </div>
          </div>
          <div role="radiogroup" aria-label="Risk profile" className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
            {(Object.keys(starterProfiles) as RiskPreference[]).map((key) => (
              <button key={key} type="button" role="radio" aria-checked={preference === key} onClick={() => setPreference(key)}
                className={`rounded px-3 py-1 text-xs font-semibold transition-colors ${preference === key ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>
                {starterProfiles[key].label}{key === saved ? " (yours)" : ""}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-5 p-5">
        <GuardrailNotice guardrails={guardrails} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Metric label={multi ? "Buy now" : "Invest now"} value={inr(stage1.amount)} detail={`${stage1.shares} shares across ${plan.rows.filter((r) => r.stages[0] > 0).length} stocks`} />
          <Metric label="Total planned" value={inr(plan.invested)} detail={multi ? `over ${plan.stages.length} buys` : "in one go"} />
          <Metric label="Kept as cash" value={inr(plan.reserve + plan.leftover)} detail={`${inr(plan.reserve)} safety reserve + rounding`} />
          <Metric label="Estimated fees" value={inr(plan.fees, 2)} detail={`${(RESEARCH_FEE * 100).toFixed(2)}% per order, before tax`} />
        </div>

        {/* Timeline */}
        <div>
          <p className="section-eyebrow mb-2 flex items-center gap-1.5"><CalendarClock size={13} /> When to buy</p>
          <ol className={`grid gap-3 ${plan.stages.length === 3 ? "md:grid-cols-3" : plan.stages.length === 2 ? "md:grid-cols-2" : ""}`}>
            {plan.stages.map((s) => (
              <li key={s.index} className={`rounded-md border p-3.5 ${s.index === 1 ? "border-brand-200 bg-brand-50/60" : "border-slate-200 bg-white"}`}>
                <div className="flex items-center gap-2">
                  <span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-bold ${s.index === 1 ? "bg-brand-600 text-white" : "bg-slate-200 text-slate-700"}`}>{s.index}</span>
                  <span className="text-sm font-semibold text-slate-900">{s.label}</span>
                  <span className="ml-auto text-sm font-semibold tabular-nums text-slate-900">{inr(s.amount)}</span>
                </div>
                <p className="mt-1.5 text-xs text-slate-600">{s.when}</p>
              </li>
            ))}
          </ol>
          <p className="mt-2 text-xs leading-5 text-slate-500">{plan.marketNote}{multi && " Before each later buy, open My Plan again: if the model update drops a stock, skip it and keep that money as cash."}</p>
        </div>

        {/* Basket */}
        <Table maxHeight="none"
          columns={[
            { key: "stock", label: "Stock" },
            { key: "price", label: "Price", align: "right" },
            { key: "shares", label: "Shares", align: "right" },
            ...plan.stages.map((s) => ({ key: `s${s.index}`, label: s.index === 1 ? (multi ? "Buy now" : "Buy") : `Buy ${s.index}`, align: "right" as const })),
            { key: "amount", label: "Amount", align: "right" },
            { key: "why", label: "Why this stock" },
          ]}
          data={plan.rows.map((r) => ({
            stock: <div><span className="flex items-center gap-1.5 font-semibold text-slate-900">{r.stock.symbol}<SizeTag symbol={r.stock.symbol} /></span><p className="max-w-[14rem] truncate text-xs text-slate-500">{names.get(r.stock.symbol) ?? ""}{names.get(r.stock.symbol) ? " · " : ""}{r.stock.sector}</p></div>,
            price: inr(r.price, 2),
            shares: <span className="font-semibold">{r.shares}</span>,
            ...Object.fromEntries(plan.stages.map((s) => [`s${s.index}`, r.stages[s.index - 1] ? <span className={s.index === 1 ? "font-semibold text-brand-700" : ""}>{r.stages[s.index - 1]}</span> : <span className="text-slate-300">—</span>])),
            amount: inr(r.amount),
            why: <span className="text-xs leading-5 text-slate-600">{r.why}</span>,
          }))} />

        <div className="grid gap-3 md:grid-cols-3">
          {[
            ["How to place it", `Use a limit order at or near the price shown (within about 1.5%). Prices are the ${day(plan.priceDate)} close.`],
            ["If a price has jumped", "If a stock is more than 3% above the price shown, wait for the next buy date instead of chasing it."],
            ["After you buy", "Record what was actually filled so Portfolio can track it against the model each month."],
          ].map(([title, body]) => (
            <div key={title} className="rounded-md border border-slate-200 bg-slate-50/60 p-3">
              <p className="text-xs font-semibold text-slate-700">{title}</p>
              <p className="mt-1 text-xs leading-5 text-slate-600">{body}</p>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {onRecordBought && <button type="button" className="btn-primary" onClick={() => onRecordBought(plan.rows.filter((r) => r.stages[0] > 0).map((r) => ({ symbol: r.stock.symbol, quantity: r.stages[0], avgPrice: Number(r.price.toFixed(2)) })))}>
            <Check size={15} /> I bought the first step
          </button>}
          <button type="button" className="btn-ghost" onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }); }}>
            <ClipboardCopy size={15} /> {copied ? "Copied" : "Copy plan"}
          </button>
          <button type="button" className="btn-ghost" onClick={() => {
            const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
            const a = document.createElement("a"); a.href = url; a.download = `starter-plan-${plan.priceDate}.csv`; a.click(); URL.revokeObjectURL(url);
          }}><Download size={15} /> Download CSV</button>
        </div>

        <p className="flex items-start gap-2 text-xs leading-5 text-slate-500">
          <ShieldCheck size={14} className="mt-0.5 shrink-0" />
          This is an illustrative plan built from the {plan.modelMonth} research model and dated closing prices. It does not place orders, and past model behaviour does not guarantee future returns. Check prices with your broker before buying.
        </p>
      </div>
    </section>
  );
}
