import { useMemo } from "react";
import { LineChart } from "@/components/Charts";
import { Panel } from "@/components/Pro";
import { getPortfolioTargets, type Nifty500Model } from "@/lib/data";
import { pctText } from "@/lib/format";
import { inScope, SIZE_SCOPES, useSizeScope } from "@/lib/sizeBands";
import { useNifty500Model } from "@/lib/nifty500";


/** "Which companies do you want picks from?" Shared by My Plan's modes. */
export function SizeScopePicker() {
  const [scope, setScope] = useSizeScope();
  const picks = useMemo(() => getPortfolioTargets().filter((t) => t.target_weight > 0), []);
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
          // Tested on the real index of each month; the 100 and 50 bands have no such test.
          const track = !n500 ? null : wide ? n500.backtest.nifty500Model : o.value === "200" ? n500.backtest.nifty200Model : null;
          const h = track && { cagr: track.cagr, drawdown: track.maxDrawdown };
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
                {h && <> · past {pctText(h.cagr, 1)} a year, worst fall {pctText(h.drawdown, 0)}*</>}
              </p>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] leading-4 text-slate-500">
        * 2016–2026, on the real index of each month, after trading costs. Details in Research.
      </p>
    </section>
  );
}


type Track = Nifty500Model["backtest"]["nifty500Model"];
type Split = { train: { cagr: number; maxDrawdown: number }; test: { cagr: number; maxDrawdown: number } };

function ValidationTable({ model, fmtMonth }: { model: Nifty500Model; fmtMonth: (m: string) => string }) {
  const v = model.validation!, v2 = model.validation200;
  const groups: [string, [string, Split | undefined][]][] = [
    ["Nifty 500", [["Dynamic (used now)", v.model], ["Fixed half-and-half", v.static], ["Previous rule", v.previous], ["All stocks equal", v.equalWeight]]],
    ...(v2 ? [["Nifty 200", [["Dynamic (used now)", v2.model], ["Fixed half-and-half", v2.static], ["Previous picks (on today's list, so flattered by hindsight)", v2.published], ["All stocks equal", v2.equalWeight]]] as [string, [string, Split | undefined][]]] : []),
  ];
  const cell = (p: { cagr: number; maxDrawdown: number }) => <>{pctText(p.cagr, 1)} <span className="text-xs text-slate-500">· worst {pctText(p.maxDrawdown, 0)}</span></>;
  return (
    <div className="mt-4 rounded-md border border-slate-200 bg-slate-50/60 p-3">
      <p className="text-xs font-semibold text-slate-700">Fitted to the past? The stock rule was chosen on the first period only; the regime mix was fixed before testing.</p>
      <table className="mt-2 w-full text-sm">
        <thead><tr className="text-[11px] uppercase tracking-wide text-slate-500">
          <th className="py-1 text-left font-semibold">Rule</th>
          <th className="py-1 text-right font-semibold">{fmtMonth(v.trainMonths[0])}–{fmtMonth(v.trainMonths[1])}</th>
          <th className="py-1 text-right font-semibold">{fmtMonth(v.testMonths[0])}–{fmtMonth(v.testMonths[1])}</th>
        </tr></thead>
        {groups.map(([name, rows]) => (
          <tbody key={name}>
            <tr><td colSpan={3} className="pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{name}</td></tr>
            {rows.filter(([, s]) => s).map(([label, s]) => (
              <tr key={label} className="border-t border-slate-200">
                <td className={`py-1.5 ${label.startsWith("Dynamic") ? "font-semibold text-slate-900" : "text-slate-700"}`}>{label}</td>
                <td className="py-1.5 text-right tabular-nums">{cell(s!.train)}</td>
                <td className="py-1.5 text-right tabular-nums">{cell(s!.test)}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className="mt-2 text-xs text-slate-500">The regime model labels months only from 2020, so before that dynamic mostly equals fixed; its edge shows in 2021–2026. Picks turn over more than the previous rule.</p>
    </div>
  );
}

/** Research view: dynamic vs fixed on the real Nifty 500 and Nifty 200 of each month. */
export function Nifty500ComparisonPanel() {
  const model = useNifty500Model();
  if (!model) return null;
  const b = model.backtest;
  const fmtMonth = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" });
  const rows = ([
    { key: "n500", label: "Nifty 500, dynamic", note: "Used now: Momentum or Low Volatility by market regime", color: "#e11d48", t: b.nifty500Model, chart: true },
    { key: "n500s", label: "Nifty 500, fixed", note: "Same stocks, always half Momentum, half Low Volatility", color: "#fda4af", t: b.nifty500Static, chart: true },
    { key: "n200", label: "Nifty 200, dynamic", note: "Used now for Nifty 200, 100 and 50 plans", color: "#2563eb", t: b.nifty200Model, chart: true },
    { key: "n200s", label: "Nifty 200, fixed", note: "Same stocks, always half and half", color: "#93c5fd", t: b.nifty200Static, chart: true },
    { key: "prev", label: "Nifty 500, previous rule", note: "Top 30 per factor stacked", color: "#a8a29e", t: b.nifty500Previous, chart: false },
    { key: "ew", label: "Nifty 500, all stocks equal", note: "Every member of that month", color: "#94a3b8", t: b.nifty500EqualWeight, chart: true },
    { key: "idx", label: "Nifty 200 index", note: "NSE index level", color: "#0f172a", t: b.nifty200Index, chart: true },
  ] as { key: string; label: string; note: string; color: string; t?: Track; chart: boolean }[]).filter((r): r is typeof r & { t: Track } => !!r.t);
  const charted = rows.filter((r) => r.chart);
  const c = model.coverage.latest;
  const gain = b.nifty500Static ? b.nifty500Model.cagr - b.nifty500Static.cagr : null;
  return (
    <Panel title="Dynamic vs fixed"
      subtitle={`${fmtMonth(b.start)} to ${fmtMonth(b.months.at(-1)!)} · real index members each month · after 0.10% trading costs · ${c.modelled} of ${c.members} Nifty 500 stocks scored this month`}>
      <LineChart data={charted.map((r) => ({ label: r.label, values: r.t.curve }))} colors={charted.map((r) => r.color)}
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
        <span className="font-semibold">Takeaway:</span> letting the regime model choose between Momentum and Low Volatility beat the fixed mix on both lists
        {gain !== null && <> ({pctText(b.nifty500Model.cagr, 1)} vs {pctText(b.nifty500Static!.cagr, 1)} a year on the Nifty 500</>}
        {b.nifty200Static && <>, {pctText(b.nifty200Model.cagr, 1)} vs {pctText(b.nifty200Static.cagr, 1)} on the Nifty 200)</>}, with similar or smaller worst falls.
      </p>
      {model.validation && <ValidationTable model={model} fmtMonth={fmtMonth} />}
      <details className="mt-2 text-xs text-slate-500">
        <summary className="cursor-pointer font-semibold text-slate-600">How it was tested</summary>
        <p className="mt-1 leading-5">{model.validation?.rule} {b.method} Annual financials used {model.coverage.reportLagMonths} months after year end; {model.coverage.splitsAdjusted} splits and bonuses adjusted. {model.sources.join(" ")}</p>
      </details>
    </Panel>
  );
}
