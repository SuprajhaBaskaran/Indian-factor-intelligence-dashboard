import { useMemo } from "react";
import { LineChart } from "@/components/Charts";
import { Panel } from "@/components/Pro";
import { getPortfolioTargets, type Nifty500Model } from "@/lib/data";
import { pctText } from "@/lib/format";
import { getSizeBacktest } from "@/lib/sizeBacktest";
import { inScope, SIZE_SCOPES, useSizeScope, type SizeScope } from "@/lib/sizeBands";
import { useNifty500Model } from "@/lib/nifty500";

const COLORS: Record<SizeScope, string> = { "500": "#e11d48", "200": "#2563eb", "100": "#0ea5e9", "50": "#6366f1" };

/** "Which companies do you want picks from?" Shared by My Plan's modes. */
export function SizeScopePicker() {
  const [scope, setScope] = useSizeScope();
  const picks = useMemo(() => getPortfolioTargets().filter((t) => t.target_weight > 0), []);
  const history = useMemo(() => new Map(getSizeBacktest().map((t) => [t.scope, t])), []);
  const n500 = useNifty500Model();
  return (
    <section aria-label="Company size" className="surface-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-semibold text-slate-900">Which companies do you want picks from?</h3>
          <p className="mt-0.5 text-xs text-slate-500">Same model, on the companies you choose. Your plan below updates straight away.</p>
        </div>
        <a href="/research" className="text-xs font-semibold text-brand-700 hover:underline">Compare the sizes in Research</a>
      </div>
      <div role="radiogroup" aria-label="Company size" className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {SIZE_SCOPES.map((o) => {
          const wide = o.value === "500";
          const count = wide ? n500?.targets.length : picks.filter((p) => inScope(p.symbol, o.value)).length;
          const h = wide ? n500 && { cagr: n500.backtest.nifty500Model.cagr, drawdown: n500.backtest.nifty500Model.maxDrawdown } : history.get(o.value);
          const active = scope === o.value;
          return (
            <button key={o.value} type="button" role="radio" aria-checked={active} onClick={() => setScope(o.value)}
              className={`rounded-lg border p-3 text-left transition-colors ${active ? "border-brand-500 bg-brand-50/60 ring-1 ring-brand-500" : "border-slate-200 bg-white hover:border-slate-300"}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900">{o.label}</span>
                <span className="text-[11px] font-semibold text-slate-500">{o.short}</span>
              </div>
              <p className="mt-1 text-xs leading-5 text-slate-600">{o.description}</p>
              <p className="mt-2 text-xs text-slate-500">
                <span className="font-semibold text-slate-800">{count ?? "…"} picks</span> this month
                {h && <> · past {pctText(h.cagr, 1)} a year, worst fall {pctText(h.drawdown, 0)}{wide ? "†" : "*"}</>}
              </p>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] leading-4 text-slate-500">
        * Uses today's index lists for every past month, so it flatters results; compare the three with each other only. † Uses the real Nifty 500 of each month: stricter, not comparable with *. Details in Research.
      </p>
    </section>
  );
}

/** Research view: the three size choices side by side over the same months. */
export function SizeComparisonPanel() {
  const tracks = useMemo(() => getSizeBacktest(), []);
  if (!tracks.length) return null;
  const months = tracks[0].months;
  const label = (s: SizeScope) => SIZE_SCOPES.find((o) => o.value === s)!;
  const fmtMonth = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" });
  return (
    <Panel title="Company size: Biggest 50 vs Biggest 100 vs All 200"
      subtitle={`Indicative · same model picks limited to each size band · ${fmtMonth(months[0])} to ${fmtMonth(months.at(-1)!)} · after 0.10% trading costs`}>
      <LineChart data={tracks.map((t) => ({ label: label(t.scope).label, values: t.curve }))} colors={tracks.map((t) => COLORS[t.scope])}
        xLabels={["Start", ...months]} yFormat={(v) => "₹" + v.toFixed(0)} height={260} />
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead><tr className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-500">
            <th className="py-2 text-left font-semibold">Choice</th><th className="py-2 text-right font-semibold">Avg. stocks held</th>
            <th className="py-2 text-right font-semibold">Return a year</th><th className="py-2 text-right font-semibold">Volatility</th><th className="py-2 text-right font-semibold">Worst fall</th>
          </tr></thead>
          <tbody>{tracks.map((t) => (
            <tr key={t.scope} className="border-b border-slate-100 last:border-0">
              <td className="py-2.5"><span className="flex items-center gap-2 font-semibold text-slate-900"><span className="h-2.5 w-2.5 rounded-full" style={{ background: COLORS[t.scope] }} />{label(t.scope).label}<span className="text-xs font-normal text-slate-500">{label(t.scope).short}</span></span></td>
              <td className="py-2.5 text-right tabular-nums text-slate-700">{t.avgStocks.toFixed(0)}</td>
              <td className="py-2.5 text-right font-semibold tabular-nums text-slate-900">{pctText(t.cagr, 1)}</td>
              <td className="py-2.5 text-right tabular-nums text-slate-700">{pctText(t.vol, 1).replace("+", "")}</td>
              <td className="py-2.5 text-right tabular-nums text-loss">{pctText(t.drawdown, 1)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-500">Each line keeps only picks in that size band (max 10% a stock). Uses today's index lists for every past month, so figures run higher than Trust; compare the lines with each other only.</p>
    </Panel>
  );
}

function ValidationTable({ v, fmtMonth }: { v: NonNullable<Nifty500Model["validation"]>; fmtMonth: (m: string) => string }) {
  const lines = [["Momentum + Low Volatility (used now)", v.model], ["Previous rule", v.previous], ["All stocks equal", v.equalWeight]] as const;
  const cell = (p: { cagr: number; maxDrawdown: number }) => <>{pctText(p.cagr, 1)} <span className="text-xs text-slate-500">· worst {pctText(p.maxDrawdown, 0)}</span></>;
  return (
    <div className="mt-4 rounded-md border border-slate-200 bg-slate-50/60 p-3">
      <p className="text-xs font-semibold text-slate-700">Was the new rule fitted to the past? Chosen on the first period only, then checked once on the second.</p>
      <table className="mt-2 w-full text-sm">
        <thead><tr className="text-[11px] uppercase tracking-wide text-slate-500">
          <th className="py-1 text-left font-semibold">Rule</th>
          <th className="py-1 text-right font-semibold">Chosen on {fmtMonth(v.trainMonths[0])}–{fmtMonth(v.trainMonths[1])}</th>
          <th className="py-1 text-right font-semibold">Checked on {fmtMonth(v.testMonths[0])}–{fmtMonth(v.testMonths[1])}</th>
        </tr></thead>
        <tbody>{lines.map(([name, s]) => (
          <tr key={name} className="border-t border-slate-200">
            <td className="py-1.5 text-slate-800">{name}</td>
            <td className="py-1.5 text-right tabular-nums">{cell(s.train)}</td>
            <td className="py-1.5 text-right tabular-nums">{cell(s.test)}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="mt-2 text-xs text-slate-500">Trades more than the previous rule (about 60% of the portfolio a month). It still led after tripling trading costs.</p>
    </div>
  );
}

/** Research view: the model rerun on the Nifty 500, tested on who was really in the index each month. */
export function Nifty500ComparisonPanel() {
  const model = useNifty500Model();
  if (!model) return null;
  const b = model.backtest;
  const fmtMonth = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" });
  const rows = [
    { key: "n500", label: "Nifty 500 model", note: "50 best on Momentum + Low Volatility, from the real Nifty 500 of each month", color: "#e11d48", t: b.nifty500Model },
    ...(b.nifty500Previous ? [{ key: "prev", label: "Nifty 500, previous rule", note: "Top 30 per factor stacked, as the Nifty 200 model does", color: "#fda4af", t: b.nifty500Previous }] : []),
    { key: "ew", label: "Nifty 500, all stocks equal", note: "Every member of that month, equal amounts", color: "#94a3b8", t: b.nifty500EqualWeight },
    { key: "n200", label: "Nifty 200 model", note: "Published picks, from today's Nifty 200 list", color: "#2563eb", t: b.nifty200Model },
    { key: "today", label: "Today's Nifty 500, all stocks equal", note: "Hindsight: only companies still in the index today", color: "#f59e0b", t: b.todaysMembersEqualWeight },
    { key: "idx", label: "Nifty 200 index", note: "NSE index level", color: "#0f172a", t: b.nifty200Index },
  ];
  const c = model.coverage.latest;
  return (
    <Panel title="Nifty 500 vs Nifty 200"
      subtitle={`${fmtMonth(b.start)} to ${fmtMonth(b.months.at(-1)!)} · same prices for every line · after 0.10% trading costs · ${c.modelled} of ${c.members} Nifty 500 stocks scored this month`}>
      <LineChart data={rows.map((r) => ({ label: r.label, values: r.t.curve }))} colors={rows.map((r) => r.color)}
        xLabels={["Start", ...b.months]} yFormat={(v) => "₹" + v.toFixed(0)} height={280} />
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead><tr className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-500">
            <th className="py-2 text-left font-semibold">Line</th><th className="py-2 text-right font-semibold">Return a year</th>
            <th className="py-2 text-right font-semibold">Volatility</th><th className="py-2 text-right font-semibold">Worst fall</th><th className="py-2 text-right font-semibold">Return per unit of risk</th>
          </tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.key} className="border-b border-slate-100 last:border-0">
              <td className="py-2.5"><span className="flex items-center gap-2 font-semibold text-slate-900"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: r.color }} />{r.label}</span>
                <span className="ml-[18px] block text-xs font-normal text-slate-500">{r.note}</span></td>
              <td className="py-2.5 text-right font-semibold tabular-nums text-slate-900">{pctText(r.t.cagr, 1)}</td>
              <td className="py-2.5 text-right tabular-nums text-slate-700">{pctText(r.t.vol, 1).replace("+", "")}</td>
              <td className="py-2.5 text-right tabular-nums text-loss">{pctText(r.t.maxDrawdown, 1)}</td>
              <td className="py-2.5 text-right tabular-nums text-slate-700">{r.t.sharpeLike?.toFixed(2) ?? "—"}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="mt-3 text-sm text-slate-700">
        <span className="font-semibold">Takeaway:</span> on the real Nifty 500 of each month the model made {pctText(b.nifty500Model.cagr, 1)} a year with a worst fall of {pctText(b.nifty500Model.maxDrawdown, 1)}, against {pctText(b.nifty500EqualWeight.cagr, 1)} for owning every stock.
        The Nifty 200 model's {pctText(b.nifty200Model.cagr, 1)} is flattered by hindsight: today's members alone, held equally, made {pctText(b.todaysMembersEqualWeight.cagr, 1)}.
      </p>
      {model.validation && <ValidationTable v={model.validation} fmtMonth={fmtMonth} />}
      <details className="mt-2 text-xs text-slate-500">
        <summary className="cursor-pointer font-semibold text-slate-600">How it was tested</summary>
        <p className="mt-1 leading-5">{b.method} Annual financials used {model.coverage.reportLagMonths} months after year end; {model.coverage.splitsAdjusted} splits and bonuses adjusted. {model.sources.join(" ")}</p>
      </details>
    </Panel>
  );
}
