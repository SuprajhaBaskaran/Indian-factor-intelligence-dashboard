import { monthlyPriceResearch } from "@/lib/monthlyPriceResearch";
import { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Briefcase, ChevronRight, Layers, ListOrdered, Search, Sparkles, Star } from "lucide-react";
import { Card, Metric, SignalBadge, Table } from "@/components/UI";
import { TermTooltip } from "@/components/TermTooltip";
import { StockComparison } from "@/components/StockComparison";
import { SizeTag } from "@/components/Pro";
import { formatPercent, getNifty500DataAudit, getRecommendationUniverses, getSignalEvents, getDailyStockPrices, getStockPrices, getMonthlyPriceCoverage, getStocks, getFactorBaskets, loadFactorBasketHistory, getUniverseExtension, loadUniverseExtension } from "@/lib/data";
import { formatCurrency } from "@/lib/product";
import { buildHoldingsResearch } from "@/lib/holdingsResearch";
import { useUserData } from "@/lib/userData";
import type { StockPricePoint, StockSignalEvent } from "@/types";

type StockSearchRow = {
  symbol: string;
  name: string;
  rawSymbol?: string;
  isin?: string;
  sector: string;
  hasPriceData: boolean;
};

type ListTab = "picks" | "holdings" | "lm250" | "nifty500" | "all";

const pct = (n: number | null | undefined, digits = 1) => n == null || !Number.isFinite(n) ? "—" : `${n > 0 ? "+" : ""}${(n * 100).toFixed(digits)}%`;
const tone = (n: number | null | undefined) => n == null ? "text-slate-500" : n > 0 ? "text-gain" : n < 0 ? "text-loss" : "text-slate-600";
const day = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const monthName = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });

export function StockInspectorPage() {
  const historical = import.meta.env.VITE_HISTORICAL_PRESENTATION === "1";
  const userData = useUserData();
  const [holdings, setHoldings] = useState<{ symbol: string; quantity: number; avgPrice?: number }[]>([]);
  const [holdingsError, setHoldingsError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    userData.getPortfolioState().then(({ holdings: h }) => { if (!cancelled) setHoldings(h.filter((x) => x.quantity > 0)); })
      .catch(() => { if (!cancelled) setHoldingsError(true); });
    return () => { cancelled = true; };
  }, [userData]);

  const priceCoverage = getMonthlyPriceCoverage();
  const stockNames = getStocks();
  const tracked = useMemo(() => new Set(stockNames.map((s) => s.symbol)), [stockNames]);
  const nifty500Audit = getNifty500DataAudit();
  const recommendationUniverses = getRecommendationUniverses();
  const nifty500Rows = useMemo(() => nifty500Audit?.rows || [], [nifty500Audit]);
  // LargeMidcap 250 stocks outside the model universe: prices only, loaded on demand.
  const [ext, setExt] = useState(getUniverseExtension());
  useEffect(() => { let live = true; void loadUniverseExtension().then((x) => { if (live) setExt(x); }); return () => { live = false; }; }, []);
  const extSymbols = useMemo(() => new Set((ext?.stocks ?? []).map((s) => s.symbol)), [ext]);
  const lmStocks = useMemo(() => (ext?.stocks ?? []).filter((s) => s.lm250), [ext]);
  const lmSymbols = useMemo(() => new Set(lmStocks.map((s) => s.symbol)), [lmStocks]);
  const extStats = useMemo(() => {
    if (!ext) return new Map<string, NonNullable<ReturnType<typeof buildHoldingsResearch>>["stocks"][number]>();
    const industry = new Map(ext.stocks.map((s) => [s.symbol, s.industry]));
    const research = buildHoldingsResearch(ext.stocks.map((s) => ({ symbol: s.symbol, quantity: 1 })));
    return new Map((research?.stocks ?? []).map((s) => [s.symbol, { ...s, sector: industry.get(s.symbol) ?? s.sector }]));
  }, [ext]);

  // Searchable list: tracked Nifty 200 names plus the wider Nifty 500 list.
  const { bySymbol, searchableStocks } = useMemo(() => {
    const map = new Map<string, StockSearchRow>(stockNames.map((stock) => [stock.symbol, { ...stock, hasPriceData: priceCoverage.has(stock.symbol.replace(/-/g, "")) }]));
    for (const member of nifty500Rows) {
      const existing = map.get(member.symbol);
      map.set(member.symbol, {
        symbol: member.symbol, rawSymbol: member.rawSymbol, isin: member.isin,
        name: member.companyName || existing?.name || member.symbol,
        sector: existing?.sector ?? member.industry,
        hasPriceData: priceCoverage.has(member.symbol),
      });
    }
    for (const s of ext?.stocks ?? []) {
      const existing = map.get(s.symbol);
      map.set(s.symbol, { ...existing, symbol: s.symbol, name: existing?.name && existing.name !== s.symbol ? existing.name : s.name, sector: existing?.sector ?? s.industry, hasPriceData: true });
    }
    return { bySymbol: map, searchableStocks: [...map.values()].sort((a, b) => a.symbol.localeCompare(b.symbol)) };
  }, [stockNames, nifty500Rows, priceCoverage, ext]);

  // Dated daily statistics for every tracked stock, plus the user's holdings.
  const universe = useMemo(() => buildHoldingsResearch(stockNames.map((s) => ({ symbol: s.symbol, quantity: 1 }))), [stockNames]);
  const stats = useMemo(() => new Map((universe?.stocks ?? []).map((s) => [s.symbol, s])), [universe]);
  const mine = useMemo(() => buildHoldingsResearch(holdings), [holdings]);
  const heldMap = useMemo(() => new Map((mine?.stocks ?? []).map((s) => [s.symbol, s])), [mine]);
  const picks = useMemo(() => [...stats.values()].filter((s) => s.targetWeight > 0).sort((a, b) => b.targetWeight - a.targetWeight), [stats]);
  const volRank = useMemo(() => {
    const sorted = [...stats.values()].map((s) => s.volatility).sort((a, b) => a - b);
    return (v: number) => sorted.length ? sorted.filter((x) => x < v).length / sorted.length : 0.5;
  }, [stats]);

  const [symbol, setSymbol] = useState(() => new URLSearchParams(window.location.search).get("symbol") ?? (historical ? "RELIANCE" : ""));
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<ListTab>("picks");
  useEffect(() => { if (!symbol && (mine?.stocks.length || picks.length)) setSymbol(mine?.stocks[0]?.symbol ?? picks[0].symbol); }, [symbol, mine, picks]);
  useEffect(() => { if (holdings.length) setTab((t) => t === "picks" ? "holdings" : t); }, [holdings.length]);

  const choose = (next: string) => {
    setSymbol(next); setSearch("");
    const url = new URL(window.location.href); url.searchParams.set("symbol", next); window.history.replaceState(window.history.state, "", url);
  };

  const inputSymbol = symbol.trim().toUpperCase();
  const discoveryRow = nifty500Rows.find((item) => [item.symbol, item.rawSymbol, item.isin].includes(inputSymbol));
  const normalized = discoveryRow?.symbol ?? inputSymbol;
  const query = search.trim().toLowerCase();
  const searchFields = (stock: StockSearchRow) => [stock.symbol, stock.rawSymbol, stock.isin, stock.name, stock.sector].map((field) => field?.toLowerCase() ?? "");
  const exactMatch = (stock: StockSearchRow) => searchFields(stock).includes(query);
  const searchResults = query
    ? searchableStocks.filter((stock) => searchFields(stock).some((field) => field.includes(query))).sort((a, b) => Number(exactMatch(b)) - Number(exactMatch(a))).slice(0, 40)
    : [];

  const n500 = recommendationUniverses?.universes.nifty500 ?? null;
  const n500Rows = n500?.rows.slice(0, 100) ?? [];
  const selectedCandidate = n500?.rows.find((item) => item.symbol === normalized);
  const selected = bySymbol.get(normalized);
  const stat = stats.get(normalized) ?? extStats.get(normalized) ?? null;
  const isExt = extSymbols.has(normalized) && !tracked.has(normalized);
  const isLm = isExt && lmSymbols.has(normalized);
  const held = heldMap.get(normalized) ?? null;
  const signals = useMemo(() => getSignalEvents(normalized).slice(-20).reverse(), [normalized]);
  const prices = getStockPrices(normalized);
  const monthly = monthlyPriceResearch(normalized);
  const daily = getDailyStockPrices(normalized).filter((p) => Number.isFinite(p.close) && p.close > 0).sort((a, b) => a.session_date.localeCompare(b.session_date));
  const last = daily.at(-1);
  const prev = daily.at(-2);
  const dayMove = last && prev ? last.close / prev.close - 1 : null;
  const week = daily.length > 5 ? daily[daily.length - 1].close / daily[daily.length - 6].close - 1 : null;
  const avg20 = daily.length >= 20 ? daily.slice(-20).reduce((s, p) => s + p.close, 0) / 20 : null;
  const hasMonthly = prices.some((p) => Number(p.close ?? NaN) > 0);
  const [chartMode, setChartMode] = useState<"daily" | "monthly">("daily");
  const effectiveChart = chartMode === "daily" && daily.length > 2 ? "daily" : hasMonthly ? "monthly" : "daily";

  const [showResearchRank, setShowResearchRank] = useState(false);
  const [factorLoad, setFactorLoad] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const archivedFactors = factorLoad === "ready" ? getFactorBaskets().filter((row) => row.symbol === normalized) : [];
  const factorMonth = archivedFactors.map((row) => row.month).sort().at(-1);
  const researchRank = useMemo(() => {
    if (!showResearchRank) return null;
    const histories = nifty500Rows.flatMap((member) => { const analysis = monthlyPriceResearch(member.symbol); return analysis ? [{ symbol: member.symbol, ...analysis }] : []; });
    const end = histories.map((row) => row.end).sort().at(-1);
    const rows = histories.filter((row) => row.end === end).sort((a, b) => b.momentum - a.momentum || a.symbol.localeCompare(b.symbol));
    return { end, rows };
  }, [showResearchRank, nifty500Rows]);

  const modelMonth = universe?.modelMonth ?? "";
  const riskBand = stat ? volRank(stat.volatility) : null;
  const riskLabel = riskBand === null ? null : riskBand < 0.35 ? { text: "Steadier than most", tone: "pill-gain", fits: "Careful, Balanced and Growth" } : riskBand < 0.75 ? { text: "Average swings", tone: "pill-neutral", fits: "Balanced and Growth" } : { text: "Bigger swings", tone: "pill-warn", fits: "Growth" };
  const sectorPeers = stat ? picks.filter((p) => p.sector === stat.sector && p.symbol !== normalized).slice(0, 4) : [];
  const steadierPeers = stat && stat.targetWeight === 0 ? picks.filter((p) => p.sector === stat.sector).slice(0, 4) : sectorPeers;

  const verdict = isLm
    ? { title: "Nifty LargeMidcap 250 · not in the model yet", body: `One of the ${lmStocks.length} LargeMidcap 250 stocks added for research beyond the Nifty 200. Its prices and risk come from NSE's price archives, but the model cannot score it until its quarterly results history is loaded, so it cannot appear in picks or My Plan yet.`, tone: "border-sky-200 bg-sky-50/70" }
    : isExt && !selectedCandidate
    ? { title: "Nifty 500 · outside the model universe", body: "Its prices and risk come from NSE's price archives. The model only scores the Nifty 200, so it is not a pick and cannot appear in My Plan; use it for research and comparison.", tone: "border-slate-200 bg-slate-50" }
    : !stat && !monthly && !selectedCandidate
    ? { title: "Not enough price data", body: "This stock is on the exchange list but there is not enough price history here to analyse it.", tone: "border-slate-200 bg-slate-50" }
    : stat && stat.targetWeight > 0
      ? { title: `In the ${monthName(modelMonth)} model picks`, body: `The model holds it at ${formatPercent(stat.targetWeight, 1)} of the portfolio for its ${stat.factors.join(" + ") || "factor"} score${stat.factors.length > 1 ? "s" : ""}. ${riskLabel ? `Its daily swings are ${riskLabel.text.toLowerCase()}, so it suits the ${riskLabel.fits} risk level${riskLabel.fits.includes(",") || riskLabel.fits.includes("and") ? "s" : ""}.` : ""}`, tone: "border-emerald-200 bg-emerald-50/70" }
      : selectedCandidate
        ? { title: `Not in the model picks · Nifty 500 rank #${selectedCandidate.rank}`, body: `It is not in this month's picks. A separate price-only ranking of the Nifty 500 lists it as "${selectedCandidate.recommendation}" with a 12-month move of ${pct(selectedCandidate.ret12m ?? null)}${selectedCandidate.latestMonth ? ` as of ${monthName(selectedCandidate.latestMonth)}` : ""} (the tiles below use the latest prices). Treat that as a lead to research, not a buy signal.`, tone: "border-amber-200 bg-amber-50/70" }
        : { title: "Not in this month's model picks", body: held ? "You hold it, but the model does not currently pick it. That alone is not a reason to sell; review it at your next monthly rebalance." : "The model has not picked it this month. You can still study its prices below or compare it with a stock that is picked.", tone: "border-slate-200 bg-slate-50" };

  const listRows: { symbol: string; name?: string; sector?: string; right: React.ReactNode; badge?: React.ReactNode }[] =
    query ? searchResults.map((s) => ({ symbol: s.symbol, name: s.name, sector: s.sector, right: stats.get(s.symbol) ? <Move v={stats.get(s.symbol)!.priceChange} /> : <span className="text-[11px] text-slate-400">{s.hasPriceData ? "monthly" : "limited"}</span> }))
    : tab === "picks" ? picks.map((s) => ({ symbol: s.symbol, name: bySymbol.get(s.symbol)?.name, sector: s.sector, right: <span className="text-xs font-semibold tabular-nums text-slate-700">{formatPercent(s.targetWeight, 1)}</span>, badge: heldMap.has(s.symbol) ? <Briefcase size={11} className="text-brand-600" /> : undefined }))
    : tab === "holdings" ? (mine?.stocks ?? []).map((s) => ({ symbol: s.symbol, name: bySymbol.get(s.symbol)?.name, sector: s.sector, right: <Move v={s.priceChange} />, badge: s.targetWeight > 0 ? <Star size={11} className="text-emerald-600" /> : undefined }))
    : tab === "lm250" ? lmStocks.map((s) => ({ symbol: s.symbol, name: s.name, sector: s.industry, right: extStats.get(s.symbol) ? <Move v={extStats.get(s.symbol)!.priceChange} /> : <span className="text-[11px] text-slate-400">monthly</span> }))
    : tab === "nifty500" ? n500Rows.map((r) => ({ symbol: r.symbol, name: r.name, sector: r.sector, right: <span className={`text-[11px] font-semibold ${r.recommendation === "AI candidate" ? "text-emerald-700" : "text-amber-700"}`}>#{r.rank}</span> }))
    : searchableStocks.map((s) => ({ symbol: s.symbol, name: s.name, sector: s.sector, right: stats.get(s.symbol) ? <Move v={stats.get(s.symbol)!.priceChange} /> : <span className="text-[11px] text-slate-400">{s.hasPriceData ? "monthly" : "limited"}</span> }));

  const tabs: { id: ListTab; label: string; icon: typeof Sparkles; count: number }[] = [
    { id: "picks", label: "Model picks", icon: Sparkles, count: picks.length },
    ...(holdings.length ? [{ id: "holdings" as const, label: "My stocks", icon: Briefcase, count: mine?.stocks.length ?? holdings.length }] : []),
    ...(lmStocks.length ? [{ id: "lm250" as const, label: "LargeMidcap 250", icon: Layers, count: lmStocks.length }] : []),
    { id: "nifty500", label: "Nifty 500 ranked", icon: ListOrdered, count: n500Rows.length },
    { id: "all", label: "All", icon: Search, count: searchableStocks.length },
  ];

  return (
    <div className="mx-auto w-full max-w-[1500px] space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Stocks</h2>
          <p className="mt-1 text-sm text-slate-500">Browse this month's model picks, your own stocks or any Nifty 500 name, then see the price, the risk and what the model thinks.</p>
        </div>
        {universe && <p className="text-xs text-slate-500">Prices to {day(universe.last)} · picks for {monthName(modelMonth)}</p>}
      </div>

      <div role="note" aria-label="Stock universes" className={`surface-card grid gap-3 p-4 text-sm ${ext?.stocks.length ? "lg:grid-cols-3" : "md:grid-cols-2"}`}>
        <div className="flex gap-3">
          <span className="pill pill-brand h-fit shrink-0">Nifty 200</span>
          <p className="text-slate-600"><span className="font-semibold text-slate-900">Model picks and My Plan use the Nifty 200.</span> The full factor model (value, quality, momentum, low volatility) scores the {stockNames.length} tracked Nifty 200 stocks and picks {picks.length} for {monthName(modelMonth) || "this month"}. Tags show company size: <SizeTag symbol="RELIANCE" /> and<span className="rounded bg-sky-50 px-1.5 py-px text-[10px] font-semibold text-sky-700 ring-1 ring-inset ring-sky-200">Top 100</span> are large companies, <span className="rounded bg-amber-50 px-1.5 py-px text-[10px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">Mid</span> are mid-sized. In My Plan you can limit picks to the biggest 50 or 100.</p>
        </div>
        {ext?.stocks.length ? <div className="flex gap-3">
          <span className="pill pill-brand h-fit shrink-0">LM 250</span>
          <p className="text-slate-600"><span className="font-semibold text-slate-900">Nifty LargeMidcap 250: prices now, model next.</span> {lmStocks.length} more large and mid-sized companies from NSE's LargeMidcap 250 list, with prices and risk. They join the model once their quarterly results history is loaded.</p>
        </div> : null}
        <div className="flex gap-3">
          <span className="pill pill-neutral h-fit shrink-0">Nifty 500</span>
          <p className="text-slate-600"><span className="font-semibold text-slate-900">Nifty 500 is for discovery only.</span> The {n500Rows.length} names under "Nifty 500 ranked" use a simpler price-only ranking (momentum, volatility, drawdown). They are leads to research, not model picks.{ext ? ` Every Nifty 500 stock now has NSE prices and risk figures you can open.` : ""}</p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        {/* Screener list */}
        <aside className="surface-card flex max-h-[calc(100vh-8rem)] flex-col overflow-hidden lg:sticky lg:top-20">
          <div className="border-b border-slate-100 p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input role="combobox" aria-expanded={searchResults.length > 0} aria-controls="stock-search-options"
                value={search} onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter" && searchResults[0]) { event.preventDefault(); choose(searchResults[0].symbol); } }}
                className="w-full rounded-md border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm outline-none focus:border-brand-400 focus:bg-white focus:ring-2 focus:ring-brand-100"
                aria-label="Search stocks by name, symbol or ISIN" placeholder="Search name, symbol or ISIN" />
            </div>
            {!query && <div role="tablist" aria-label="Stock lists" className="mt-2.5 flex flex-wrap gap-1">
              {tabs.map(({ id, label, icon: Icon, count }) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition-colors ${tab === id ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                  <Icon size={12} />{label}<span className="opacity-60">{count}</span>
                </button>
              ))}
            </div>}
            {query && <p className="mt-2 text-xs text-slate-500">{searchResults.length ? `${searchResults.length} matches · Enter opens the first` : "No stock matches that search."}</p>}
          </div>
          <div id="stock-search-options" role="listbox" className="min-h-0 flex-1 overflow-y-auto">
            {listRows.map((r) => (
              <button key={r.symbol} type="button" role="option" aria-selected={normalized === r.symbol} onClick={() => choose(r.symbol)}
                className={`flex w-full items-center gap-3 border-l-2 px-3 py-2 text-left transition-colors ${normalized === r.symbol ? "border-brand-600 bg-brand-50/70" : "border-transparent hover:bg-slate-50"}`}>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">{r.symbol}{r.badge}{tracked.has(r.symbol) ? <SizeTag symbol={r.symbol} /> : lmSymbols.has(r.symbol) ? <span className="rounded bg-sky-50 px-1.5 py-px text-[10px] font-semibold text-sky-700 ring-1 ring-inset ring-sky-200">LM 250</span> : extSymbols.has(r.symbol) && <span className="rounded bg-slate-100 px-1.5 py-px text-[10px] font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">N500</span>}</p>
                  <p className="truncate text-[11px] text-slate-500">{r.name && r.name !== r.symbol ? `${r.name} · ` : ""}{r.sector || "—"}</p>
                </div>
                {r.right}
              </button>
            ))}
            {!query && tab === "nifty500" && n500?.validationNote && <p className="border-t border-slate-100 p-3 text-[11px] leading-4 text-slate-500">{n500.validationNote}</p>}
          </div>
          {holdingsError && <p className="border-t border-slate-100 p-3 text-xs text-amber-700">Your saved stocks could not be loaded, so My stocks is hidden.</p>}
        </aside>

        {/* Detail */}
        <div className="min-w-0 space-y-5">
          {!normalized ? <Card title="Pick a stock"><p className="text-sm text-slate-600">Choose a stock from the list or search for one.</p></Card> : <>
          <section className="surface-card overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-4 p-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-2xl font-semibold tracking-tight text-slate-900">{normalized}</h3>
                  {tracked.has(normalized) ? <SizeTag symbol={normalized} className="text-[11px]" /> : isLm ? <span className="pill pill-brand">LargeMidcap 250 · research only</span> : <span className="pill pill-neutral">Nifty 500 · research only</span>}
                  {stat && stat.targetWeight > 0 && <span className="pill pill-gain">In model picks</span>}
                  {held && <span className="pill pill-brand">You hold {held.quantity}</span>}
                  {riskLabel && <span className={`pill ${riskLabel.tone}`}>{riskLabel.text}</span>}
                </div>
                <p className="mt-1 text-sm text-slate-500">{[selected?.name !== normalized ? selected?.name : null, selected?.sector || discoveryRow?.industry].filter(Boolean).join(" · ") || "Not in the loaded stock list"}</p>
              </div>
              <div className="text-right">
                <p className="text-3xl font-semibold tabular-nums tracking-tight text-slate-900">{last ? formatCurrency(last.close) : monthly ? formatCurrency(prices.filter((p) => Number(p.close) > 0).at(-1)?.close ?? 0) : selectedCandidate?.latestClose ? formatCurrency(selectedCandidate.latestClose) : "—"}</p>
                {last ? <p className={`mt-0.5 flex items-center justify-end gap-1 text-sm font-semibold ${tone(dayMove)}`}>
                  {dayMove !== null && (dayMove >= 0 ? <ArrowUpRight size={15} /> : <ArrowDownRight size={15} />)}{pct(dayMove, 2)} <span className="font-normal text-slate-400">on {day(last.session_date)}</span>
                </p> : monthly ? <p className="mt-0.5 text-xs text-slate-500">Monthly close, {monthly.end}</p> : selectedCandidate?.latestMonth && <p className="mt-0.5 text-xs text-slate-500">Monthly close, {selectedCandidate.latestMonth}</p>}
              </div>
            </div>
            <div className={`mx-5 mb-5 rounded-md border p-3.5 ${verdict.tone}`}>
              <p className="text-sm font-semibold text-slate-900">{verdict.title}</p>
              <p className="mt-0.5 text-sm leading-6 text-slate-700">{verdict.body}</p>
            </div>
            {!stat && !monthly && selectedCandidate ? <dl className="grid gap-3 border-t border-slate-100 p-5 sm:grid-cols-2 xl:grid-cols-4">
              <Metric label="1 month" value={<span className={tone(selectedCandidate.ret1m)}>{pct(selectedCandidate.ret1m)}</span>} detail="monthly closes" />
              <Metric label="3 months" value={<span className={tone(selectedCandidate.ret3m)}>{pct(selectedCandidate.ret3m)}</span>} />
              <Metric label="12 months" value={<span className={tone(selectedCandidate.ret12m)}>{pct(selectedCandidate.ret12m)}</span>} />
              <Metric label="Worst fall (12 months)" value={selectedCandidate.drawdown12m != null ? formatPercent(selectedCandidate.drawdown12m, 1) : "—"} detail={selectedCandidate.vol12m != null ? `yearly swing ${formatPercent(selectedCandidate.vol12m, 1)}` : undefined} />
            </dl> : stat || monthly ? <dl className="grid gap-3 border-t border-slate-100 p-5 sm:grid-cols-2 xl:grid-cols-4">
              <Metric label="1 week" value={<span className={tone(week)}>{pct(week)}</span>} detail="last 5 sessions" />
              <Metric label="1 month" value={<span className={tone(stat?.priceChange)}>{pct(stat?.priceChange)}</span>} detail={stat && universe?.universeMove != null ? `average stock ${pct(universe.universeMove)}` : "21 sessions"} />
              <Metric label="12 months" value={<span className={tone(monthly?.change)}>{pct(monthly?.change)}</span>} detail={monthly ? `${monthly.start} to ${monthly.end}` : "monthly closes"} />
              <Metric label="1-month range" value={stat ? `${formatCurrency(stat.low)} – ${formatCurrency(stat.high)}` : "—"} detail={avg20 && last ? `${last.close >= avg20 ? "above" : "below"} its 20-day average of ${formatCurrency(avg20)}` : undefined} />
              <Metric label="Daily swing" value={stat ? formatPercent(stat.volatility, 2) : "—"} detail={riskBand !== null ? `steadier than ${Math.round((1 - riskBand) * 100)}% of tracked stocks` : "typical move per session"} />
              <Metric label="Worst fall (1 month)" value={<span className={stat && stat.drawdown <= -0.05 ? "text-loss" : ""}>{stat ? formatPercent(stat.drawdown, 1) : "—"}</span>} detail="peak to trough" />
              <Metric label="Model weight" value={stat && stat.targetWeight > 0 ? formatPercent(stat.targetWeight, 2) : "Not picked"} detail={stat?.factors.length ? stat.factors.join(" + ") : `${monthName(modelMonth || "2026-01")} picks`} />
              <Metric label="Worst fall (12 months)" value={monthly ? formatPercent(monthly.drawdown, 1) : "—"} detail={monthly ? `monthly swing ${formatPercent(monthly.volatility, 1)}` : undefined} />
            </dl> : null}
            {held && <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-slate-100 bg-slate-50/60 px-5 py-3 text-sm">
              <span className="font-semibold text-slate-900">Your position</span>
              <span className="text-slate-600">{held.quantity} shares{held.avgPrice ? ` at ${formatCurrency(held.avgPrice)}` : ""}</span>
              <span className="text-slate-600">Worth {formatCurrency(held.value)}</span>
              {held.acquisition !== null && <span className={`font-semibold ${tone(held.value - held.acquisition)}`}>{held.value >= held.acquisition ? "+" : "−"}{formatCurrency(Math.abs(held.value - held.acquisition))} ({pct(held.value / held.acquisition - 1)})</span>}
            </div>}
          </section>

          <Card title="Price chart" subtitle={effectiveChart === "daily" && daily.length ? `Daily closes, ${day(daily[0].session_date)} to ${day(daily.at(-1)!.session_date)}` : "Monthly closes with model buy and sell markers"}
            action={daily.length > 2 && hasMonthly ? <div role="tablist" className="inline-flex rounded-md border border-slate-200 p-0.5 text-xs font-semibold">
              {(["daily", "monthly"] as const).map((m) => <button key={m} type="button" role="tab" aria-selected={effectiveChart === m} onClick={() => setChartMode(m)} className={`rounded px-2.5 py-1 ${effectiveChart === m ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50"}`}>{m === "daily" ? "Daily" : "Monthly + signals"}</button>)}
            </div> : undefined}>
            {effectiveChart === "daily" && daily.length > 2 ? <DailyChart points={daily.map((p) => ({ date: p.session_date, close: p.close }))} />
              : hasMonthly ? <ModelSignalChart symbol={normalized} prices={prices} signals={signals} />
              : <p className="rounded-md bg-slate-50 p-4 text-sm text-slate-600">Daily prices are tracked for Nifty 200 stocks. {normalized} is outside that list, so only its monthly summary is shown above.</p>}
          </Card>

          {(steadierPeers.length > 0) && <Card title={stat && stat.targetWeight > 0 ? `Other ${stat.sector} picks` : `${stat?.sector ?? "Sector"} stocks the model does pick`} subtitle="Click one to open it, or compare two stocks side by side below">
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {steadierPeers.map((p) => (
                <button key={p.symbol} type="button" onClick={() => choose(p.symbol)} className="group rounded-md border border-slate-200 p-3 text-left transition-colors hover:border-brand-300 hover:bg-brand-50/40">
                  <div className="flex items-center justify-between"><span className="text-sm font-semibold text-slate-900">{p.symbol}</span><ChevronRight size={14} className="text-slate-300 group-hover:text-brand-600" /></div>
                  <p className="mt-1 text-xs text-slate-500">Weight {formatPercent(p.targetWeight, 1)} · <span className={tone(p.priceChange)}>{pct(p.priceChange)}</span> 1M</p>
                  <p className="text-xs text-slate-500">Daily swing {formatPercent(p.volatility, 2)}</p>
                </button>
              ))}
            </div>
          </Card>}

          {daily.length > 0 && <Card title="Recent sessions" subtitle="Last 10 trading days">
            <Table maxHeight="none" columns={[{ key: "d", label: "Date" }, { key: "o", label: "Open", align: "right" }, { key: "h", label: "High", align: "right" }, { key: "l", label: "Low", align: "right" }, { key: "c", label: "Close", align: "right" }, { key: "ch", label: "Change", align: "right" }, { key: "v", label: "Volume", align: "right" }]}
              data={daily.slice(-10).reverse().map((p, i, arr) => {
                const before = arr[i + 1] ?? daily[daily.length - 11];
                const change = before ? p.close / before.close - 1 : null;
                return { d: day(p.session_date), o: p.open.toLocaleString("en-IN"), h: p.high.toLocaleString("en-IN"), l: p.low.toLocaleString("en-IN"), c: <span className="font-semibold">{p.close.toLocaleString("en-IN")}</span>, ch: <span className={tone(change)}>{pct(change, 2)}</span>, v: p.volume.toLocaleString("en-IN") };
              })} />
          </Card>}

          {!historical && <StockComparison key={normalized} initialSymbol={normalized} embedded />}

          <details className="surface-card group">
            <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-sm font-semibold text-slate-900">
              More research: model signal history, factor scores and price rankings
              <ChevronRight size={16} className="text-slate-400 transition-transform group-open:rotate-90" />
            </summary>
            <div className="space-y-5 border-t border-slate-100 p-5">
              <div>
                <h4 className="mb-2 text-sm font-semibold text-slate-900">Model signal history</h4>
                <Table maxHeight="320px"
                  columns={[{ key: "month", label: "Month" }, { key: "signal", label: "Signal", align: "center" }, { key: "price", label: "Price", align: "right" }, { key: "old", label: "Prev weight", align: "right" }, { key: "new", label: "New weight", align: "right" }, { key: "factor", label: "Factor" }]}
                  data={signals.map((signal) => ({ month: signal.month, signal: <SignalBadge signal={signal.signal_type} />, price: formatCurrency(signal.signal_price), old: formatPercent(signal.old_weight, 2), new: formatPercent(signal.new_weight, 2), factor: signal.primary_factor }))}
                  emptyMessage="The model has never bought or sold this stock in its monthly history." />
              </div>
              {discoveryRow?.hasFactorBasketHistory && <div>
                <h4 className="mb-2 text-sm font-semibold text-slate-900">Archived factor scores</h4>
                {factorLoad !== "ready" && <button type="button" className="btn-ghost" disabled={factorLoad === "loading"} onClick={() => { setFactorLoad("loading"); void loadFactorBasketHistory().then(() => setFactorLoad("ready"), () => setFactorLoad("error")); }}>{factorLoad === "loading" ? "Loading scores…" : "Load archived factor scores"}</button>}
                {factorLoad === "error" && <p role="alert" className="mt-2 text-sm text-loss">Archived scores could not be loaded. Try again.</p>}
                {factorLoad === "ready" && (factorMonth ? <Table columns={[{ key: "factor", label: "Factor" }, { key: "month", label: "Month" }, { key: "score", label: "Score" }, { key: "rank", label: "Rank" }]}
                  data={archivedFactors.filter((row) => row.month === factorMonth).map((row) => ({ factor: row.factor_name, month: row.month, score: Number.isFinite(row.factor_score) ? row.factor_score.toFixed(3) : "—", rank: row.factor_rank ?? "—" }))} />
                  : <p className="text-sm text-slate-600">No archived factor scores for this stock.</p>)}
              </div>}
              {selectedCandidate && <div className="rounded-md border border-slate-200 p-3.5 text-sm">
                <p className="font-semibold text-slate-900">Nifty 500 price ranking · #{selectedCandidate.rank} {selectedCandidate.recommendation}</p>
                <p className="mt-1 text-slate-600">Score {(selectedCandidate.score ?? 0).toFixed(2)} · confidence {formatPercent(selectedCandidate.confidence, 0)} · 12-month move {pct(selectedCandidate.ret12m ?? null)} · yearly swing {formatPercent(selectedCandidate.vol12m, 1)}</p>
                {n500 && <p className="mt-1 text-xs text-slate-500">{n500.method}</p>}
              </div>}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-slate-900"><TermTooltip term="momentum">3-month price momentum ranking</TermTooltip></h4>
                  <button type="button" className="btn-ghost py-1.5" onClick={() => setShowResearchRank((value) => !value)}>{showResearchRank ? "Hide ranking" : "Calculate price-only ranking"}</button>
                </div>
                {researchRank && <div className="mt-3">
                  <p className="mb-2 text-xs text-slate-500">{researchRank.rows.length} stocks ranked{researchRank.end ? ` to ${researchRank.end}` : ""}. Raw closes can include splits and bonuses.</p>
                  {researchRank.rows.length > 0 && <Table maxHeight="300px" columns={[{ key: "rank", label: "Rank" }, { key: "symbol", label: "Stock" }, { key: "move", label: "3-month move", align: "right" }, { key: "vol", label: "Monthly swing", align: "right" }, { key: "drawdown", label: "Worst fall", align: "right" }]}
                    data={researchRank.rows.map((row, index) => ({ rank: index + 1, symbol: <button className="font-semibold text-brand-700 hover:underline" onClick={() => choose(row.symbol)}>{row.symbol}</button>, move: <span className={tone(row.momentum)}>{pct(row.momentum)}</span>, vol: formatPercent(row.volatility, 1), drawdown: formatPercent(row.drawdown, 1) }))} />}
                </div>}
              </div>
            </div>
          </details>
          </>}
        </div>
      </div>
    </div>
  );
}

function Move({ v }: { v: number }) {
  return <span className={`text-xs font-semibold tabular-nums ${tone(v)}`}>{pct(v)}</span>;
}

function DailyChart({ points }: { points: { date: string; close: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 1000, height = 300, pad = { top: 16, right: 56, bottom: 30, left: 12 };
  const w = width - pad.left - pad.right, h = height - pad.top - pad.bottom;
  const closes = points.map((p) => p.close);
  const min = Math.min(...closes), max = Math.max(...closes), range = max - min || 1;
  const lo = min - range * 0.08, hi = max + range * 0.08;
  const x = (i: number) => pad.left + (i / Math.max(1, points.length - 1)) * w;
  const y = (v: number) => pad.top + h - ((v - lo) / (hi - lo)) * h;
  const up = points[points.length - 1].close >= points[0].close;
  const stroke = up ? "#059669" : "#dc2626";
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.close).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points.length - 1)},${pad.top + h} L${x(0)},${pad.top + h} Z`;
  const ticks = Array.from({ length: 4 }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / 4);
  const labelEvery = Math.ceil(points.length / 6);
  const active = hover !== null ? points[hover] : null;
  return (
    <div className="relative">
      {active && <div className="pointer-events-none absolute left-2 top-0 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs shadow-card">
        <span className="font-semibold tabular-nums text-slate-900">{formatCurrency(active.close)}</span> <span className="text-slate-500">{day(active.date)}</span>
      </div>}
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * width; setHover(Math.max(0, Math.min(points.length - 1, Math.round(((px - pad.left) / w) * (points.length - 1))))); }}>
        <defs><linearGradient id="dailyFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={stroke} stopOpacity={0.18} /><stop offset="100%" stopColor={stroke} stopOpacity={0} /></linearGradient></defs>
        {ticks.map((t) => <g key={t}><line x1={pad.left} x2={pad.left + w} y1={y(t)} y2={y(t)} stroke="#eef2f6" /><text x={pad.left + w + 8} y={y(t) + 4} className="fill-slate-400 text-[11px]">{t.toFixed(t < 100 ? 1 : 0)}</text></g>)}
        <path d={area} fill="url(#dailyFill)" />
        <path d={line} fill="none" stroke={stroke} strokeWidth={2} strokeLinejoin="round" />
        {points.map((p, i) => (i % labelEvery === 0 || i === points.length - 1) && <text key={p.date} x={x(i)} y={height - 8} textAnchor={i === points.length - 1 ? "end" : "middle"} className="fill-slate-400 text-[11px]">{new Date(p.date + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</text>)}
        {hover !== null && <g><line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + h} stroke="#94a3b8" strokeDasharray="3,3" /><circle cx={x(hover)} cy={y(points[hover].close)} r={4} fill={stroke} stroke="#fff" strokeWidth={2} /></g>}
      </svg>
    </div>
  );
}

function ModelSignalChart({
  symbol,
  prices,
  signals,
  height = 360,
}: {
  symbol: string;
  prices: StockPricePoint[];
  signals: StockSignalEvent[];
  height?: number;
}) {
  const width = 1000;
  const pad = { top: 34, right: 74, bottom: 48, left: 64 };
  const chartW = width - pad.left - pad.right;
  const chartH = height - pad.top - pad.bottom;
  const priceRows = prices
    .map((price) => ({
      month: price.month.slice(0, 7),
      close: Number(price.close ?? NaN),
    }))
    .filter((price) => Number.isFinite(price.close) && price.close > 0);

  if (!priceRows.length) {
    return (
      <div className="flex min-h-[280px] items-center justify-center rounded-lg bg-slate-50 px-4 text-center text-sm leading-6 text-slate-500">
        Price history is not available for {symbol || "this stock"} in the local exchange file.
      </div>
    );
  }

  const monthIndex = new Map(priceRows.map((price, index) => [price.month, index]));
  const signalRows = signals
    .filter((signal) => monthIndex.has(signal.month.slice(0, 7)))
    .map((signal) => ({ ...signal, monthKey: signal.month.slice(0, 7) }));
  const allValues = [
    ...priceRows.map((price) => price.close),
    ...signalRows.map((signal) => Number(signal.signal_price || 0)).filter((value) => value > 0),
  ];
  const minY = Math.min(...allValues);
  const maxY = Math.max(...allValues);
  const yRange = maxY - minY || 1;
  const yPad = yRange * 0.16;
  const yMin = Math.max(0, minY - yPad);
  const yMax = maxY + yPad;
  const xStep = chartW / Math.max(1, priceRows.length - 1);
  const xForIndex = (index: number) => pad.left + index * xStep;
  const yForValue = (value: number) => pad.top + chartH - ((value - yMin) / (yMax - yMin)) * chartH;
  const points = priceRows.map((price, index) => `${xForIndex(index)},${yForValue(price.close)}`).join(" ");
  const yTicks = Array.from({ length: 5 }, (_, index) => yMin + ((yMax - yMin) * index) / 4);
  const xTickSkip = Math.max(1, Math.ceil(priceRows.length / 8));
  const firstMonth = priceRows[0]?.month ?? "";
  const lastMonth = priceRows[priceRows.length - 1]?.month ?? "";

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full min-w-[760px]" preserveAspectRatio="xMidYMid meet">
        <rect x={0} y={0} width={width} height={height} rx={10} fill="#ffffff" />
        <text x={pad.left} y={21} className="fill-slate-900 text-[15px] font-bold">{symbol} monthly close and model signals</text>
        <text x={width - pad.right} y={21} textAnchor="end" className="fill-slate-500 text-[12px]">{firstMonth} to {lastMonth}</text>
        <g transform={`translate(${pad.left + 230} 11)`}>
          <circle cx={0} cy={0} r={4} fill="#16a34a" />
          <text x={10} y={4} className="fill-slate-500 text-[11px]">Buy/Add</text>
          <circle cx={76} cy={0} r={4} fill="#dc2626" />
          <text x={86} y={4} className="fill-slate-500 text-[11px]">Reduce/Sell</text>
        </g>

        {yTicks.map((value, index) => {
          const y = yForValue(value);
          return (
            <g key={index}>
              <line x1={pad.left} y1={y} x2={pad.left + chartW} y2={y} stroke="#e2e8f0" strokeWidth={1} strokeDasharray="3,4" />
              <text x={pad.left - 10} y={y + 4} textAnchor="end" className="fill-slate-400 text-[10px]">{value.toFixed(0)}</text>
              <text x={pad.left + chartW + 10} y={y + 4} className="fill-slate-400 text-[10px]">{value.toFixed(0)}</text>
            </g>
          );
        })}

        {priceRows.map((price, index) => {
          if (index % xTickSkip !== 0 && index !== priceRows.length - 1) return null;
          const x = xForIndex(index);
          return <text key={price.month} x={x} y={pad.top + chartH + 28} textAnchor="middle" className="fill-slate-400 text-[10px]">{price.month}</text>;
        })}

        <polyline points={points} fill="none" stroke="#2563eb" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />

        {signalRows.map((signal, index) => {
          const priceIndex = monthIndex.get(signal.monthKey) ?? 0;
          const x = xForIndex(priceIndex);
          const signalPrice = Number(signal.signal_price || priceRows[priceIndex]?.close || 0);
          const y = yForValue(signalPrice);
          const color = getSignalColor(signal.signal_type);
          const isSellish = signal.signal_type === "SELL" || signal.signal_type === "REDUCE";
          const size = index === 0 ? 9 : 7;
          const markerPoints = isSellish
            ? `${x},${y + size} ${x - size},${y - size} ${x + size},${y - size}`
            : `${x},${y - size} ${x - size},${y + size} ${x + size},${y + size}`;

          return (
            <g key={`${signal.month}-${signal.signal_type}-${index}`}>
              <line x1={x} y1={pad.top} x2={x} y2={pad.top + chartH} stroke={color} strokeWidth={1} opacity={index === 0 ? 0.18 : 0.08} />
              <polygon points={markerPoints} fill={color} stroke="#fff" strokeWidth={1.8} opacity={index === 0 ? 1 : 0.86} />
              {index === 0 && <circle cx={x} cy={y} r={14} fill="none" stroke={color} strokeWidth={1.6} opacity={0.45} />}
              <title>{`${signal.signal_type} ${signal.symbol} at ${formatCurrency(signalPrice)} on ${signal.month}: ${signal.reason}`}</title>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function getSignalColor(signal: string) {
  if (signal === "BUY" || signal === "ADD") return "#16a34a";
  if (signal === "SELL" || signal === "REDUCE") return "#dc2626";
  return "#64748b";
}

