import { useMemo } from "react";
import { LineChart } from "@/components/Charts";
import { Panel } from "@/components/Pro";
import { getPortfolioTargets } from "@/lib/data";
import { pctText } from "@/lib/format";
import { getSizeBacktest } from "@/lib/sizeBacktest";
import { inScope, SIZE_LISTS_DATE, SIZE_SCOPES, useSizeScope, type SizeScope } from "@/lib/sizeBands";

const COLORS: Record<SizeScope, string> = { "200": "#2563eb", "100": "#0ea5e9", "50": "#6366f1" };
const listDate = new Date(SIZE_LISTS_DATE + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** "Which companies do you want picks from?" Shared by My Plan's modes. */
export function SizeScopePicker() {
  const [scope, setScope] = useSizeScope();
  const picks = useMemo(() => getPortfolioTargets().filter((t) => t.target_weight > 0), []);
  const history = useMemo(() => new Map(getSizeBacktest().map((t) => [t.scope, t])), []);
  return (
    <section aria-label="Company size" className="surface-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-semibold text-slate-900">Which companies do you want picks from?</h3>
          <p className="mt-0.5 text-xs text-slate-500">Same model, limited to the company sizes you choose. Your plan below updates straight away.</p>
        </div>
        <a href="/research" className="text-xs font-semibold text-brand-700 hover:underline">Compare the sizes in Research</a>
      </div>
      <div role="radiogroup" aria-label="Company size" className="mt-3 grid gap-2 md:grid-cols-3">
        {SIZE_SCOPES.map((o) => {
          const count = picks.filter((p) => inScope(p.symbol, o.value)).length;
          const h = history.get(o.value);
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
                <span className="font-semibold text-slate-800">{count} picks</span> this month
                {h && <> · past {pctText(h.cagr, 1)} a year, worst fall {pctText(h.drawdown, 0)}*</>}
              </p>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] leading-4 text-slate-500">
        * Indicative: a simplified recalculation that applies NSE's {listDate} index lists to every past month, so it is only for comparing the three choices with each other, not a forecast or the official backtest on Trust.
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
      <p className="mt-3 text-xs leading-5 text-slate-500">
        How to read this: each line keeps only the model's picks inside that size band, scaled back up to the same invested amount (at most 10% in one stock).
        It applies NSE's {listDate} Nifty 50 and Nifty 100 lists to every past month and skips the model's warm-up period, so the numbers run higher than the official backtest on Trust.
        Use it to compare the three choices with each other, not as expected returns.
      </p>
    </Panel>
  );
}
