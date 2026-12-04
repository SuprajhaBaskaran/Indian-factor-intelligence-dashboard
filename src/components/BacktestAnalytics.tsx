/**
 * Research > Backtest: a month-level look at the archived backtest. Trust shows
 * the headline comparison; this page shows how those returns were earned:
 * the month-by-month grid, rolling returns, the spread of monthly outcomes and
 * the deepest falls with how long each took to recover.
 */
import { useMemo, useState } from "react";
import { LineChart } from "@/components/Charts";
import { Change, Panel, Segmented } from "@/components/Pro";
import { useArchive, type ArchiveResult } from "@/lib/archiveBacktest";
import { pctText } from "@/lib/format";
import { Nifty500ComparisonPanel, SizeComparisonPanel } from "@/components/SizeScope";

const COLORS = ["#2563eb", "#8b5cf6", "#0f172a", "#94a3b8"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" });

function monthlyReturns(result: ArchiveResult) {
  return result.tracks.map((t) => t.curve.slice(1).map((v, i) => v / t.curve[i] - 1));
}

function heatColor(r: number) {
  const a = Math.min(1, Math.abs(r) / 0.08);
  return r >= 0 ? `rgba(5,150,105,${0.08 + a * 0.55})` : `rgba(220,38,38,${0.08 + a * 0.55})`;
}

function drawdownEpisodes(months: string[], returns: number[]) {
  const episodes: { peak: string; trough: string; recovered: string | null; depth: number; months: number }[] = [];
  let value = 1, peak = 1, peakIdx = -1, trough = 1, troughIdx = -1;
  const close = (end: number | null) => {
    if (troughIdx >= 0 && trough / peak - 1 < -0.005) episodes.push({
      peak: peakIdx < 0 ? "Start" : months[peakIdx], trough: months[troughIdx], recovered: end === null ? null : months[end],
      depth: trough / peak - 1, months: (end ?? months.length - 1) - peakIdx,
    });
  };
  returns.forEach((r, i) => {
    value *= 1 + r;
    if (value >= peak) { if (troughIdx >= 0) close(i); peak = value; peakIdx = i; trough = value; troughIdx = -1; }
    else if (value < trough || troughIdx < 0) { trough = value; troughIdx = i; }
  });
  if (troughIdx >= 0) close(null);
  return episodes.sort((a, b) => a.depth - b.depth).slice(0, 5);
}

export function BacktestAnalytics() {
  const { archive, result, failed } = useArchive();
  const [strategy, setStrategy] = useState("0");
  const [span, setSpan] = useState<"12M" | "36M">("12M");
  const data = useMemo(() => result ? { result, rets: monthlyReturns(result) } : null, [result]);

  if (!archive || !data) return failed
    ? <p role="status" className="surface-card p-5 text-sm text-slate-600">The archived return series could not be read.</p>
    : <div role="status" aria-label="Loading backtest" className="grid gap-4 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-100" />)}</div>;

  // The model holds no positions while its regime classifier warms up; those
  // months are recorded as 0%. Month statistics cover only invested months.
  const { result: { months: allMonths, tracks }, rets: allRets } = data;
  const live = Math.max(0, allRets[0].findIndex((r) => Math.abs(r) >= 0.002));
  const months = allMonths.slice(live), rets = allRets.map((r) => r.slice(live));
  const model = rets[0], nifty = rets[2];
  const beat = model.filter((r, i) => r > nifty[i]).length;
  const positive = model.filter((r) => r > 0).length;
  const upIdx = nifty.map((r, i) => r > 0 ? i : -1).filter((i) => i >= 0);
  const downIdx = nifty.map((r, i) => r < 0 ? i : -1).filter((i) => i >= 0);
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / (xs.length || 1);
  const upCapture = mean(upIdx.map((i) => model[i])) / mean(upIdx.map((i) => nifty[i]));
  const downCapture = mean(downIdx.map((i) => model[i])) / mean(downIdx.map((i) => nifty[i]));
  const bestIdx = model.indexOf(Math.max(...model)), worstIdx = model.indexOf(Math.min(...model));

  // Heatmap grid for the selected strategy
  const sel = Number(strategy), selRets = allRets[sel];
  const years = [...new Set(allMonths.map((m) => m.slice(0, 4)))].reverse();
  const grid = new Map(allMonths.map((m, i) => [m, sel === 0 && i < live ? null : selRets[i]]));

  // Rolling returns
  const n = span === "12M" ? 12 : 36;
  const rolling = (rs: number[]) => rs.map((_, i) => i + 1 < n ? null : (rs.slice(i + 1 - n, i + 1).reduce((g, r) => g * (1 + r), 1) ** (12 / n) - 1) * 100);
  const rollModel = rolling(model), rollNifty = rolling(nifty);
  const valid = rollModel.map((v, i) => v !== null && rollNifty[i] !== null ? i : -1).filter((i) => i >= 0);
  const rollingBeat = valid.filter((i) => rollModel[i]! > rollNifty[i]!).length;

  // Distribution of monthly returns
  const edges = [-Infinity, -0.08, -0.04, -0.02, 0, 0.02, 0.04, 0.08, Infinity];
  const bucketLabel = ["< −8%", "−8 to −4%", "−4 to −2%", "−2 to 0%", "0 to 2%", "2 to 4%", "4 to 8%", "> 8%"];
  const hist = (rs: number[]) => bucketLabel.map((_, b) => rs.filter((r) => r >= edges[b] && r < edges[b + 1]).length);
  const hModel = hist(model), hNifty = hist(nifty), hMax = Math.max(...hModel, ...hNifty, 1);

  const episodes = drawdownEpisodes(months, model);

  return (
    <div className="space-y-5">
      {live > 0 && <div role="note" className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
        <span className="font-semibold text-slate-900">Warm-up period:</span> the model needs several years of history before it can classify market regimes, so it held no positions from {monthLabel(allMonths[0])} to {monthLabel(allMonths[live - 1])} ({live} months at 0%).
        The statistics below cover the {months.length} months from {monthLabel(months[0])}, when it was invested.
      </div>}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Backtest month statistics">
        {[
          { label: "Months ahead of Nifty 200", value: `${Math.round((beat / months.length) * 100)}%`, detail: `${beat} of ${months.length} months` },
          { label: "Positive months", value: `${Math.round((positive / months.length) * 100)}%`, detail: `Nifty 200: ${Math.round((nifty.filter((r) => r > 0).length / months.length) * 100)}%` },
          { label: "Best / worst month", value: <><span className="text-gain">{pctText(model[bestIdx], 1)}</span> <span className="text-slate-300">/</span> <span className="text-loss">{pctText(model[worstIdx], 1)}</span></>, detail: `${monthLabel(months[bestIdx])} · ${monthLabel(months[worstIdx])}` },
          { label: "Up / down capture", value: `${Math.round(upCapture * 100)}% / ${Math.round(downCapture * 100)}%`, detail: "Share of Nifty 200's rising and falling months captured" },
        ].map((k) => (
          <div key={k.label} className="surface-card p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{k.label}</p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900">{k.value}</p>
            <p className="mt-1 text-xs text-slate-500">{k.detail}</p>
          </div>
        ))}
      </section>

      <Panel title="Monthly returns" subtitle={`${monthLabel(allMonths[0])} to ${monthLabel(allMonths.at(-1)!)} · each cell is one month's return${sel === 0 && live > 0 ? " · grey = warm-up, no positions" : ""}`}
        right={<Segmented label="Strategy" value={strategy} onChange={setStrategy}
          options={tracks.map((t, i) => ({ value: String(i), label: i === 0 ? "Model" : t.label.replace(" price index", "").replace("Static four factors", "Fixed split").replace("Universe equal weight", "Equal weight") }))} />} flush>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] border-separate border-spacing-1 p-3 text-xs tabular-nums">
            <thead><tr className="text-slate-500"><th className="px-2 py-1 text-left font-semibold">Year</th>{MONTHS.map((m) => <th key={m} className="px-1 py-1 font-semibold">{m}</th>)}<th className="px-2 py-1 text-right font-semibold">Year</th></tr></thead>
            <tbody>{years.map((y) => {
              const cells = MONTHS.map((_, k) => grid.get(`${y}-${String(k + 1).padStart(2, "0")}`));
              const invested = cells.filter((r): r is number => typeof r === "number");
              const total = invested.reduce((g, r) => g * (1 + r), 1) - 1;
              return <tr key={y}>
                <td className="px-2 py-1.5 font-semibold text-slate-700">{y}</td>
                {cells.map((r, k) => <td key={k} className={`rounded px-1 py-1.5 text-center font-medium ${typeof r === "number" ? "text-slate-800" : "text-slate-300"}`} style={{ background: typeof r === "number" ? heatColor(r) : r === null ? "#f1f5f9" : "#f8fafc" }}>{typeof r === "number" ? (r * 100).toFixed(1) : r === null ? "—" : ""}</td>)}
                <td className="px-2 py-1.5 text-right">{invested.length ? <Change value={total} digits={1} /> : <span className="text-xs text-slate-400">Warm-up</span>}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      </Panel>

      <Panel title={`Rolling ${span} return`} subtitle={`Annualised return over every ${n}-month window · model ahead of Nifty 200 in ${Math.round((rollingBeat / (valid.length || 1)) * 100)}% of windows`}
        right={<Segmented label="Rolling window" value={span} options={["12M", "36M"] as const} onChange={setSpan} />}>
        <LineChart data={[{ label: "Model", values: rollModel }, { label: "Nifty 200", values: rollNifty }]} colors={[COLORS[0], COLORS[2]]}
          xLabels={months} yFormat={(v) => v.toFixed(0) + "%"} height={280} />
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="How monthly returns were spread" subtitle="Number of months in each return range">
          <div className="space-y-2.5">
            {bucketLabel.map((label, b) => (
              <div key={label} className="grid grid-cols-[84px_1fr] items-center gap-3 text-xs">
                <span className="text-right text-slate-500">{label}</span>
                <div className="space-y-1">
                  {[["Model", hModel[b], COLORS[0]], ["Nifty 200", hNifty[b], COLORS[2]]].map(([name, count, color]) => (
                    <div key={name as string} className="flex items-center gap-2">
                      <div className="h-2.5 rounded-full" style={{ width: `${((count as number) / hMax) * 100}%`, minWidth: (count as number) ? 4 : 0, background: color as string }} />
                      <span className="tabular-nums text-slate-600">{count as number}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            <div className="flex gap-4 pt-1 text-xs text-slate-500"><span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: COLORS[0] }} />Model</span><span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: COLORS[2] }} />Nifty 200</span></div>
          </div>
        </Panel>

        <Panel title="Deepest falls" subtitle="Largest peak-to-low declines of the model and how long recovery took" flush>
          <table className="w-full text-sm">
            <thead><tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] uppercase tracking-wide text-slate-500">
              <th className="px-5 py-2.5 text-left font-semibold">Fall</th><th className="px-3 py-2.5 text-left font-semibold">Peak</th>
              <th className="px-3 py-2.5 text-left font-semibold">Low</th><th className="px-3 py-2.5 text-left font-semibold">Recovered</th><th className="px-5 py-2.5 text-right font-semibold">Length</th>
            </tr></thead>
            <tbody>{episodes.map((e) => (
              <tr key={e.trough} className="border-b border-slate-100 last:border-0">
                <td className="px-5 py-3"><Change value={e.depth} digits={1} /></td>
                <td className="px-3 py-3 text-slate-600">{e.peak === "Start" ? "Start" : monthLabel(e.peak)}</td>
                <td className="px-3 py-3 text-slate-600">{monthLabel(e.trough)}</td>
                <td className="px-3 py-3">{e.recovered ? <span className="text-slate-600">{monthLabel(e.recovered)}</span> : <span className="pill pill-warn">Not yet</span>}</td>
                <td className="px-5 py-3 text-right tabular-nums text-slate-600">{e.months} mo</td>
              </tr>
            ))}</tbody>
          </table>
        </Panel>
      </div>

      <SizeComparisonPanel />
      <Nifty500ComparisonPanel />

      <p className="text-xs leading-5 text-slate-500">Same archived monthly backtest as the Trust page ({archive.source.split(" · ")[0]}), broken down month by month. Past results do not guarantee future returns.</p>
    </div>
  );
}
