import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, Briefcase, ChevronRight, Sparkles, Wallet } from "lucide-react";
import { useUserData } from "@/lib/userData";
import { useAuth } from "@/lib/auth";
import { readUserExperience } from "@/lib/userExperience";
import type { PageId } from "@/components/Layout";
import { HistoricalPortfolioResearch } from "@/components/HoldingsResearch";
import { AreaChart, Change, PageHeader, Panel, Segmented, SizeTag, Sparkline } from "@/components/Pro";
import { inr, pctText, shortDate, toneClass } from "@/lib/format";
import { buildHoldingsResearch } from "@/lib/holdingsResearch";
import { getMarketPulse, holdingsValueHistory } from "@/lib/marketPulse";
import { portfolioRules } from "@/lib/portfolioEngine";

type SortKey = "value" | "pnl" | "pnlPct" | "day" | "symbol" | "weight";

const SECTOR_COLORS = ["#2563eb", "#059669", "#7c3aed", "#d97706", "#db2777", "#0891b2", "#65a30d", "#dc2626", "#4f46e5", "#0d9488", "#ca8a04", "#64748b"];

export function FinalPortfolioPage({ onNavigate }: { onNavigate?: (page: PageId, symbol?: string) => void }) {
  const { user } = useAuth();
  const userData = useUserData();
  const experience = user ? readUserExperience(user.id) : null;
  const preference = experience?.riskPreference ?? "moderate";
  const limits = portfolioRules[preference] ?? portfolioRules.moderate;
  const [holdings, setHoldings] = useState<{ symbol: string; quantity: number; avgPrice?: number }[]>([]);
  const [cash, setCash] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "value", dir: -1 });
  const [allocView, setAllocView] = useState<"sector" | "stock">("sector");
  useEffect(() => {
    let cancelled = false;
    userData.getPortfolioState().then(({ holdings: saved, cash: savedCash }) => {
      if (!cancelled) { setHoldings(saved.filter((h) => h.quantity > 0)); setCash(savedCash); setLoading(false); }
    }).catch(() => { if (!cancelled) { setError("Your saved portfolio could not be loaded. Try again in a moment."); setLoading(false); } });
    return () => { cancelled = true; };
  }, [userData]);

  const research = useMemo(() => buildHoldingsResearch(holdings), [holdings]);
  const pulse = getMarketPulse();
  const pulseBy = useMemo(() => new Map((pulse?.stocks ?? []).map((s) => [s.symbol, s])), [pulse]);
  const history = useMemo(() => holdingsValueHistory(holdings.filter((h) => pulse?.closes.has(h.symbol))), [holdings, pulse]);

  const rows = (research?.stocks ?? []).map((s) => {
    const p = pulseBy.get(s.symbol);
    const dayPct = p?.change["1D"] ?? null;
    const dayAbs = dayPct !== null ? s.value - s.value / (1 + dayPct) : null;
    const pnl = s.acquisition !== null ? s.value - s.acquisition : null;
    return { ...s, name: p?.name ?? s.symbol, dayPct, dayAbs, pnl, pnlPct: pnl !== null && s.acquisition ? pnl / s.acquisition : null, spark: p?.spark ?? [] };
  });
  const current = rows.reduce((t, r) => t + r.value, 0);
  const invested = rows.every((r) => r.acquisition !== null) ? rows.reduce((t, r) => t + (r.acquisition ?? 0), 0) : null;
  const totalPnl = invested !== null ? current - invested : null;
  const dayPnl = rows.some((r) => r.dayAbs !== null) ? rows.reduce((t, r) => t + (r.dayAbs ?? 0), 0) : null;
  const account = current + cash;
  const withWeight = rows.map((r) => ({ ...r, weight: account > 0 ? r.value / account : 0 }));
  const sorted = [...withWeight].sort((a, b) => {
    const val = (r: typeof a) => sort.key === "symbol" ? r.symbol : sort.key === "pnl" ? r.pnl ?? -Infinity : sort.key === "pnlPct" ? r.pnlPct ?? -Infinity : sort.key === "day" ? r.dayPct ?? -Infinity : sort.key === "weight" ? r.weight : r.value;
    const x = val(a), y = val(b);
    return (typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number)) * sort.dir;
  });
  const sectors = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of withWeight) m.set(r.sector, (m.get(r.sector) ?? 0) + r.weight);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [withWeight]);
  const best = [...rows].filter((r) => r.pnlPct !== null).sort((a, b) => b.pnlPct! - a.pnlPct!)[0];
  const worst = [...rows].filter((r) => r.pnlPct !== null).sort((a, b) => a.pnlPct! - b.pnlPct!)[0];
  const notPicked = rows.filter((r) => r.targetWeight === 0).length;
  const over = withWeight.filter((r) => r.weight > limits.holding).length;
  const indexBase = pulse?.index ?? [];
  const portfolioMove = history.length > 1 ? history.at(-1)!.value / history[0].value - 1 : null;
  const indexMove = indexBase.length > 1 ? indexBase.at(-1)!.value / indexBase[0].value - 1 : null;
  const open = (symbol: string) => onNavigate?.("stock-inspector", symbol);

  const head = (key: SortKey, label: string, align: "left" | "right" = "right") => (
    <th className={`px-3 py-2 font-medium ${align === "right" ? "text-right" : "text-left"} first:pl-5`}>
      <button type="button" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === "symbol" ? 1 : -1 }))}
        className={`inline-flex items-center gap-0.5 uppercase tracking-wider hover:text-slate-900 ${sort.key === key ? "text-slate-900" : ""}`}>
        {label}{sort.key === key && (sort.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
      </button>
    </th>
  );

  if (loading) return <div className="space-y-5"><PageHeader title="Portfolio" /><div className="surface-card h-40 animate-pulse" /><div className="surface-card h-72 animate-pulse" /></div>;
  if (error) return <div className="space-y-5"><PageHeader title="Portfolio" /><p role="alert" className="surface-card p-5 text-sm text-loss">{error}</p></div>;

  if (holdings.length === 0) return (
    <div className="space-y-5">
      <PageHeader title="Portfolio" subtitle="Your holdings, returns and allocation in one place." />
      <section className="surface-card grid gap-6 p-8 md:grid-cols-[1fr_320px] md:items-center">
        <div>
          <span className="grid h-11 w-11 place-items-center rounded-lg bg-brand-50 text-brand-600"><Briefcase size={20} /></span>
          <h3 className="mt-4 text-xl font-semibold text-slate-900">No holdings yet</h3>
          <p className="mt-2 max-w-lg text-sm leading-6 text-slate-600">Once you buy your first stocks and record them, this page shows what they're worth today, your profit or loss, how your money is spread across sectors, and how you're doing against the market.</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" className="btn-primary" onClick={() => onNavigate?.("trade-plan")}><Sparkles size={15} /> See my starter plan</button>
            <button type="button" className="btn-ghost" onClick={() => onNavigate?.("trade-plan")}>I already own stocks</button>
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500"><Wallet size={13} /> Cash recorded</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{inr(cash)}</p>
          <p className="mt-1 text-xs text-slate-500">Set the amount you want to invest in My Plan.</p>
        </div>
      </section>
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader title="Portfolio" subtitle={research ? `Valued at the ${shortDate(research.last)} close · ${rows.length} holdings` : undefined}
        right={onNavigate && <button type="button" className="btn-ghost" onClick={() => onNavigate("trade-plan")}>Edit holdings</button>} />

      {/* Summary */}
      <section className="surface-card overflow-hidden">
        <div className="grid divide-y divide-slate-100 md:grid-cols-[1.3fr_1fr_1fr_1fr] md:divide-x md:divide-y-0">
          <div className="p-5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Current value</p>
            <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-slate-900">{inr(current)}</p>
            {totalPnl !== null && <p className="mt-1 text-sm"><span className={`font-semibold ${toneClass(totalPnl)}`}>{totalPnl >= 0 ? "+" : "−"}{inr(Math.abs(totalPnl))}</span> <Change value={invested ? totalPnl / invested : null} className="text-sm" /> <span className="text-slate-400">overall</span></p>}
          </div>
          <Stat label="Invested" value={inr(invested)} detail={invested === null ? "add buy prices to see this" : "what you paid"} />
          <Stat label="Day's P&L" value={dayPnl === null ? "—" : <span className={toneClass(dayPnl)}>{dayPnl >= 0 ? "+" : "−"}{inr(Math.abs(dayPnl))}</span>} detail={pulse ? `on ${shortDate(pulse.last)}` : undefined} />
          <Stat label="Cash" value={inr(cash)} detail={`Account ${inr(account)}`} />
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3 text-xs text-slate-600">
          {best && <span>Best: <button className="font-semibold text-slate-900 hover:underline" onClick={() => open(best.symbol)}>{best.symbol}</button> <Change value={best.pnlPct} digits={1} /></span>}
          {worst && worst !== best && <span>Weakest: <button className="font-semibold text-slate-900 hover:underline" onClick={() => open(worst.symbol)}>{worst.symbol}</button> <Change value={worst.pnlPct} digits={1} /></span>}
          <span>In model picks: <b className="text-slate-900">{rows.length - notPicked}/{rows.length}</b></span>
          <span className={over ? "text-amber-700" : ""}>Above {(limits.holding * 100).toFixed(1)}% single-stock limit: <b>{over}</b></span>
          {research && research.unpriced.length > 0 && <span className="text-amber-700">No recent price: {research.unpriced.join(", ")}</span>}
        </div>
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Panel title="Performance" subtitle={history.length > 1 ? `Value of your current holdings over ${history.length} sessions, at today's quantities` : undefined}
          right={portfolioMove !== null && indexMove !== null && <div className="text-right text-xs"><p>You <Change value={portfolioMove} /> · Nifty 200 EW <Change value={indexMove} /></p><p className={portfolioMove >= indexMove ? "font-semibold text-gain" : "font-semibold text-loss"}>{portfolioMove >= indexMove ? "Ahead of" : "Behind"} the market by {Math.abs((portfolioMove - indexMove) * 100).toFixed(1)} pts</p></div>}>
          <AreaChart label="portfolio" points={history} format={(v) => inr(v)} />
        </Panel>

        <Panel title="Allocation" right={<Segmented label="Allocation view" value={allocView} onChange={setAllocView} options={[{ value: "sector", label: "Sectors" }, { value: "stock", label: "Stocks" }]} size="xs" />}>
          {(() => {
            const items = allocView === "sector" ? sectors.map(([k, v]) => ({ k, v })) : [...withWeight].sort((a, b) => b.weight - a.weight).map((r) => ({ k: r.symbol, v: r.weight }));
            const cashShare = account > 0 ? cash / account : 0;
            const limit = allocView === "sector" ? limits.sector : limits.holding;
            return <>
              <div className="flex h-3 overflow-hidden rounded-full bg-slate-100">
                {items.map((it, i) => <div key={it.k} title={`${it.k} ${pctText(it.v, 1)}`} style={{ width: `${it.v * 100}%`, background: SECTOR_COLORS[i % SECTOR_COLORS.length] }} />)}
                <div title={`Cash ${pctText(cashShare, 1)}`} style={{ width: `${cashShare * 100}%` }} className="bg-slate-300" />
              </div>
              <ul className="mt-4 max-h-[320px] space-y-2 overflow-y-auto pr-1 text-sm">
                {items.map((it, i) => (
                  <li key={it.k} className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: SECTOR_COLORS[i % SECTOR_COLORS.length] }} />
                    <span className="min-w-0 flex-1 truncate text-slate-700">{it.k}</span>
                    {it.v > limit && <span className="pill pill-warn !py-0 text-[10px]">over {pctText(limit, 0).replace("+", "")}</span>}
                    <span className="w-14 text-right font-semibold tabular-nums text-slate-900">{(it.v * 100).toFixed(1)}%</span>
                  </li>
                ))}
                <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-slate-300" /><span className="flex-1 text-slate-700">Cash</span><span className="w-14 text-right font-semibold tabular-nums text-slate-900">{(cashShare * 100).toFixed(1)}%</span></li>
              </ul>
              <p className="mt-3 text-[11px] text-slate-400">Shares of total account value. Your {preference === "conservative" ? "Careful" : preference === "aggressive" ? "Growth" : "Balanced"} limits: {(limits.holding * 100).toFixed(1)}% per stock, {(limits.sector * 100).toFixed(0)}% per sector.</p>
            </>;
          })()}
        </Panel>
      </div>

      {/* Holdings */}
      <Panel flush title={`Holdings (${rows.length})`} subtitle="Tap a column to sort · tap a row to open the stock">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead><tr className="border-b border-slate-100 text-[11px] text-slate-500">
              {head("symbol", "Stock", "left")}
              <th className="px-3 py-2 text-right font-medium uppercase tracking-wider">Qty · Avg</th>
              <th className="px-3 py-2 text-right font-medium uppercase tracking-wider">LTP</th>
              {head("day", "Day")}
              {head("value", "Current value")}
              {head("pnl", "P&L")}
              {head("pnlPct", "Return")}
              {head("weight", "Weight")}
              <th className="px-5 py-2 text-right font-medium uppercase tracking-wider">1M</th>
            </tr></thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.symbol} onClick={() => open(r.symbol)} className="cursor-pointer border-b border-slate-50 last:border-0 hover:bg-slate-50">
                  <td className="py-3 pl-5 pr-3">
                    <p className="flex items-center gap-1.5 font-semibold text-slate-900">{r.symbol}<SizeTag symbol={r.symbol} />{r.targetWeight > 0 && <span className="pill pill-brand !px-1.5 !py-0 text-[10px]">Pick</span>}</p>
                    <p className="text-[11px] text-slate-500">{r.name !== r.symbol ? `${r.name} · ` : ""}{r.sector}</p>
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-700">{r.quantity}<p className="text-[11px] text-slate-400">{r.avgPrice !== null ? inr(r.avgPrice, 2) : "—"}</p></td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-900">{inr(r.close, 2)}</td>
                  <td className="px-3 py-3 text-right"><Change value={r.dayPct} /></td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-900">{inr(r.value)}</td>
                  <td className={`px-3 py-3 text-right font-semibold tabular-nums ${toneClass(r.pnl)}`}>{r.pnl === null ? "—" : `${r.pnl >= 0 ? "+" : "−"}${inr(Math.abs(r.pnl))}`}</td>
                  <td className="px-3 py-3 text-right"><Change value={r.pnlPct} digits={1} chip /></td>
                  <td className="px-3 py-3 text-right">
                    <span className={`tabular-nums ${r.weight > limits.holding ? "font-semibold text-amber-700" : "text-slate-700"}`}>{(r.weight * 100).toFixed(1)}%</span>
                    <div className="ml-auto mt-1 h-1 w-16 overflow-hidden rounded-full bg-slate-100"><div className={r.weight > limits.holding ? "h-full bg-amber-500" : "h-full bg-brand-500"} style={{ width: `${Math.min(100, (r.weight / (limits.holding * 2)) * 100)}%` }} /></div>
                  </td>
                  <td className="py-3 pl-3 pr-5 text-right"><Sparkline values={r.spark} width={72} height={22} className="ml-auto" /></td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="border-t border-slate-200 bg-slate-50/60 text-sm font-semibold">
              <td className="py-3 pl-5 pr-3 text-slate-700">Total</td><td /><td />
              <td className="px-3 py-3 text-right">{dayPnl !== null && <span className={toneClass(dayPnl)}>{dayPnl >= 0 ? "+" : "−"}{inr(Math.abs(dayPnl))}</span>}</td>
              <td className="px-3 py-3 text-right tabular-nums text-slate-900">{inr(current)}</td>
              <td className={`px-3 py-3 text-right tabular-nums ${toneClass(totalPnl)}`}>{totalPnl === null ? "—" : `${totalPnl >= 0 ? "+" : "−"}${inr(Math.abs(totalPnl))}`}</td>
              <td className="px-3 py-3 text-right"><Change value={invested ? (totalPnl ?? 0) / invested : null} digits={1} chip /></td>
              <td className="px-3 py-3 text-right tabular-nums text-slate-700">{account ? ((current / account) * 100).toFixed(1) : "0"}%</td><td />
            </tr></tfoot>
          </table>
        </div>
      </Panel>

      {/* Model comparison */}
      <Panel title="You vs the model" subtitle={research ? `Your weight compared with the ${research.modelMonth} model target for each holding` : undefined}
        right={onNavigate && <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline" onClick={() => onNavigate("trade-plan")}>Rebalance in My Plan <ChevronRight size={13} /></button>}>
        <div className="grid gap-x-8 gap-y-3 md:grid-cols-2">
          {[...withWeight].sort((a, b) => Math.abs(b.weight - b.targetWeight) - Math.abs(a.weight - a.targetWeight)).map((r) => {
            const gap = r.weight - r.targetWeight;
            const scale = Math.max(0.1, ...withWeight.map((x) => Math.max(x.weight, x.targetWeight)));
            return (
              <div key={r.symbol} className="text-sm">
                <div className="flex items-baseline justify-between">
                  <button className="font-semibold text-slate-900 hover:underline" onClick={() => open(r.symbol)}>{r.symbol}</button>
                  <span className="text-xs text-slate-500">{(r.weight * 100).toFixed(1)}% vs {r.targetWeight > 0 ? `${(r.targetWeight * 100).toFixed(1)}%` : "not picked"}
                    <span className={`ml-2 font-semibold ${Math.abs(gap) < 0.01 ? "text-slate-500" : gap > 0 ? "text-amber-700" : "text-brand-700"}`}>{Math.abs(gap) < 0.01 ? "on target" : gap > 0 ? `${(gap * 100).toFixed(1)} pts over` : `${(-gap * 100).toFixed(1)} pts under`}</span></span>
                </div>
                <div className="relative mt-1.5 h-2 rounded-full bg-slate-100">
                  <div className="absolute inset-y-0 left-0 rounded-full bg-brand-500" style={{ width: `${(r.weight / scale) * 100}%` }} />
                  {r.targetWeight > 0 && <div className="absolute -inset-y-0.5 w-0.5 bg-slate-900" style={{ left: `${(r.targetWeight / scale) * 100}%` }} title="Model target" />}
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-4 text-[11px] text-slate-400">Blue bar: your weight · black tick: model target. Not being picked is not a reason to sell on its own.</p>
      </Panel>

      <details className="surface-card group">
        <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4">
          <span><span className="text-[15px] font-semibold text-slate-900">Model research on your holdings</span><span className="ml-2 text-xs text-slate-500">valuation, sector limits and exploratory analysis</span></span>
          <ArrowUpRight size={16} className="text-slate-400 transition-transform group-open:rotate-90" />
        </summary>
        <div className="space-y-5 border-t border-slate-100 p-5">
          <HistoricalPortfolioResearch holdings={holdings} cash={cash} preference={experience?.riskPreference} onStock={onNavigate ? (symbol) => onNavigate("stock-inspector", symbol) : undefined} />
        </div>
      </details>
    </div>
  );
}

function Stat({ label, value, detail }: { label: string; value: React.ReactNode; detail?: string }) {
  return (
    <div className="p-5">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{value}</p>
      {detail && <p className="mt-0.5 text-xs text-slate-500">{detail}</p>}
    </div>
  );
}
