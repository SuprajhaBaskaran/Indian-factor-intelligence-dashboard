import { LineChart } from "@/components/Charts";
import { Table } from "@/components/UI";
import { useState } from "react";
import { ArrowUpRight, Gauge, Newspaper } from "lucide-react";
import { Card, ProgressBar } from "@/components/UI";
import { AreaChart, Change, PageHeader, Panel, Segmented, SplitBar, Sparkline } from "@/components/Pro";
import { num, pctText, shortDate } from "@/lib/format";
import { getMarketPulse, type Period } from "@/lib/marketPulse";
import {
  formatNumber,
  formatPercent,
  getAllocationDecisions,
  getLatestAllocation,
  getLatestRegime,
  getMacroData,
  getLatestMacroReading,
  getMarketIndex,
  getNewsArticles,
  getNewsDailyFeatures,
  getNewsFeatures,
  getSectorIndex,
  getLiveFactorMix,
} from "@/lib/data";
import type { NewsArticle } from "@/types";

type BadgeColor = "slate" | "blue" | "green" | "red" | "amber" | "purple";

type NewsTheme = {
  label: string;
  count: number;
  color: BadgeColor;
  description: string;
};

type RankedArticle = NewsArticle & { relevance?: number };

const themeKeywords: { label: string; color: BadgeColor; keywords: string[]; description: string }[] = [
  {
    label: "RBI and rates",
    color: "blue",
    keywords: ["rbi", "repo", "rate", "yield", "bond", "inflation"],
    description: "Interest-rate expectations, liquidity, and inflation pressure.",
  },
  {
    label: "Crude and currency",
    color: "amber",
    keywords: ["crude", "oil", "rupee", "usd", "dollar", "currency"],
    description: "Imported inflation pressure and foreign-flow sensitivity.",
  },
  {
    label: "Earnings season",
    color: "purple",
    keywords: ["earnings", "results", "q2", "profit", "revenue", "tcs"],
    description: "Company results that can reset sector leadership.",
  },
  {
    label: "Market momentum",
    color: "green",
    keywords: ["nifty", "sensex", "correction", "rally", "support", "resistance"],
    description: "Price action, trend strength, and key index levels.",
  },
];

function cleanSource(source: string): string {
  return source
    .replace(/^www\./, "")
    .replace("economictimes.indiatimes.com", "Economic Times")
    .replace("news.google.com", "Google News")
    .replace(/\.com$/i, "")
    .replace(/\.in$/i, "");
}

function getReturn(rows: { close: number | null }[], monthsBack: number): number | null {
  if (rows.length <= monthsBack) return null;
  const latest = rows[rows.length - 1]?.close;
  const previous = rows[rows.length - 1 - monthsBack]?.close;
  if (!latest || !previous) return null;
  return latest / previous - 1;
}

function getVixLevel(vix: number | null | undefined): { label: string; color: BadgeColor; detail: string } {
  if (vix === null || vix === undefined) {
    return { label: "Not available", color: "slate", detail: "Volatility feed is missing." };
  }
  if (vix < 12) return { label: "Calm", color: "green", detail: "Option markets are pricing low fear." };
  if (vix < 18) return { label: "Normal", color: "blue", detail: "Volatility is manageable, but position size still matters." };
  if (vix < 25) return { label: "Elevated", color: "amber", detail: "Price swings can widen; avoid chasing weak entries." };
  return { label: "Stress", color: "red", detail: "Risk is high; capital protection matters first." };
}

function getSentiment(score: number | null | undefined): { label: string; color: BadgeColor; detail: string } {
  if (score === null || score === undefined) {
    return { label: "Not enough news", color: "slate", detail: "News signal is too thin to classify." };
  }
  if (score > 0.15) return { label: "Constructive", color: "green", detail: "Recent headlines lean supportive." };
  if (score < -0.15) return { label: "Cautious", color: "amber", detail: "Recent headlines lean risk-aware." };
  return { label: "Mixed", color: "slate", detail: "News flow is balanced, not one-sided." };
}

function getMarketVerdict({
  monthReturn,
  threeMonthReturn,
  vix,
  negativeRatio,
  regime,
}: {
  regime?: string;
  monthReturn: number | null;
  threeMonthReturn: number | null;
  vix: number | null | undefined;
  negativeRatio: number | null | undefined;
}): { label: string; color: BadgeColor; title: string; detail: string; action: string } {
  const pressure =
    (monthReturn !== null && monthReturn < -0.03 ? 2 : 0) +
    (threeMonthReturn !== null && threeMonthReturn < -0.05 ? 2 : 0) +
    (vix !== null && vix !== undefined && vix >= 18 ? 1 : 0) +
    (negativeRatio !== null && negativeRatio !== undefined && negativeRatio > 0.3 ? 1 : 0) +
    (regime && /bear|stress|risk-off|high volatility/i.test(regime) ? 2 : 0);

  if (pressure >= 4) {
    return {
      label: "Defensive market",
      color: "red",
      title: "Protect capital before looking for fresh upside.",
      detail: "The index trend, volatility, and news flow are not aligned enough for aggressive risk-taking.",
      action: "Use the trade plan, avoid oversized fresh buys, and prefer staggered entries.",
    };
  }
  if (pressure >= 2) {
    return {
      label: "Selective market",
      color: "amber",
      title: "Opportunities exist, but quality of entry matters.",
      detail: "The market is digesting macro and earnings triggers, so broad buying can feel noisy.",
      action: "Focus on model-ranked stocks and keep cash ready for confirmation.",
    };
  }
  return {
    label: "Constructive market",
    color: "green",
    title: "The backdrop is supportive enough to stay engaged.",
    detail: "Trend pressure is contained and the model can take measured factor exposure.",
    action: "Follow the latest plan and review sector leadership before adding risk.",
  };
}

function getLatestByMonth<T extends { month: string }>(rows: T[]): T | null {
  return rows.length > 0 ? [...rows].sort((a, b) => a.month.localeCompare(b.month)).at(-1) ?? null : null;
}

function buildNewsThemes(articles: NewsArticle[]): NewsTheme[] {
  return themeKeywords
    .map((theme) => {
      const count = articles.filter((article) => {
        const text = `${article.title} ${article.summary}`.toLowerCase();
        return theme.keywords.some((keyword) => text.includes(keyword));
      }).length;
      return { label: theme.label, color: theme.color, description: theme.description, count };
    })
    .filter((theme) => theme.count > 0)
    .sort((a, b) => b.count - a.count);
}

function getRelevantNews(articles: NewsArticle[]): NewsArticle[] {
  return [...articles]
    .filter((article) => article.summary && !article.feed_url.includes("cryptocurrency"))
    .sort((a, b) => {
      const relevanceA = (a as RankedArticle).relevance ?? 0;
      const relevanceB = (b as RankedArticle).relevance ?? 0;
      return relevanceB - relevanceA || b.published_at.localeCompare(a.published_at);
    })
    .slice(0, 6);
}

export function MarketViewPage({ onOpenStock }: { onOpenStock?: (symbol: string) => void } = {}) {
  if(import.meta.env.VITE_HISTORICAL_PRESENTATION==="1") return <HistoricalMarket />;
  return <MarketDashboard onOpenStock={onOpenStock} />;
}

type Mover = "gainers" | "losers" | "active";

function MarketDashboard({ onOpenStock }: { onOpenStock?: (symbol: string) => void }) {
  const [moverTab, setMoverTab] = useState<Mover>("gainers");
  const [period, setPeriod] = useState<Period>("1D");
  const [heatPeriod, setHeatPeriod] = useState<Period>("1M");
  const [chart, setChart] = useState<"nifty" | "breadth">("nifty");
  const [range, setRange] = useState<"1Y" | "3Y" | "5Y" | "Max">("3Y");
  const [newsTheme, setNewsTheme] = useState("All");

  const pulse = getMarketPulse();
  const nifty200 = getMarketIndex("NIFTY 200").filter((r) => typeof r.close === "number" && r.close > 0);
  const vixRows = getMarketIndex("INDIA VIX").filter((r) => typeof r.close === "number");
  const macroData = getMacroData();
  const newsArticles = getNewsArticles(40);
  const newsDaily = getNewsDailyFeatures();
  const latestRegime = getLatestRegime();
  const latestDecision = getLatestByMonth(getAllocationDecisions());

  const latestNifty = nifty200.at(-1);
  const latestVix = vixRows.at(-1);
  const latestMacro = macroData.at(-1);
  const usd = getLatestMacroReading("usd_inr"), tenY = getLatestMacroReading("ten_year_yield"), repo = getLatestMacroReading("repo_rate");
  const latestDailyNews = newsDaily.at(-1);

  const oneMonthReturn = latestNifty?.return ?? null;
  const threeMonthReturn = getReturn(nifty200, 3);
  const twelveMonthReturn = getReturn(nifty200, 12);
  const vixValue = latestVix?.close ?? latestMacro?.india_vix ?? null;
  const vixLevel = getVixLevel(vixValue);
  const sentiment = getSentiment(latestDailyNews?.sentiment_score);
  const verdict = getMarketVerdict({
    monthReturn: oneMonthReturn, threeMonthReturn, vix: vixValue,
    negativeRatio: latestDailyNews?.negative_ratio, regime: latestRegime?.regime_label,
  });
  const moodTone = verdict.color === "red" ? "border-loss/30 bg-loss-soft" : verdict.color === "amber" ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-gain-soft";
  const moodText = verdict.color === "red" ? "text-loss" : verdict.color === "amber" ? "text-amber-700" : "text-gain";

  const months = { "1Y": 12, "3Y": 36, "5Y": 60, Max: 10_000 }[range];
  const niftySeries = nifty200.slice(-months - 1).map((r) => ({ date: r.month, value: r.close as number }));
  const indexChange = pulse && pulse.index.length > 1 ? pulse.index.at(-1)!.value / pulse.index.at(-2)!.value - 1 : null;

  const stocks = pulse?.stocks ?? [];
  const movers = [...stocks].filter((s) => moverTab === "active" ? s.volumeRatio !== null : s.change[period] !== null)
    .sort((a, b) => moverTab === "gainers" ? (b.change[period]! - a.change[period]!) : moverTab === "losers" ? (a.change[period]! - b.change[period]!) : (b.volumeRatio! - a.volumeRatio!))
    .slice(0, 10);

  const themes = buildNewsThemes(newsArticles);
  const news = getRelevantNews(newsArticles.filter((a) => newsTheme === "All" || themeKeywords.find((t) => t.label === newsTheme)?.keywords.some((k) => `${a.title} ${a.summary}`.toLowerCase().includes(k))));

  const tickers = [
    { label: "NIFTY 200", value: num(latestNifty?.close, 2), change: oneMonthReturn, note: latestNifty ? `month to ${shortDate(latestNifty.month)}` : "", spark: nifty200.slice(-12).map((r) => r.close as number) },
    { label: "Nifty 200 EW (tracked)", value: pulse ? num(pulse.index.at(-1)!.value, 2) : "—", change: indexChange, note: pulse ? `day, ${shortDate(pulse.last)}` : "", spark: pulse?.index.slice(-21).map((p) => p.value) ?? [] },
    { label: "INDIA VIX", value: num(vixValue, 2), change: latestVix?.return ?? null, note: vixLevel.label, spark: vixRows.slice(-12).map((r) => r.close as number), invert: true },
    { label: "USD/INR", value: num(usd?.value, 2), change: null, note: usd ? `as of ${shortDate(usd.date)}` : "", spark: [] },
    { label: "10Y G-Sec", value: tenY ? `${tenY.value.toFixed(2)}%` : "—", change: null, note: repo ? `Repo ${repo.value.toFixed(2)}%` : "", spark: macroData.slice(-12).map((r) => r.ten_year_yield).filter((x): x is number => x != null) },
  ];

  const heatColor = (v: number | null) => {
    if (v === null) return "bg-slate-100 text-slate-500";
    const a = Math.min(1, Math.abs(v) / (heatPeriod === "1D" ? 0.02 : heatPeriod === "1W" ? 0.04 : 0.08));
    if (v >= 0) return a > 0.66 ? "bg-emerald-600 text-white" : a > 0.33 ? "bg-emerald-400 text-white" : "bg-emerald-100 text-emerald-900";
    return a > 0.66 ? "bg-red-600 text-white" : a > 0.33 ? "bg-red-400 text-white" : "bg-red-100 text-red-900";
  };

  const liveMix = getLiveFactorMix();
  const factorRows = liveMix ? [
    { label: "Momentum", value: liveMix.momentum, color: "#2563eb" },
    { label: "Low volatility", value: liveMix.lowVolatility, color: "#d97706" },
  ] : [];

  return (
    <div className="space-y-5">
      <PageHeader title="Markets" subtitle="Indices, breadth, top movers and sectors across the Nifty 200, with the model's read on conditions."
        right={<>
          {pulse && <span className="text-xs text-slate-500">Last session {shortDate(pulse.last)}</span>}
          <span className={`pill ${verdict.color === "red" ? "pill-loss" : verdict.color === "amber" ? "pill-warn" : "pill-gain"}`}>{verdict.label}</span>
        </>} />

      {/* Index ticker */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {tickers.map((t) => (
          <div key={t.label} className="surface-card flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{t.label}</p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900">{t.value}</p>
              <p className="text-xs">{t.change !== null && <Change value={t.change} className="mr-1.5" />}<span className="text-slate-400">{t.note}</span></p>
            </div>
            {t.spark.length > 1 && <Sparkline values={t.spark} width={80} height={30} />}
          </div>
        ))}
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* Main chart */}
        <Panel title={chart === "nifty" ? "Nifty 200" : "Nifty 200 equal-weight (tracked stocks)"}
          subtitle={chart === "nifty" ? "Month-end closes" : `Daily, average move of ${stocks.length} tracked stocks · 100 = ${pulse ? shortDate(pulse.sessions[0]) : ""}`}
          right={<div className="flex flex-wrap gap-2">
            <Segmented label="Chart" value={chart} onChange={setChart} options={[{ value: "nifty", label: "Index" }, { value: "breadth", label: "Daily EW" }]} />
            {chart === "nifty" && <Segmented label="Range" value={range} onChange={setRange} options={["1Y", "3Y", "5Y", "Max"] as const} />}
          </div>}>
          {chart === "nifty"
            ? <AreaChart label="nifty" points={niftySeries} format={(v) => num(v, 0)} />
            : <AreaChart label="ew" points={pulse?.index.map((p) => ({ date: p.date, value: p.value })) ?? []} format={(v) => num(v, 1)} />}
          <div className="mt-4 grid grid-cols-3 gap-3 border-t border-slate-100 pt-4 text-center">
            {[["1 month", oneMonthReturn], ["3 months", threeMonthReturn], ["12 months", twelveMonthReturn]].map(([k, v]) => (
              <div key={k as string}><p className="text-[11px] uppercase tracking-wider text-slate-500">{k}</p><Change value={v as number | null} digits={1} className="text-base" /></div>
            ))}
          </div>
        </Panel>

        {/* Mood + breadth */}
        <div className="space-y-5">
          <section className={`rounded-lg border p-4 ${moodTone}`}>
            <p className={`flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider ${moodText}`}><Gauge size={13} /> Market mood</p>
            <p className="mt-1.5 text-base font-semibold text-slate-900">{verdict.title}</p>
            <p className="mt-1 text-sm leading-6 text-slate-700">{verdict.action}</p>
            <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
              {latestRegime && <span className="pill pill-neutral">Regime: {latestRegime.regime_label}</span>}
              {latestDecision && <span className="pill pill-neutral">Model: {latestDecision.decision}</span>}
              <span className="pill pill-neutral">VIX {vixLevel.label}</span>
              <span className="pill pill-neutral">News {sentiment.label}</span>
            </div>
          </section>
          {pulse && <Panel title="Market breadth" subtitle={`${stocks.length} Nifty 200 stocks · ${shortDate(pulse.last)}`}>
            <SplitBar left={pulse.breadth.up} right={pulse.breadth.down} leftLabel="advancing" rightLabel="declining" />
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-md bg-slate-50 p-3"><dt className="text-xs text-slate-500">Near {pulse.sessions.length}-day high</dt><dd className="mt-0.5 text-lg font-semibold text-gain">{pulse.nearHigh}</dd></div>
              <div className="rounded-md bg-slate-50 p-3"><dt className="text-xs text-slate-500">Near {pulse.sessions.length}-day low</dt><dd className="mt-0.5 text-lg font-semibold text-loss">{pulse.nearLow}</dd></div>
              <div className="rounded-md bg-slate-50 p-3"><dt className="text-xs text-slate-500">Sectors up this month</dt><dd className="mt-0.5 text-lg font-semibold text-slate-900">{pulse.sectors.filter((s) => (s.change["1M"] ?? 0) > 0).length}/{pulse.sectors.length}</dd></div>
              <div className="rounded-md bg-slate-50 p-3"><dt className="text-xs text-slate-500">Unchanged today</dt><dd className="mt-0.5 text-lg font-semibold text-slate-900">{pulse.breadth.flat}</dd></div>
            </dl>
          </Panel>}
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        {/* Movers */}
        <Panel flush title="Top movers" subtitle="Nifty 200 stocks with retained daily closes · tap a row to open the stock"
          right={<div className="flex flex-wrap gap-2">
            <Segmented label="Mover type" value={moverTab} onChange={setMoverTab} options={[{ value: "gainers", label: "Gainers" }, { value: "losers", label: "Losers" }, { value: "active", label: "Volume" }]} />
            {moverTab !== "active" && <Segmented label="Period" value={period} onChange={setPeriod} options={["1D", "1W", "1M"] as const} />}
          </div>}>
          <table className="w-full text-sm">
            <thead><tr className="border-b border-slate-100 text-left text-[11px] uppercase tracking-wider text-slate-500">
              <th className="px-5 py-2 font-medium">Stock</th><th className="px-3 py-2 text-right font-medium">Price</th>
              <th className="px-3 py-2 text-right font-medium">{moverTab === "active" ? "Vol vs avg" : period}</th><th className="hidden px-5 py-2 text-right font-medium sm:table-cell">1M trend</th>
            </tr></thead>
            <tbody>
              {movers.map((s) => (
                <tr key={s.symbol} onClick={() => onOpenStock?.(s.symbol)} className={`border-b border-slate-50 last:border-0 ${onOpenStock ? "cursor-pointer hover:bg-slate-50" : ""}`}>
                  <td className="px-5 py-2.5"><p className="font-semibold text-slate-900">{s.symbol}{s.inPicks && <span className="pill pill-brand ml-2 !px-1.5 !py-0 text-[10px]">Pick</span>}</p><p className="text-[11px] text-slate-500">{s.sector}</p></td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-800">{num(s.close, 2)}</td>
                  <td className="px-3 py-2.5 text-right">{moverTab === "active" ? <span className="font-semibold tabular-nums text-slate-800">{s.volumeRatio!.toFixed(1)}×</span> : <Change value={s.change[period]} chip />}</td>
                  <td className="hidden px-5 py-2.5 text-right sm:table-cell"><Sparkline values={s.spark} width={84} height={24} className="ml-auto" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>

        {/* Sector heatmap */}
        <Panel title="Sectors" subtitle="Average move of tracked stocks in each sector"
          right={<Segmented label="Sector period" value={heatPeriod} onChange={setHeatPeriod} options={["1D", "1W", "1M"] as const} />}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {[...(pulse?.sectors ?? [])].sort((a, b) => (b.change[heatPeriod] ?? -1) - (a.change[heatPeriod] ?? -1)).map((s) => (
              <div key={s.sector} className={`rounded-md p-3 ${heatColor(s.change[heatPeriod])}`}>
                <p className="truncate text-xs font-semibold" title={s.sector}>{s.sector}</p>
                <p className="mt-1 text-base font-semibold tabular-nums">{pctText(s.change[heatPeriod], 1)}</p>
                <p className="text-[10px] opacity-80">{s.count} stocks</p>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        {/* News */}
        <Panel flush title="Market news" subtitle="Headlines in the latest model news feed · context, not buy or sell calls"
          right={<div className="flex flex-wrap gap-1">{["All", ...themes.slice(0, 4).map((t) => t.label)].map((t) => (
            <button key={t} type="button" onClick={() => setNewsTheme(t)} className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${newsTheme === t ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}>{t}</button>
          ))}</div>}>
          {news.length ? <ul className="divide-y divide-slate-100">
            {news.map((article) => (
              <li key={article.article_id}>
                <a href={article.url} target="_blank" rel="noreferrer" className="flex items-start gap-3 px-5 py-3.5 hover:bg-slate-50">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${article.sentiment <= -0.5 ? "bg-loss" : article.sentiment >= 0.5 ? "bg-gain" : "bg-slate-300"}`} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold leading-5 text-slate-900">{article.title}</p>
                    {article.summary && !article.summary.toLowerCase().startsWith(article.title.toLowerCase().slice(0, 40)) && <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-slate-500">{article.summary}</p>}
                    <p className="mt-1 text-[11px] text-slate-400">{cleanSource(article.source)} · {article.published_date}</p>
                  </div>
                  <ArrowUpRight size={14} className="mt-1 shrink-0 text-slate-300" />
                </a>
              </li>
            ))}
          </ul> : <p className="flex items-center gap-2 p-5 text-sm text-slate-500"><Newspaper size={16} /> No headlines for this theme.</p>}
        </Panel>

        {/* Model + macro */}
        <div className="space-y-5">
          <Panel title="How the model is positioned" subtitle={liveMix ? `Live picks for ${shortDate(liveMix.month)} · ${liveMix.regime ?? "regime unknown"}` : undefined}>
            {factorRows.length ? <div className="space-y-3">
              {factorRows.map((row) => (
                <div key={row.label}>
                  <div className="mb-1 flex justify-between text-xs"><span className="font-medium text-slate-700">{row.label}</span><span className="tabular-nums text-slate-500">{formatPercent(row.value, 0)}</span></div>
                  <ProgressBar value={row.value ?? 0} color={row.color} height={6} />
                </div>
              ))}
            </div> : <p className="text-sm text-slate-500">The model's factor mix has not loaded yet.</p>}
            {liveMix && <p className="mt-4 text-xs leading-5 text-slate-500">The regime decides the mix: Momentum in Bull or Recovery, Low Volatility in Bear or High Volatility, half each when Sideways.{liveMix.next ? ` Early ${shortDate(liveMix.next.month)} reading: ${liveMix.next.regime}. If it holds at month end, the next picks go ${Math.round(liveMix.next.momentum * 100)}% Momentum / ${Math.round((1 - liveMix.next.momentum) * 100)}% Low Volatility.` : ""}</p>}
          </Panel>
          <Panel flush title="Macro">
            <dl className="divide-y divide-slate-100 text-sm">
              {[
                ["Policy repo rate", repo ? `${repo.value.toFixed(2)}%` : "—", repo?.date],
                ["10-year G-Sec yield", tenY ? `${tenY.value.toFixed(2)}%` : "—", tenY?.date],
                ["India VIX", num(vixValue, 2), latestVix?.month],
                ["USD/INR", num(usd?.value, 2), usd?.date],
              ].map(([k, v, m]) => (
                <div key={k} className="flex items-center justify-between px-5 py-2.5">
                  <dt className="text-slate-600">{k}</dt>
                  <dd className="text-right"><span className="font-semibold tabular-nums text-slate-900">{v}</span>{m && <span className="ml-2 text-[11px] text-slate-400">{shortDate(m)}</span>}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function HistoricalMarket() {
  const series=getMarketIndex("NIFTY 200").filter(r=>r.index_name.toUpperCase()==="NIFTY 200" && typeof r.close==="number").slice(-12);
  const month=series.at(-1)?.month;
  const sectorHistory=getSectorIndex();
  const sectorMonth=getLatestByMonth(sectorHistory)?.month;
  const sectors=sectorHistory.flatMap(r=>r.month===sectorMonth && typeof r.return==="number" ? [{name:r.index_name,change:r.return}] : []).sort((a,b)=>b.change-a.change);
  const macro=getMacroData();
  const macroFields=[
    ["India VIX","india_vix",""],["Policy repo","repo_rate","%"],["10-year yield","ten_year_yield","%"],
    ["Consumer price index","cpi",""],["USD/INR","usd_inr",""],["Crude oil","crude_oil",""],
  ] as const;
  const summary=getNewsFeatures().filter(r=>typeof r.article_count==="number"&&r.article_count>0).at(-1);
  const regime=getLatestRegime(),allocation=getLatestAllocation();
  return <div className="space-y-5">
    <h2 className="text-xl font-bold text-slate-900">Market</h2>
    <Card title="Nifty 200 price index" subtitle={"Retained monthly observations through "+(month??"the selected snapshot")}>
      {series.length>0&&<LineChart data={[{label:"Nifty 200",values:series.map(r=>r.close)}]} xLabels={series.map(r=>r.month)} yFormat={x=>formatNumber(x,0)}/>}
    </Card>
    {sectors.length>0&&<Card title="Sector performance" subtitle={sectorMonth+" monthly observations · "+sectors.filter(row=>row.change>0).length+" of "+sectors.length+" sectors rose"}>
      <Table columns={[{key:"name",label:"Sector"},{key:"change",label:"Monthly move"}]}
        data={sectors.map(row=>({name:row.name,change:formatPercent(row.change,2)}))}/>
    </Card>}
    <Card title="Macroeconomic observations" subtitle="Latest retained value for each series">
      <Table columns={[{key:"name",label:"Indicator"},{key:"month",label:"Observation month"},{key:"value",label:"Value"}]}
        data={macroFields.flatMap(([name,key,unit])=>{const last=macro.filter(r=>typeof r[key]==="number"&&Number.isFinite(r[key])).at(-1);
          return last?[{name,month:last.month,value:last[key]!.toFixed(2)+unit}]:[];})}/>
    </Card>
    <Card title="Research model positioning" subtitle={allocation?.month}>
      <p className="text-sm">{regime?.regime_label} {allocation&&"· Momentum "+formatPercent(allocation.momentum_weight,0)+" · Value "+formatPercent(allocation.value_weight,0)+" · Quality "+formatPercent(allocation.quality_weight,0)+" · Low volatility "+formatPercent(allocation.low_volatility_weight,0)}</p>
    </Card>
    {summary&&<p className="text-sm text-slate-600">The {summary.month} news feature aggregates {summary.article_count} items. Individual article texts are outside this snapshot.</p>}
  </div>;
}
