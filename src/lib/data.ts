import type {
  RegimePrediction,
  RegimeSeparation,
  FactorBasketEntry,
  FactorReturn,
  FactorDiagnostics,
  FactorAllocation,
  AllocationDecision,
  PortfolioTarget,
  RebalanceTrade,
  StockSignalEvent,
  StockPricePoint,
  ObservedQuote,
  DailyPricePoint,
  BacktestPortfolioPoint,
  BacktestSummary,
  MarketIndexPoint,
  MacroPoint,
  NewsFeature,
  NewsDailyFeature,
  NewsArticle,
  StockMeta,
  DataInventory,
  OverviewData,
  FactorName,
  SectorExposure,
  FactorExposure,
  RegimeTransitionCell,
  RegimePerformance,
  SignalType,
  LangGraphRunReport,
  EodRefreshStatus,
  SectorIndexPoint,
  RegimeLabel,
  UniverseCoverage,
  PerformanceReport,
  CostScenarioTable,
  PortfolioConstraintCompliance,
  ExperimentManifest,
  FundamentalCoverageAudit,
  PointInTimeSurvivorship,
  HistoricalUniverseResolution,
  ForwardOutlook,
  Nifty500DataAudit,
  RecommendationUniverses,
} from "@/types";
import { REGIME_LABELS } from "@/types";

let regimes: RegimePrediction[] = [];
let regimeSeparation: RegimeSeparation | null = null;
let monthlyPreviews: { allocation: FactorAllocation; decision: AllocationDecision }[] = [];
let baskets: FactorBasketEntry[] = [];
let factorReturns: FactorReturn[] = [];
let factorDiagnostics: FactorDiagnostics[] = [];
let allocations: FactorAllocation[] = [];
let decisions: AllocationDecision[] = [];
let portfolioTargets: PortfolioTarget[] = [];
let rebalanceTrades: RebalanceTrade[] = [];
let signalEvents: StockSignalEvent[] = [];
let stockPrices: StockPricePoint[] = [];
let backtestPortfolio: BacktestPortfolioPoint[] = [];
let backtestSummary: BacktestSummary[] = [];
let marketIndex: MarketIndexPoint[] = [];
let macro: MacroPoint[] = [];
let newsFeatures: NewsFeature[] = [];
let newsDailyFeatures: NewsDailyFeature[] = [];
let newsArticles: NewsArticle[] = [];
let sectorIndex: SectorIndexPoint[] = [];
let stocks: StockMeta[] = [];
let dataInventory: DataInventory[] = [];
const defaultLangGraphReport: LangGraphRunReport = {
  orchestration: "",
  nodes: [],
  conditional_routes: [],
  human_approval_required: false,
  warnings: [],
  llm_explanation: "",
};
let langGraphRunReport = defaultLangGraphReport;
const defaultEodRefreshStatus: EodRefreshStatus = {
  run_id: null,
  requested_date: null,
  resolved_date: null,
  status: "not_loaded",
  stock_rows: 0,
  index_rows: 0,
  message: "Dashboard data has not loaded yet.",
  started_at: null,
  finished_at: null,
};
let eodRefreshStatus = defaultEodRefreshStatus;
let universeCoverage: UniverseCoverage | null = null;
let performanceReport: PerformanceReport | null = null;
let costScenarios: CostScenarioTable | null = null;
let constraintCompliance: PortfolioConstraintCompliance | null = null;
let experimentManifest: ExperimentManifest | null = null;
let coverageAudit: FundamentalCoverageAudit | null = null;
let pointInTime: PointInTimeSurvivorship | null = null;
let historicalUniverseResolution: Record<string, HistoricalUniverseResolution> = {};
let forwardOutlook: ForwardOutlook | null = null;
let stockLevelSummary: Record<string, unknown> | null = null;
let nifty500Audit: Nifty500DataAudit | null = null;
let recommendationUniverses: RecommendationUniverses | null = null;
let dashboardDataLoaded = false;

const DATA_BASE = "/data";

export const DYNAMIC_STRATEGY = "Dynamic Regime Factor Allocation";

type ArtifactEntry = { generation_id: string; sha256: string; size: number; scope: string };
type SnapshotManifest = {
  schema_version: number; generation_id: string; information_cutoff: string; generated_at: string;
  model_configuration_version?: string;
  portfolio_target_contract?: {signalMonth:string;modelRunId:string};
  quote_calendar_contract?: {expectedSession:string;verifiedThrough:string;checkedAt:string};
  readiness: Record<string, { status: string; observation_date: string | null; reason_codes: string[] }>;
  artifacts: Record<string, ArtifactEntry>;
};
type SelectedSnapshot = { manifest: SnapshotManifest; base: string; publishedAt: string };
let dashboardSnapshot: SelectedSnapshot | null = null;
let quotes = new Map<string, ObservedQuote>();
let dailyPrices: DailyPricePoint[] = [];

async function checksum(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function selectSnapshot(): Promise<SelectedSnapshot | null> {
  const response = await fetch(`${DATA_BASE}/snapshot-pointer.json`, { cache: "no-store" });
  // The pre-manifest Vercel SPA rewrite can serve HTML for an absent pointer.
  if (response.status === 404 || (response.ok && response.headers.get("content-type")?.includes("text/html"))) {
    if (dashboardSnapshot) throw new Error("Previously verified snapshot pointer is unavailable");
    if (import.meta.env.VITE_RELEASE_SNAPSHOT_REQUIRED === "1") throw new Error("Required snapshot pointer is unavailable");
    return null;
  }
  if (!response.ok) throw new Error("Snapshot pointer unavailable");
  const pointer = await response.json();
  if (pointer.schema_version !== 1 || !/^[a-f0-9]{32}$/.test(pointer.generation_id)) {
    throw new Error("Unsupported snapshot pointer");
  }
  const base = `${DATA_BASE}/snapshots/${pointer.generation_id}`;
  const manifestResponse = await fetch(`${base}/manifest.json`);
  if (!manifestResponse.ok) throw new Error("Snapshot manifest unavailable");
  const bytes = await manifestResponse.arrayBuffer();
  if (await checksum(bytes) !== pointer.manifest_sha256) throw new Error("Snapshot manifest checksum mismatch");
  const manifest = JSON.parse(new TextDecoder().decode(bytes)) as SnapshotManifest;
  if (manifest.schema_version !== 1 || manifest.generation_id !== pointer.generation_id) {
    throw new Error("Snapshot generation mismatch");
  }
  return { manifest, base, publishedAt: pointer.published_at };
}

export function getSnapshotStatus() { return dashboardSnapshot; }

export async function loadEvaluationCoverage() {
  const snapshot = dashboardSnapshot;
  const entry = snapshot?.manifest.artifacts.backtest_chronological_coverage;
  if (!snapshot || !entry || entry.generation_id !== snapshot.manifest.generation_id) return null;
  const response = await fetch(`${snapshot.base}/backtest_chronological_coverage.json`, {cache:"no-cache"});
  if (!response.ok) throw new Error("Verified evaluation coverage could not be loaded");
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== entry.size || await checksum(bytes) !== entry.sha256 || dashboardSnapshot !== snapshot) {
    throw new Error("Evaluation coverage failed snapshot verification");
  }
  const result = JSON.parse(new TextDecoder().decode(bytes)) as {common_outer_periods:number;reason?:string};
  if (!Number.isSafeInteger(result.common_outer_periods) || result.common_outer_periods < 0) throw new Error("Invalid evaluation coverage");
  return result;
}

export function getObservedQuote(symbol: string): ObservedQuote {
  const key = symbol.trim().toUpperCase();
  const quote = quotes.get(key);
  if (quote) return quote;
  const known = stockPrices.some((row) => row.symbol === key) || getStocks().some((row) => row.symbol === key);
  return { symbol: key, isin: null, raw_price: null, session_date: null, source: null,
    freshness: "unverified", verification: "unverified", availability: known ? "missing_price" : "unknown_symbol",
    reason_codes: [known ? "NO_OBSERVED_RAW_QUOTE" : "UNKNOWN_SYMBOL"], valuation_permitted: false,
    execution_planning_permitted: false };
}

export function getDailyStockPrices(symbol: string) {
  const rows = dailyPrices.filter((row) => row.symbol === symbol);
  return rows.length || !universeExtension ? rows : universeExtension.daily.filter((row) => row.symbol === symbol);
}

/* ── Nifty 500 / LargeMidcap 250 extension ──────────────────────────────
 * Prices for Nifty 500 and LargeMidcap 250 stocks outside the model's Nifty 200 universe,
 * collected from NSE's public price archives. Kept apart from the verified
 * snapshot and loaded on demand: per-stock lookups fall back to it, while
 * market-wide summaries and the model keep using the snapshot only. */
export interface UniverseExtension {
  generatedAt: string;
  listsDate: string;
  source: string;
  members: string[];                                         // every LargeMidcap 250 symbol
  midcap150: string[];
  nifty500: string[];
  stocks: { symbol: string; name: string; industry: string; lm250: boolean }[]; // the stocks added here
  monthly: StockPricePoint[];
  daily: DailyPricePoint[];
}
let universeExtension: UniverseExtension | null = null;
let universeExtensionLoad: Promise<UniverseExtension | null> | null = null;

export function getUniverseExtension(): UniverseExtension | null {
  return universeExtension;
}

export function loadUniverseExtension(): Promise<UniverseExtension | null> {
  universeExtensionLoad ??= fetch("/data/universe/nifty500_extension.json")
    .then((r) => r.ok ? r.json() as Promise<{ generatedAt: string; listsDate: string; source: string; members: string[]; midcap150: string[]; nifty500: string[];
      stocks: UniverseExtension["stocks"]; monthly: Record<string, [string, number, number | null][]>; daily: Record<string, [string, number, number, number, number, number][]> }> : null)
    .then((raw) => {
      if (!raw) return null;
      universeExtension = {
        generatedAt: raw.generatedAt, listsDate: raw.listsDate, source: raw.source, members: raw.members, midcap150: raw.midcap150, nifty500: raw.nifty500, stocks: raw.stocks,
        monthly: Object.entries(raw.monthly).flatMap(([symbol, rows]) => rows.map(([month, close, volume]) => ({ month, symbol, open: null, high: null, low: null, close, adjusted_close: null, volume }))),
        daily: Object.entries(raw.daily).flatMap(([symbol, rows]) => rows.map(([session_date, open, high, low, close, volume]) => ({ symbol, session_date, open, high, low, close, volume }))),
      };
      return universeExtension;
    })
    .catch(() => null);
  return universeExtensionLoad;
}

/* ── Nifty 500 model ─────────────────────────────────────────────────────
 * The same factor model rerun on the Nifty 500 by scripts/build_nifty500_model.py,
 * with point-in-time membership. Loaded on demand; its stocks are priced from
 * the snapshot or the extension above. */
type Nifty500Period = { cagr: number; maxDrawdown: number; sharpeLike: number | null };
export interface Nifty500Split { train: Nifty500Period; test: Nifty500Period }
export interface Nifty500Track { cagr: number; vol: number; maxDrawdown: number; sharpeLike: number | null; curve: number[] }
export interface Nifty500Model {
  generatedAt: string;
  modelMonth: string;
  targets: (Omit<PortfolioTarget, "allocation_method"> & { sector: string })[];
  coverage: { latest: { month: string; members: number; priced: number; modelled: number; membership: string }; splitsAdjusted: number; pricesThrough: string; reportLagMonths: number };
  backtest: {
    months: string[]; start: string; method: string;
    nifty500Model: Nifty500Track; nifty500Static?: Nifty500Track; nifty500Previous?: Nifty500Track; nifty200Model: Nifty500Track; nifty200Static?: Nifty500Track; nifty200Published?: Nifty500Track; nifty200EqualWeight?: Nifty500Track; regimes?: (string | null)[]; nifty500EqualWeight: Nifty500Track; todaysMembersEqualWeight: Nifty500Track; nifty200Index: Nifty500Track;
  };
  validation?: {
    rule: string; selection: string; trainMonths: string[]; testMonths: string[];
    model: Nifty500Split; static?: Nifty500Split; previous: Nifty500Split; equalWeight: Nifty500Split;
  };
  validation200?: { model: Nifty500Split; static: Nifty500Split; published: Nifty500Split; equalWeight: Nifty500Split };
  sources: string[];
}
let nifty500Model: Nifty500Model | null = null;
let nifty500ModelLoad: Promise<Nifty500Model | null> | null = null;

export function getNifty500Model(): Nifty500Model | null {
  return nifty500Model;
}

/** The Nifty 500 model and the extension prices its picks need. */
export function loadNifty500Model(): Promise<Nifty500Model | null> {
  nifty500ModelLoad ??= Promise.all([
    fetch("/data/universe/nifty500_model.json").then((r) => r.ok ? r.json() as Promise<Nifty500Model> : null),
    loadUniverseExtension(),
  ]).then(([model]) => (nifty500Model = model)).catch(() => null);
  return nifty500ModelLoad;
}

/** Latest Nifty 500 model targets, shaped like the published Nifty 200 ones. */
export function getNifty500Targets(): (PortfolioTarget & { sector: string })[] {
  return (nifty500Model?.targets ?? []).map((t) => ({ ...t, allocation_method: "constrained_water_fill" }));
}

/* ── Nifty 200 plan targets ─────────────────────────────────────────────
 * The regime-driven Momentum + Low Volatility rule on the Nifty 200, built by
 * scripts/build_nifty500_model.py. It replaces the snapshot's rows for its
 * month, keeping that month's status fields; earlier months stay as published. */
export interface Nifty200Plan { generatedAt: string; modelMonth: string; rule: string; regime: string | null; targets: (Omit<PortfolioTarget, "allocation_method"> & { sector: string })[] }
let nifty200Plan: Nifty200Plan | null = null;
export function getNifty200Plan(): Nifty200Plan | null { return nifty200Plan; }

function withNifty200Plan(rows: PortfolioTarget[], plan: Nifty200Plan | null): PortfolioTarget[] {
  const latest = rows.at(-1)?.month ?? "";
  if (!plan?.targets.length || plan.modelMonth < latest) { nifty200Plan = null; return rows; }
  nifty200Plan = plan;
  // Status fields of that month (decision status, cut-off dates), not its picks.
  const meta = Object.fromEntries(Object.entries(rows.find((r) => r.month === plan.modelMonth) ?? {})
    .filter(([k]) => !["symbol", "target_weight", "factor_sources", "combined_score", "sector", "cash_residual"].includes(k)));
  return [
    ...rows.filter((r) => r.month !== plan.modelMonth),
    ...plan.targets.map((t) => ({ ...meta, ...t, allocation_method: "regime_mix_equal_weight" }) as PortfolioTarget),
  ];
}

/** Momentum share of the live rule for a regime label; the rest is Low Volatility. */
export function regimeMomentumShare(label: string | null | undefined): number {
  return label === "Bull / Expansion" || label === "Recovery" ? 1
    : label === "Bear / Stress" || label === "High Volatility / Risk-Off" ? 0 : 0.5;
}

/** The factor mix the live picks actually use, plus the month-to-date regime reading for next month. */
export function getLiveFactorMix(): { month: string; regime: string | null; momentum: number; lowVolatility: number;
  next: { month: string; regime: string; momentum: number } | null } | null {
  const plan = nifty200Plan;
  if (!plan) return null;
  const momentum = regimeMomentumShare(plan.regime);
  const preview = monthlyPreviews.at(-1)?.allocation;
  const next = preview && preview.month > plan.modelMonth && preview.regime_label
    ? { month: preview.month, regime: preview.regime_label, momentum: regimeMomentumShare(preview.regime_label) } : null;
  return { month: plan.modelMonth, regime: plan.regime, momentum, lowVolatility: 1 - momentum, next };
}

/** Every retained daily price row, for market-wide summaries. */
export function getAllDailyStockPrices(): readonly DailyPricePoint[] {
  return dailyPrices;
}

let dashboardLoad: Promise<void> | null = null;
let basketLoad: {snapshot: SelectedSnapshot | null; promise: Promise<void>} | null = null;

export function loadDashboardData(): Promise<void> {
  dashboardLoad ??= loadSelectedDashboard().finally(() => { dashboardLoad = null; });
  return dashboardLoad;
}

export function loadFactorBasketHistory(): Promise<void> {
  const snapshot = dashboardSnapshot;
  if (basketLoad?.snapshot === snapshot) return basketLoad.promise;
  const promise = (async () => {
    const entry = snapshot?.manifest.artifacts.factor_baskets;
    if (snapshot && (!entry || entry.generation_id !== snapshot.manifest.generation_id)) throw new Error("Factor basket generation mismatch");
    const response = await fetch(`${snapshot?.base ?? DATA_BASE}/factor_baskets.json`, {cache:"no-cache"});
    if (!response.ok) throw new Error("Factor basket history unavailable");
    const bytes = await response.arrayBuffer();
    if (entry && (bytes.byteLength !== entry.size || await checksum(bytes) !== entry.sha256)) throw new Error("Factor basket checksum mismatch");
    const rows:unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!Array.isArray(rows) || dashboardSnapshot !== snapshot) throw new Error("Factor basket snapshot changed or is invalid");
    baskets = rows as FactorBasketEntry[];
  })().catch(error => { if (basketLoad?.promise === promise) basketLoad=null; throw error; });
  basketLoad={snapshot,promise};
  return promise;
}

async function loadSelectedDashboard(): Promise<void> {
  const plan200Load = fetch("/data/universe/nifty200_model.json")
    .then((r) => r.ok ? r.json() as Promise<Nifty200Plan> : null).catch(() => null);
  const snapshot = await selectSnapshot();
  async function fetchDataFile<T>(name: string): Promise<T> {
    const entry = snapshot?.manifest.artifacts[name];
    if (snapshot && (!entry || entry.generation_id !== snapshot.manifest.generation_id)) {
      throw new Error(`Artifact generation mismatch: ${name}`);
    }
    const response = await fetch(`${snapshot?.base ?? DATA_BASE}/${name}.json`, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Failed to load ${name}.json (${response.status})`);
    if (!entry) return response.json() as Promise<T>;
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== entry.size || await checksum(bytes) !== entry.sha256) {
      throw new Error(`Snapshot checksum mismatch: ${name}`);
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  }
  async function fetchOptionalDataFile<T>(name: string): Promise<T | null> {
    if (snapshot) return snapshot.manifest.artifacts[name] ? fetchDataFile<T>(name) : null;
    try { return await fetchDataFile<T>(name); } catch { return null; }
  }
  const [
    regimesJson,
    factorReturnsJson,
    factorDiagnosticsJson,
    allocationsJson,
    decisionsJson,
    portfolioTargetsJson,
    rebalanceTradesJson,
    signalEventsJson,
    stockPricesJson,
    backtestPortfolioJson,
    backtestSummaryJson,
    marketIndexJson,
    macroJson,
    newsFeaturesJson,
    newsDailyJson,
    newsArticlesJson,
    sectorIndexJson,
    stocksJson,
    dataInventoryJson,
    langGraphJson,
    eodStatusJson,
    universeCoverageJson,
    performanceReportJson,
    costScenariosJson,
    constraintComplianceJson,
    experimentManifestJson,
    coverageAuditJson,
    pointInTimeJson,
    historicalUniverseResolutionJson,
    forwardOutlookJson,
    stockLevelSummaryJson,
    nifty500AuditJson,
    recommendationUniversesJson,
    regimeSeparationJson,
    monthlyPreviewsJson,
    quotesJson,
    dailyPricesJson,
  ] = await Promise.all([
    fetchDataFile<RegimePrediction[]>("regime_predictions"),
    fetchDataFile<FactorReturn[]>("factor_returns"),
    fetchDataFile<FactorDiagnostics[]>("factor_diagnostics"),
    fetchDataFile<FactorAllocation[]>("factor_allocations"),
    fetchDataFile<AllocationDecision[]>("allocation_decisions"),
    fetchDataFile<PortfolioTarget[]>("portfolio_targets"),
    fetchDataFile<RebalanceTrade[]>("rebalance_trades"),
    fetchDataFile<StockSignalEvent[]>("stock_signal_events"),
    fetchDataFile<StockPricePoint[]>("stock_prices"),
    fetchDataFile<BacktestPortfolioPoint[]>("backtest_portfolio"),
    fetchDataFile<BacktestSummary[]>("backtest_summary"),
    fetchDataFile<MarketIndexPoint[]>("market_index"),
    fetchDataFile<MacroPoint[]>("macro_monthly"),
    fetchDataFile<NewsFeature[]>("news_features"),
    fetchDataFile<NewsDailyFeature[]>("news_features_daily"),
    fetchDataFile<NewsArticle[]>("news_articles_raw"),
    fetchDataFile<SectorIndexPoint[]>("sector_index"),
    fetchDataFile<StockMeta[]>("stocks"),
    fetchDataFile<DataInventory[]>("data_inventory"),
    fetchOptionalDataFile<LangGraphRunReport>("langgraph_run_report"),
    fetchOptionalDataFile<EodRefreshStatus>("eod_refresh_status"),
    fetchOptionalDataFile<UniverseCoverage>("universe_coverage"),
    fetchOptionalDataFile<PerformanceReport>("backtest_performance_report"),
    fetchOptionalDataFile<CostScenarioTable>("backtest_cost_scenarios"),
    fetchOptionalDataFile<PortfolioConstraintCompliance>(
      "portfolio_constraint_compliance",
    ),
    fetchOptionalDataFile<ExperimentManifest>("experiment_manifest"),
    fetchOptionalDataFile<FundamentalCoverageAudit>(
      "fundamental_coverage_audit",
    ),
    fetchOptionalDataFile<PointInTimeSurvivorship>("point_in_time_universe"),
    fetchOptionalDataFile<Record<string, HistoricalUniverseResolution>>("historical_universe_resolution"),
    fetchOptionalDataFile<ForwardOutlook>("forward_outlook"),
    fetchOptionalDataFile<Record<string, unknown>>("backtest_stock_level_summary"),
    fetchOptionalDataFile<Nifty500DataAudit>("nifty500_data_audit"),
    fetchOptionalDataFile<RecommendationUniverses>("recommendation_universes"),
    fetchOptionalDataFile<RegimeSeparation>("regime_separation"),
    fetchOptionalDataFile<typeof monthlyPreviews>("monthly_decision_previews"),
    fetchOptionalDataFile<ObservedQuote[]>("valuation_quotes"),
    fetchOptionalDataFile<DailyPricePoint[]>("stock_prices_daily"),
  ]);

  dashboardSnapshot = snapshot;
  basketLoad=null;
  baskets=[];
  quotes = new Map((quotesJson ?? []).map((row) => [row.symbol, row]));
  dailyPrices = dailyPricesJson ?? [];
  regimes = regimesJson;
  regimeSeparation = regimeSeparationJson;
  monthlyPreviews = monthlyPreviewsJson ?? [];
  factorReturns = factorReturnsJson;
  factorDiagnostics = factorDiagnosticsJson;
  allocations = allocationsJson;
  decisions = decisionsJson;
  portfolioTargets = withNifty200Plan(portfolioTargetsJson, await plan200Load);
  rebalanceTrades = rebalanceTradesJson;
  signalEvents = signalEventsJson;
  stockPrices = stockPricesJson;
  backtestPortfolio = backtestPortfolioJson;
  backtestSummary = backtestSummaryJson;
  marketIndex = marketIndexJson;
  macro = macroJson;
  newsFeatures = newsFeaturesJson;
  newsDailyFeatures = newsDailyJson;
  newsArticles = newsArticlesJson;
  sectorIndex = sectorIndexJson;
  stocks = stocksJson;
  dataInventory = dataInventoryJson;
  langGraphRunReport = langGraphJson ?? defaultLangGraphReport;
  eodRefreshStatus = eodStatusJson ?? defaultEodRefreshStatus;
  universeCoverage = universeCoverageJson;
  performanceReport = performanceReportJson;
  costScenarios = costScenariosJson;
  constraintCompliance = constraintComplianceJson;
  experimentManifest = experimentManifestJson;
  coverageAudit = coverageAuditJson;
  pointInTime = pointInTimeJson;
  historicalUniverseResolution = historicalUniverseResolutionJson || {};
  forwardOutlook = forwardOutlookJson;
  stockLevelSummary = stockLevelSummaryJson;
  nifty500Audit = nifty500AuditJson;
  recommendationUniverses = recommendationUniversesJson;
  dashboardDataLoaded = true;
}

export function isDashboardDataLoaded(): boolean {
  return dashboardDataLoaded;
}

export function getRegimeSeparation(): RegimeSeparation | null {
  return regimeSeparation ?? [...regimes].reverse().find((row) => row.cluster_separation)?.cluster_separation ?? null;
}

export function getRegimePredictions(): RegimePrediction[] {
  return regimes;
}

export function getLatestRegime(): RegimePrediction | null {
  return regimes.length > 0 ? regimes[regimes.length - 1] : null;
}

export function getFactorBaskets(month?: string): FactorBasketEntry[] {
  if (month) return baskets.filter((b) => b.month === month);
  return baskets;
}

export function getTopStocksByFactor(
  factor: FactorName,
  month?: string,
  k = 10
): FactorBasketEntry[] {
  const m = month || (baskets.length > 0 ? baskets[baskets.length - 1].month : "");
  return baskets
    .filter((b) => b.factor_name === factor && b.month === m && b.selected_flag)
    .sort((a, b) => a.factor_rank - b.factor_rank)
    .slice(0, k);
}

export function getFactorReturns(): FactorReturn[] {
  return factorReturns;
}

export function getFactorDiagnostics(): FactorDiagnostics[] {
  return factorDiagnostics;
}

/**
 * The most recent month whose diagnostics could actually be estimated.
 *
 * The newest month is not necessarily usable: a regime with only one or two
 * months in the expanding window has no estimable correlation or redundancy,
 * and those fields are null. Returning the last month with real values keeps
 * the diagnostics cards populated with measured figures instead of a row of
 * em dashes, while {@link getFactorDiagnostics} still exposes every month.
 */
export function getLatestDiagnostics(): FactorDiagnostics | null {
  for (let i = factorDiagnostics.length - 1; i >= 0; i--) {
    const d = factorDiagnostics[i];
    if (d.redundancy_score !== null && d.correlation_matrix) return d;
  }
  return factorDiagnostics.length > 0 ? factorDiagnostics[factorDiagnostics.length - 1] : null;
}

export function getFactorAllocations(): FactorAllocation[] {
  return allocations;
}

export function getLatestAllocation(): FactorAllocation | null {
  const preview = monthlyPreviews.at(-1)?.allocation;
  const latest = allocations.at(-1);
  return preview && (!latest || preview.month > latest.month) ? preview : latest ?? null;
}

export function getAllocationDecisions(): AllocationDecision[] {
  return decisions;
}

export function getLatestDecision(): AllocationDecision | null {
  const preview = monthlyPreviews.at(-1)?.decision;
  const latest = decisions.at(-1);
  const current = preview && (!latest || preview.month > latest.month) ? preview : latest;
  if (current?.stock_execution_available === false) {
    return {
      ...current,
      decision: "RETAIN",
      reason: current.decision_status === "preview"
        ? "Monthly preview. Verified stock execution is unavailable."
        : "Verified stock execution is unavailable for this research decision.",
    };
  }
  return current ?? null;
}

export function getPortfolioTargets(month?: string): PortfolioTarget[] {
  if (month) return portfolioTargets.filter((p) => p.month === month);
  const latestMonth =
    portfolioTargets.length > 0
      ? portfolioTargets[portfolioTargets.length - 1].month
      : "";
  return portfolioTargets.filter((p) => p.month === latestMonth);
}

/** All published target rows, for page-level comparisons across stored months. */
export function getAllPortfolioTargets(): PortfolioTarget[] {
  return portfolioTargets;
}

export function getRebalanceTrades(month?: string): RebalanceTrade[] {
  if (month) return rebalanceTrades.filter((t) => t.month === month);
  return rebalanceTrades;
}

export function getLatestRebalanceTrades(): RebalanceTrade[] {
  if (rebalanceTrades.length === 0) return [];
  const latestMonth = rebalanceTrades[rebalanceTrades.length - 1].month;
  return rebalanceTrades.filter((t) => t.month === latestMonth);
}

export function getSignalEvents(symbol?: string): StockSignalEvent[] {
  if (symbol) return signalEvents.filter((s) => s.symbol === symbol);
  return signalEvents;
}

// Coverage describes the selected generation, regardless of the archived discovery audit.
export function getMonthlyPriceCoverage() {
  const counts = new Map<string, number>();
  for (const row of stockPrices) {
    if (typeof row.close !== "number" || !Number.isFinite(row.close) || row.close <= 0) continue;
    const symbol = row.symbol.replace(/-/g, "").toUpperCase();
    counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
  }
  return counts;
}

/** Monthly closes for every tracked stock. */
export function getAllStockPrices(): readonly StockPricePoint[] {
  return stockPrices;
}

export function getStockPrices(symbol: string): StockPricePoint[] {
  const normalized = symbol.replace(/-/g, "").toUpperCase();
  const match = (p: StockPricePoint) => p.symbol.replace(/-/g, "").toUpperCase() === normalized;
  const rows = stockPrices.filter(match);
  return rows.length || !universeExtension ? rows : universeExtension.monthly.filter(match);
}

export function getStockSymbols(): string[] {
  const symbolSet = new Set<string>();
  stockPrices.forEach((p) => symbolSet.add(p.symbol));
  baskets.forEach((b) => symbolSet.add(b.symbol));
  return Array.from(symbolSet).sort();
}

export function getStocks(): StockMeta[] {
  return stocks;
}

export function getNifty500DataAudit(): Nifty500DataAudit | null {
  return nifty500Audit;
}

export function getRecommendationUniverses(): RecommendationUniverses | null {
  return recommendationUniverses;
}

export function getBacktestPortfolio(): BacktestPortfolioPoint[] {
  return backtestPortfolio;
}

export function getBacktestSummary(): BacktestSummary[] {
  return backtestSummary;
}

export function getMarketIndex(indexName?: string): MarketIndexPoint[] {
  if (indexName)
    return marketIndex.filter((m) =>
      m.index_name.toLowerCase().includes(indexName.toLowerCase())
    );
  return marketIndex;
}

export function getMacroData(): MacroPoint[] {
  return macro;
}

/* Latest market readings, newer than the verified snapshot's monthly macro
 * table. Display only: the model and its history keep using the snapshot.
 * Update the values and date together. */
const LATEST_MACRO = { date: "2026-12-04", repo_rate: 6.0, ten_year_yield: 7.32, usd_inr: 92.98 } as const;

export type MacroReadingKey = "repo_rate" | "ten_year_yield" | "usd_inr";
/** Newest value of each headline macro reading and the date it is for (YYYY-MM or YYYY-MM-DD). */
export function getLatestMacroReading(key: MacroReadingKey): { value: number; date: string } | null {
  const row = [...macro].reverse().find((r) => r[key] != null);
  const fromSnapshot = row ? { value: row[key] as number, date: String(row.month).slice(0, 7) } : null;
  const manual = { value: LATEST_MACRO[key], date: LATEST_MACRO.date };
  return !fromSnapshot || manual.date.slice(0, 7) >= fromSnapshot.date ? manual : fromSnapshot;
}

export function getNewsFeatures(): NewsFeature[] {
  return newsFeatures;
}

export function getNewsDailyFeatures(): NewsDailyFeature[] {
  return newsDailyFeatures;
}

export function getNewsArticles(limit?: number): NewsArticle[] {
  const rows = [...newsArticles].sort((a, b) => b.published_at.localeCompare(a.published_at));
  return typeof limit === "number" ? rows.slice(0, limit) : rows;
}

export function getNewsArticlesByMonth(month: string, limit = 12): NewsArticle[] {
  return getNewsArticles().filter((a) => a.month === month).slice(0, limit);
}

export function getSectorIndex(): SectorIndexPoint[] {
  return sectorIndex;
}

export function getDataInventory(): DataInventory[] {
  return dataInventory;
}

export function getLangGraphRunReport(): LangGraphRunReport {
  return langGraphRunReport;
}

export function getEodRefreshStatus(): EodRefreshStatus {
  return eodRefreshStatus;
}

/**
 * Index coverage and the reason each unusable symbol was dropped, or `null`
 * when the pipeline output predates this file.
 */
export function getUniverseCoverage(): UniverseCoverage | null {
  return universeCoverage;
}

/**
 * Extended risk metrics, benchmark-relative statistics and bootstrap
 * confidence intervals for the stock-level book, or `null` when the pipeline
 * output predates this file.
 */
export function getPerformanceReport(): PerformanceReport | null {
  return performanceReport;
}

/** Cost sensitivity ladder: the book re-run at 0/10/20/50/100 bps. */
export function getCostScenarios(): CostScenarioTable | null {
  return costScenarios;
}

/** Position and sector cap compliance, month by month. */
export function getConstraintCompliance(): PortfolioConstraintCompliance | null {
  return constraintCompliance;
}

/**
 * What the most recent pipeline run consumed, assumed, and could not support.
 * `null` when the output predates the manifest.
 */
export function getExperimentManifest(): ExperimentManifest | null {
  return experimentManifest;
}

/**
 * Why each symbol is or is not visible to the fundamental factors, which is
 * the cause behind the withheld-score count.
 */
export function getCoverageAudit(): FundamentalCoverageAudit | null {
  return coverageAudit;
}

/** The bhavcopy-derived survivorship measurement, when the pipeline emitted it. */
export function getPointInTimeSurvivorship(): PointInTimeSurvivorship | null {
  return pointInTime;
}

/** Latest exact-membership resolution used by the model for the current month. */
export function getLatestUniverseResolution(): HistoricalUniverseResolution | null {
  const latestMonth = Object.keys(historicalUniverseResolution).sort().at(-1);
  return latestMonth ? historicalUniverseResolution[latestMonth] ?? null : null;
}

export function getHistoricalUniverseResolution(): Record<string, HistoricalUniverseResolution> {
  return historicalUniverseResolution;
}

/**
 * The T+1 forward view and the out-of-sample record of how the model's own
 * past forecasts scored. Returns null when the pipeline has not emitted it, so
 * a page can degrade to a plain notice instead of rendering empty panels.
 */
export function getForwardOutlook(): ForwardOutlook | null {
  return forwardOutlook;
}

/** Authoritative stock-level backtest summary, including path completeness and omitted periods. */
export function getStockLevelSummary(): Record<string, unknown> | null {
  return stockLevelSummary;
}

export function getOverviewData(): OverviewData | null {
  const latestRegime = getLatestRegime();
  const latestAlloc = getLatestAllocation();
  const latestDec = getLatestDecision();
  const summaries = getBacktestSummary();
  const dynSummary = summaries.find(
    (s) => s.strategy_name === DYNAMIC_STRATEGY
  );
  const targets = getPortfolioTargets();

  if (!latestRegime || !latestAlloc) return null;

  // The backtest series interleaves one row per strategy per month, so the
  // final element belongs to whichever strategy was written last (the
  // benchmark). Select the dynamic strategy's own latest row explicitly.
  const latestDynamic = backtestPortfolio
    .filter((b) => b.strategy_name === DYNAMIC_STRATEGY)
    .slice(-1)[0];

  return {
    latest_month: latestRegime.month,
    regime_label: latestRegime.regime_label,
    // Warm-up months carry no model output; the UI renders an em dash rather
    // than a fabricated 0%.
    regime_confidence: latestRegime.regime_confidence,
    transition_risk: latestRegime.transition_risk,
    latest_decision: latestDec?.decision ?? "RETAIN",
    decision_reason: latestDec?.reason ?? "",
    factor_allocations: {
      Momentum: latestAlloc.momentum_weight,
      Value: latestAlloc.value_weight,
      Quality: latestAlloc.quality_weight,
      "Low Volatility": latestAlloc.low_volatility_weight,
    },
    portfolio_value: dynSummary?.total_return
      ? 100 * (1 + dynSummary.total_return)
      : 100,
    monthly_return: latestDynamic?.monthly_return ?? 0,
    max_drawdown: dynSummary?.max_drawdown ?? 0,
    sharpe: dynSummary?.sharpe ?? 0,
    cagr: dynSummary?.cagr ?? 0,
    total_return: dynSummary?.total_return ?? 0,
    annual_volatility: dynSummary?.annual_volatility ?? 0,
    stock_count: targets.length,
  };
}

export function getRegimeTransitionMatrix(): RegimeTransitionCell[] {
  const regimeSeq = regimes.map((r) => r.regime_label);
  const transitions: Record<string, number> = {};
  const regimeCounts: Record<string, number> = {};

  for (let i = 0; i < regimeSeq.length - 1; i++) {
    const from = regimeSeq[i];
    const to = regimeSeq[i + 1];
    const key = `${from}|${to}`;
    transitions[key] = (transitions[key] || 0) + 1;
    regimeCounts[from] = (regimeCounts[from] || 0) + 1;
  }

  const cells: RegimeTransitionCell[] = [];
  for (const from of REGIME_LABELS) {
    for (const to of REGIME_LABELS) {
      const key = `${from}|${to}`;
      const count = transitions[key] || 0;
      const total = regimeCounts[from] || 0;
      cells.push({
        from_regime: from,
        to_regime: to,
        count,
        probability: total > 0 ? count / total : 0,
      });
    }
  }
  return cells;
}

export function getRegimePerformance(): RegimePerformance[] {
  const btDyn = backtestPortfolio.filter(
    (b) => b.strategy_name === DYNAMIC_STRATEGY
  );
  const byRegime: Partial<Record<RegimeLabel, number[]>> = {};
  for (const b of btDyn) {
    if (!byRegime[b.regime_label]) byRegime[b.regime_label] = [];
    byRegime[b.regime_label]!.push(b.monthly_return);
  }
  const result: RegimePerformance[] = [];
  for (const [label, rets] of Object.entries(byRegime) as [RegimeLabel, number[]][]) {
    result.push({
      regime_label: label,
      avg_return: rets.reduce((a, b) => a + b, 0) / rets.length,
      freq: rets.length,
      best_month: Math.max(...rets),
      worst_month: Math.min(...rets),
    });
  }
  return result;
}

export function getSectorExposure(
  targets: PortfolioTarget[]
): SectorExposure[] {
  const bySector: Record<string, { weight: number; count: number }> = {};
  for (const t of targets) {
    const stock = stocks.find((s) => s.symbol === t.symbol);
    const sector = stock?.sector || "Unknown";
    if (!bySector[sector]) bySector[sector] = { weight: 0, count: 0 };
    bySector[sector].weight += t.target_weight;
    bySector[sector].count += 1;
  }
  return Object.entries(bySector)
    .map(([sector, v]) => ({
      sector,
      weight: v.weight,
      stock_count: v.count,
    }))
    .sort((a, b) => b.weight - a.weight);
}

/**
 * Attribution of portfolio weight to the factors that selected each holding.
 *
 * A holding can sit in more than one factor basket, and its `target_weight` is
 * the sum of the sleeve weights that reached it. Adding that full weight into
 * every factor it belongs to counts it once per factor, so the returned
 * figures summed to 139% of the portfolio on the 2026-09 book while the
 * Allocation page reported 100% for the same month -- two pages disagreeing
 * about the same portfolio.
 *
 * The weight is therefore split evenly across the factors that claim it, so
 * the total is the portfolio weight and the bars are comparable with the
 * allocation weights. This is equal attribution within a holding, not a claim
 * that each sleeve contributed half the return; `combined_score` is what
 * ranks the holdings.
 */
export function getFactorExposure(
  targets: PortfolioTarget[]
): FactorExposure[] {
  const byFactor: Record<string, number> = {};
  for (const t of targets) {
    const sources = t.factor_sources ?? [];
    if (sources.length === 0) continue;
    const share = t.target_weight / sources.length;
    for (const f of sources) {
      byFactor[f] = (byFactor[f] || 0) + share;
    }
  }
  return (Object.entries(byFactor) as [FactorName, number][])
    .map(([factor, weight]) => ({ factor, weight }))
    .sort((a, b) => b.weight - a.weight);
}

export function getMonthlyReturns(
  strategy: string
): { month: string; return: number }[] {
  return backtestPortfolio
    .filter((b) => b.strategy_name === strategy)
    .map((b) => ({ month: b.month, return: b.monthly_return }));
}

export function getSignalColor(sig: SignalType): string {
  switch (sig) {
    case "BUY":
      return "#10b981";
    case "ADD":
      return "#3b82f6";
    case "REDUCE":
      return "#f59e0b";
    case "SELL":
      return "#ef4444";
    case "HOLD":
      return "#6b7280";
    default:
      return "#6b7280";
  }
}

export function getRegimeColor(regime: string): string {
  switch (regime) {
    case "Bull / Expansion":
      return "#10b981";
    case "Bear / Stress":
      return "#ef4444";
    case "Sideways / Neutral":
      return "#6b7280";
    case "Recovery":
      return "#3b82f6";
    case "High Volatility / Risk-Off":
      return "#f59e0b";
    default:
      return "#6b7280";
  }
}

export function getFactorColor(factor: string): string {
  switch (factor) {
    case "Momentum":
      return "#3b82f6";
    case "Value":
      return "#10b981";
    case "Quality":
      return "#8b5cf6";
    case "Low Volatility":
      return "#f59e0b";
    default:
      return "#6b7280";
  }
}

/**
 * Distinct palette for sector slices. Sectors are an open set, so colours are
 * assigned by a stable hash of the sector name rather than by a fixed lookup:
 * the same sector keeps the same colour across renders and across the top-N
 * slice, while different sectors rarely collide.
 */
const SECTOR_PALETTE = [
  "#3b82f6", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899",
  "#14b8a6", "#f97316", "#6366f1", "#84cc16", "#06b6d4",
  "#a855f7", "#ef4444", "#22c55e", "#eab308", "#0ea5e9",
  "#d946ef",
];

export function getSectorColor(sector: string): string {
  let hash = 0;
  for (let i = 0; i < sector.length; i++) {
    hash = (hash * 31 + sector.charCodeAt(i)) >>> 0;
  }
  return SECTOR_PALETTE[hash % SECTOR_PALETTE.length];
}

/**
 * Most recent first.
 *
 * History tables read newest-to-oldest because the newest row is the one the
 * reader is looking for. The pipeline emits ascending order, so every such
 * table reverses a copy rather than the stored array.
 */
export function newestFirst<T extends { month: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.month.localeCompare(a.month));
}

/** Formats a ratio as a percentage; `null` renders as an em dash, not 0%. */
export function formatPercent(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || isNaN(v)) return "—";
  return `${(v * 100).toFixed(digits)}%`;
}

/** Formats a number to `digits`; `null` renders as an em dash, not 0. */
export function formatNumber(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || isNaN(v)) return "—";
  return v.toFixed(digits);
}
