import { useState, type ReactNode } from "react";
import { LineChart } from "@/components/Charts";
import { Change, Panel, Segmented } from "@/components/Pro";
import { formatPercent, type Nifty500Model } from "@/lib/data";
import { useNifty500Model } from "@/lib/nifty500";

/**
 * Trust: the current model's backtest, on the real index members of each
 * month (no hindsight), against a fixed mix, owning every stock and the index.
 * All figures come from public/data/universe/nifty500_model.json.
 */
const COLORS = ["#2563eb", "#8b5cf6", "#94a3b8", "#0f172a"];
const monthLabel = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" });
type Universe = "Nifty 200" | "Nifty 500";
type Line = { label: string; curve: number[] };

function measure(curve: number[]) {
  const rets = curve.slice(1).map((v, i) => v / curve[i] - 1);
  const n = rets.length;
  const total = curve.at(-1)! / curve[0] - 1;
  const cagr = (1 + total) ** (12 / n) - 1;
  const mean = rets.reduce((s, r) => s + r, 0) / n;
  const vol = Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1) * 12);
  const downside = Math.sqrt(rets.reduce((s, r) => s + Math.min(r, 0) ** 2, 0) / n * 12);
  let peak = curve[0], drawdown = 0;
  for (const v of curve) { peak = Math.max(peak, v); drawdown = Math.min(drawdown, v / peak - 1); }
  return { rets, total, cagr, vol, drawdown, perRisk: vol ? cagr / vol : null, sortino: downside ? cagr / downside : null };
}

function Kpi({ label, value, detail, tone }: { label: string; value: string; detail?: ReactNode; tone?: "gain" | "loss" }) {
  return <div className="surface-card p-4">
    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
    <p className={`mt-1.5 text-2xl font-semibold tabular-nums ${tone === "gain" ? "text-gain" : tone === "loss" ? "text-loss" : "text-slate-900"}`}>{value}</p>
    {detail && <p className="mt-1 text-xs text-slate-500">{detail}</p>}
  </div>;
}

function linesFor(b: Nifty500Model["backtest"], u: Universe): Line[] | null {
  const pick = u === "Nifty 200"
    ? [["Dynamic model", b.nifty200Model], ["Fixed half-and-half", b.nifty200Static], ["All Nifty 200 stocks, equal", b.nifty200EqualWeight], ["Nifty 200 index", b.nifty200Index]] as const
    : [["Dynamic model", b.nifty500Model], ["Fixed half-and-half", b.nifty500Static], ["All Nifty 500 stocks, equal", b.nifty500EqualWeight], ["Nifty 200 index", b.nifty200Index]] as const;
  return pick.every(([, t]) => t) ? pick.map(([label, t]) => ({ label, curve: t!.curve })) : null;
}

export function ModelTrackRecord() {
  const model = useNifty500Model();
  const [universe, setUniverse] = useState<Universe>("Nifty 200");
  const [scale, setScale] = useState<"Growth" | "Drawdown">("Growth");
  if (!model) return <div role="status" aria-label="Loading backtest" className="grid gap-4 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-100" />)}</div>;
  const b = model.backtest;
  const lines = linesFor(b, universe);
  if (!lines) return null;
  const months = b.months;
  const stats = lines.map((l) => measure(l.curve));
  const [dyn, fixed, , index] = stats;
  const p = (v: number | null) => v === null ? "—" : formatPercent(v, 2);
  const ratio = (v: number | null) => v?.toFixed(2) ?? "—";

  const cols: { key: string; label: string; get: (s: typeof dyn) => number | null; fmt: (v: number | null) => string; low?: boolean }[] = [
    { key: "total", label: "Total return", get: (s) => s.total, fmt: p },
    { key: "cagr", label: "Return a year", get: (s) => s.cagr, fmt: p },
    { key: "vol", label: "Volatility", get: (s) => s.vol, fmt: p, low: true },
    { key: "risk", label: "Return per unit of risk", get: (s) => s.perRisk, fmt: ratio },
    { key: "sortino", label: "Return per unit of downside", get: (s) => s.sortino, fmt: ratio },
    { key: "dd", label: "Worst fall", get: (s) => s.drawdown, fmt: p },
  ];
  const best = (c: typeof cols[number]) => { const v = stats.map(c.get).filter((x): x is number => x !== null); return c.low ? Math.min(...v) : Math.max(...v); };
  const drawdowns = lines.map((l) => { let peak = l.curve[0]; return l.curve.map((v) => { peak = Math.max(peak, v); return (v / peak - 1) * 100; }); });

  // Calendar years: compound each line's monthly returns by year.
  const years = [...new Set(months.map((m) => m.slice(0, 4)))].map((year) => {
    const idx = months.map((m, i) => m.startsWith(year) ? i : -1).filter((i) => i >= 0);
    const ret = (s: typeof dyn) => idx.reduce((acc, i) => acc * (1 + s.rets[i]), 1) - 1;
    return { year, count: idx.length, dyn: ret(dyn), fixed: ret(fixed), index: ret(index) };
  });

  // Regimes: average monthly return of dynamic vs fixed, by the label behind each month's picks.
  const order = ["Bull / Expansion", "Recovery", "Sideways / Neutral", "Bear / Stress", "High Volatility / Risk-Off"];
  const regimes = (b.regimes ?? []).length === months.length ? order.map((label) => {
    const idx = b.regimes!.map((r, i) => r === label ? i : -1).filter((i) => i >= 0);
    const avg = (s: typeof dyn) => idx.reduce((acc, i) => acc + s.rets[i], 0) / (idx.length || 1);
    return { label, count: idx.length, dynamic: avg(dyn), fixed: avg(fixed) };
  }).filter((r) => r.count) : [];
  const maxRegime = Math.max(...regimes.flatMap((r) => [Math.abs(r.dynamic), Math.abs(r.fixed)]), 0.0001);
  const firstLabelled = (b.regimes ?? []).findIndex((r) => r && r !== "Unscored");
  // Years since the regime model started: before it, dynamic and fixed are the same portfolio.
  const live = years.filter((y) => firstLabelled >= 0 && y.year >= months[firstLabelled].slice(0, 4));
  const beatFixed = live.filter((y) => y.dyn > y.fixed).length;

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-slate-600">Current model on <span className="font-semibold text-slate-900">the real index members of each month</span>, so companies that later dropped out are included.</p>
      <Segmented label="Universe" value={universe} options={["Nifty 200", "Nifty 500"] as const} onChange={setUniverse} />
    </div>

    <section aria-label="Current model summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi label="Return a year" value={p(dyn.cagr)} tone={dyn.cagr >= 0 ? "gain" : "loss"}
        detail={<><Change value={dyn.cagr - index.cagr} /> a year vs Nifty 200 index ({p(index.cagr)})</>} />
      <Kpi label="₹100 grew to" value={"₹" + lines[0].curve.at(-1)!.toFixed(0)} detail={`Nifty 200 index: ₹${lines[3].curve.at(-1)!.toFixed(0)} · ${(months.length / 12).toFixed(1)} years`} />
      <Kpi label="Return per unit of risk" value={ratio(dyn.perRisk)} detail={`Fixed mix: ${ratio(fixed.perRisk)} · index: ${ratio(index.perRisk)}`} />
      <Kpi label="Worst fall" value={p(dyn.drawdown)} tone="loss" detail={`Nifty 200 index: ${p(index.drawdown)}`} />
    </section>

    <Panel title={scale === "Growth" ? "Growth of ₹100" : "Fall from peak"}
      subtitle={`${monthLabel(months[0])} to ${monthLabel(months.at(-1)!)} · ${months.length} months, same months and prices for every line · after 0.10% trading costs`}
      right={<Segmented label="Chart view" value={scale} options={["Growth", "Drawdown"] as const} onChange={setScale} />}>
      {scale === "Growth"
        ? <LineChart data={lines.map((l) => ({ label: l.label, values: l.curve }))} colors={COLORS} xLabels={["Start", ...months]} yFormat={(v) => "₹" + v.toFixed(0)} />
        : <LineChart data={lines.map((l, i) => ({ label: l.label, values: drawdowns[i] }))} colors={COLORS} xLabels={["Start", ...months]} yFormat={(v) => v.toFixed(0) + "%"} />}
    </Panel>

    <Panel title="Strategy scorecard" subtitle="Best value in each column is highlighted" flush>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead><tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] uppercase tracking-wide text-slate-500">
            <th className="px-5 py-2.5 text-left font-semibold">Strategy</th>
            {cols.map((c) => <th key={c.key} className="px-4 py-2.5 text-right font-semibold">{c.label}</th>)}
            <th className="px-5 py-2.5 text-right font-semibold">vs Nifty 200</th>
          </tr></thead>
          <tbody>{lines.map((l, i) => <tr key={l.label} className={`border-b border-slate-100 last:border-0 ${i === 0 ? "bg-brand-50/40" : ""}`}>
            <td className="px-5 py-3"><span className="flex items-center gap-2 font-semibold text-slate-900"><span className="h-2.5 w-2.5 rounded-full" style={{ background: COLORS[i] }} />{l.label}{i === 0 && <span className="pill pill-brand">Model</span>}</span></td>
            {cols.map((c) => { const v = c.get(stats[i]); const top = v !== null && v === best(c);
              return <td key={c.key} className={`px-4 py-3 text-right tabular-nums ${top ? "font-semibold text-gain" : "text-slate-700"}`}>{c.fmt(v)}</td>; })}
            <td className="px-5 py-3 text-right">{i === 3 ? <span className="text-xs text-slate-400">Benchmark</span> : <Change value={stats[i].cagr - index.cagr} chip />}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </Panel>

    <div className="grid gap-5 xl:grid-cols-2">
      <Panel title="Calendar-year returns" subtitle={live.length ? `Since the regime model started in ${live[0].year}, dynamic beat the fixed mix in ${beatFixed} of ${live.length} years` : "Model strategy vs the fixed mix and Nifty 200, by year"} flush>
        <div className="max-h-[420px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white"><tr className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-500">
              <th className="px-5 py-2.5 text-left font-semibold">Year</th><th className="px-4 py-2.5 text-right font-semibold">Dynamic</th>
              <th className="px-4 py-2.5 text-right font-semibold">Fixed</th><th className="px-4 py-2.5 text-right font-semibold">Nifty 200</th>
              <th className="px-5 py-2.5 text-right font-semibold">vs Nifty 200</th>
            </tr></thead>
            <tbody>{[...years].reverse().map((y) => <tr key={y.year} className="border-b border-slate-100 last:border-0">
              <td className="px-5 py-2.5 font-medium text-slate-800">{y.year}{y.count < 12 && <span className="ml-1.5 text-xs text-slate-400">{y.count} mo</span>}</td>
              <td className="px-4 py-2.5 text-right"><Change value={y.dyn} /></td>
              <td className="px-4 py-2.5 text-right"><Change value={y.fixed} /></td>
              <td className="px-4 py-2.5 text-right"><Change value={y.index} /></td>
              <td className="px-5 py-2.5 text-right"><Change value={y.dyn - y.index} chip /></td>
            </tr>)}</tbody>
          </table>
        </div>
      </Panel>
      {regimes.length > 0 && <Panel title="Returns by market regime" subtitle="Average monthly return: dynamic vs the same stocks on a fixed mix">
        <div className="space-y-4">{regimes.map((r) => <div key={r.label}>
          <div className="mb-1.5 flex items-baseline justify-between text-sm"><span className="font-semibold text-slate-800">{r.label}</span><span className="text-xs text-slate-500">{r.count} months</span></div>
          {([["Dynamic", r.dynamic, COLORS[0]], ["Fixed", r.fixed, COLORS[1]]] as const).map(([name, v, c]) => <div key={name} className="mb-1 flex items-center gap-3 text-xs">
            <span className="w-16 shrink-0 text-slate-500">{name}</span>
            <div className="h-2 flex-1 rounded-full bg-slate-100"><div className="h-2 rounded-full" style={{ width: `${Math.abs(v) / maxRegime * 100}%`, background: v < 0 ? "#dc2626" : c }} /></div>
            <Change value={v} className="w-14 text-right" />
          </div>)}
        </div>)}</div>
        {firstLabelled > 0 && <p className="mt-4 text-xs text-slate-500">The regime model labels months from {monthLabel(months[firstLabelled])}. Before that, dynamic and fixed hold the same stocks.</p>}
      </Panel>}
    </div>

    <p className="text-xs leading-5 text-slate-500">
      Each month's picks held from that month-end close to the next, on split-adjusted closes (dividends excluded), after 0.10% costs per trade.
      The stock rule was chosen on 2016–2020 only; the regime mix was fixed before testing. Past results don't guarantee future returns. <a href="/research" className="font-semibold text-brand-700 hover:underline">Method and checks in Research</a>
    </p>
  </div>;
}
