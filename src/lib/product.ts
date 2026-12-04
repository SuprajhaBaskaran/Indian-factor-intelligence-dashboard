import type {
  AllocationDecision,
  BacktestSummary,
  FactorAllocation,
} from "@/types";
import {
  formatPercent,
  getBacktestSummary,
  getAllocationDecisions,
  getEodRefreshStatus,
  getLatestAllocation,
  getLatestDecision,
  getLatestRegime,
  getNewsDailyFeatures,
  getPortfolioTargets,
  getSectorExposure,
  getStocks,
  getObservedQuote,
  getDailyStockPrices,
  getSnapshotStatus,
  getNewsArticles,
} from "@/lib/data";
// User-specific holdings and cash are managed through useUserData/Supabase.

import { evaluatePortfolio, type PortfolioContext } from "./portfolioEngine";
import { humanizeReasonList } from "./reasonText";
import { type Holding, type RiskPreference } from "./portfolioInputs";
export type UserHolding = Holding;

export const excludedSymbols = [
  "ENRIN",
  "GROWW",
  "HDFCLIFE",
  "ICICIAMC",
  "ICICIGI",
  "LENSKART",
  "LGEINDIA",
  "MCX",
  "SBILIFE",
  "TATACAP",
  "TMCV",
];

export interface RiskAssessment {
  status: "Normal" | "Caution" | "Danger" | "Extreme";
  score: number;
  executionMode: "Full Execute" | "Stagger Buys" | "Pause New Buys" | "Defensive";
  triggers: string[];
  summary: string;
}

export interface TradePlanRow {
  symbol: string;
  currentQuantity: number;
  targetQuantity: number | null;
  proposedQuantity: number | null;
  monthlyTradeQuantity: number;
  finalTradeQuantity: number;
  latestPrice: number | null;
  currentValue: number | null;
  targetValue: number;
  tradeValue: number;
  targetWeight: number;
  action: "BUY" | "ADD" | "SELL" | "REDUCE" | "HOLD" | "PAUSED" | "WITHHELD";
  reason: string;
  factorReason: string;
  sector: string;
}

export interface PortfolioPreview {
  rows: TradePlanRow[];
  portfolioValue: number | null;
  intelligence: ReturnType<typeof evaluatePortfolio>;
  investedAfter: number;
  cashAfter: number | null;
  stockCountAfter: number;
  newStocks: number;
  fullExits: number;
  largestHolding: TradePlanRow | null;
  largestSector: { sector: string; weight: number } | null;
  warnings: string[];
}

export interface CashDeploymentRow {
  symbol: string;
  quantity: number;
  latestPrice: number;
  buyValue: number;
  modelValue: number;
  modelWeight: number;
  reason: string;
}

export interface CashDeploymentPlan {
  rows: CashDeploymentRow[];
  totalUsed: number;
  cashLeft: number;
  minimumNeeded: number;
  minimumNeededSymbol: string | null;
  action: "Deploy" | "Stagger" | "Wait";
  message: string;
}

export function getLatestPrice(symbol: string): number | null {
  const quote = getObservedQuote(symbol);
  return quote.valuation_permitted && quote.raw_price != null && Number.isFinite(quote.raw_price) && quote.raw_price > 0
    ? quote.raw_price : null;
}

export function assessDailyRisk(): RiskAssessment {
  const allocation = getLatestAllocation();
  const eod = getEodRefreshStatus();
  const latestDailyNews = [...getNewsDailyFeatures()].sort((a, b) => b.date.localeCompare(a.date))[0];
  const triggers: string[] = [];
  let score = 0;

  if (allocation && allocation.turnover >= 0.9) {
    score += 2;
    triggers.push(`Large monthly change: ${formatPercent(allocation.turnover, 0)} of weights are changing.`);
  } else if (allocation && allocation.turnover >= 0.6) {
    score += 1;
    triggers.push(`Meaningful monthly change: ${formatPercent(allocation.turnover, 0)} turnover.`);
  }

  const confidence = allocation?.regime_confidence;
  if (confidence != null && confidence < 0.45) {
    score += 2;
    triggers.push("Model confidence is low.");
  } else if (confidence != null && confidence < 0.6) {
    score += 1;
    triggers.push("Model confidence is moderate.");
  }

  const newsStress = allocation?.news_stress_score ?? latestDailyNews?.negative_ratio ?? 0;
  if (newsStress >= 0.8) {
    score += 2;
    triggers.push(`News stress is high at ${formatPercent(newsStress, 0)}.`);
  } else if (newsStress >= 0.6) {
    score += 1;
    triggers.push(`News stress is elevated at ${formatPercent(newsStress, 0)}.`);
  }

  if (eod.status && !["ok", "not_loaded"].includes(eod.status)) {
    score += 1;
    triggers.push(`Data refresh status is ${eod.status}.`);
  }

  let status: RiskAssessment["status"] = "Normal";
  if (score >= 6) status = "Extreme";
  else if (score >= 4) status = "Danger";
  else if (score >= 2) status = "Caution";

  const executionMode =
    status === "Normal"
      ? "Full Execute"
      : status === "Caution"
      ? "Stagger Buys"
      : status === "Danger"
      ? "Pause New Buys"
      : "Defensive";

  const summary =
    status === "Normal"
      ? "Execute the monthly plan normally."
      : status === "Caution"
      ? "Execute sells and reductions, but stagger new buys."
      : status === "Danger"
      ? "Pause new buys today; execute only risk-reducing trades."
      : "Use defensive execution only; pause buys and review exposure.";

  return {
    status,
    score,
    executionMode,
    triggers: triggers.length ? triggers : ["No major EOD risk triggers breached."],
    summary,
  };
}

export function snapshotPortfolioContext(now = new Date().toISOString()): PortfolioContext {
  const manifest = getSnapshotStatus()?.manifest;
  const decision = getLatestDecision();
  const model = manifest?.portfolio_target_contract;
  const stance = getAllocationDecisions().find(row=>row.month === decision?.month)?.decision ?? decision?.decision;
  const configured = model && model.signalMonth === decision?.month && decision.decision_status === "finalized" &&
    decision.stock_execution_available === true && manifest?.readiness.executable_portfolio_targets?.status === "ready";
  const sectors = new Map(getStocks().map((stock) => [stock.symbol, stock.sector ?? "Unknown"]));
  const risk = assessDailyRisk();
  return {
    snapshotId: manifest?.generation_id ?? null, modelVersion: manifest?.model_configuration_version ?? null,
    modelRunId: configured ? model.modelRunId : undefined, cutoff: manifest?.information_cutoff ?? null, now,
    quoteClock: manifest?.quote_calendar_contract,
    strategic: {status: decision?.decision_status === "preview" ? "preview" : configured ? "finalized" : "unavailable",
      stance: stance ?? "Unavailable", verified: Boolean(configured),
      targets: configured ? getPortfolioTargets(model.signalMonth).map(row => ({
        symbol:row.symbol, weight:row.target_weight, sector:sectors.get(row.symbol) ?? "Unknown",
      })) : []},
    quote: getObservedQuote, sector: symbol => sectors.get(symbol) ?? "Unknown",
    history: symbol => ({
      closes: getDailyStockPrices(symbol),
      issuerEvidence: getNewsArticles().filter(a => a.entity_matches?.some(m => m.symbol === symbol && m.verification === "matched"))
        .map(a=>({url:a.url, publishedAt:a.published_at, title:a.title})),
    }),
    buyRestriction: risk.status !== "Normal",
  };
}

export function buildTradePlan(holdings: UserHolding[], cash = 0, minimumTradeValue = 1000,
                               preference: RiskPreference = "moderate", version: number | null = null): PortfolioPreview {
  const intelligence = evaluatePortfolio({holdings,cash,minimumTradeValue,preference,version}, snapshotPortfolioContext());
  const rows = intelligence.rows.map(row => ({
    symbol:row.symbol, currentQuantity:row.quantity, targetQuantity:row.desired, proposedQuantity:row.proposed,
    monthlyTradeQuantity:row.proposed ?? 0, finalTradeQuantity:row.feasible ?? 0, latestPrice:row.price === null ? null : row.price/100,
    currentValue:row.observedValue, targetValue:row.desired !== null && row.price !== null ? row.desired*row.price/100 : 0,
    tradeValue:Math.abs(row.feasible??0)*(row.price??0)/100,
    targetWeight:row.targetWeight, action:row.action, reason:humanizeReasonList(row.reasonCodes).join(" · "),
    factorReason:"Snapshot target evidence", sector:row.sector,
  }));
  const largestSector = Object.entries(intelligence.sectors).sort((a,b)=>b[1]-a[1])[0];
  return {
    intelligence,rows,portfolioValue:intelligence.total,
    investedAfter:intelligence.investedSubtotal+intelligence.costs.purchase-intelligence.costs.sale,
    cashAfter:intelligence.costs.settledAfter,stockCountAfter:rows.filter(r=>r.currentQuantity+r.finalTradeQuantity>0).length,
    newStocks:rows.filter(r=>r.currentQuantity===0 && r.finalTradeQuantity>0).length,
    fullExits:rows.filter(r=>r.currentQuantity>0 && r.currentQuantity===-r.finalTradeQuantity).length,
    largestHolding:intelligence.valuation==="verified_current" ? [...rows].filter(r=>r.currentQuantity>0)
      .sort((a,b)=>(b.currentValue??0)-(a.currentValue??0))[0]??null : null,
    largestSector:largestSector ? {sector:largestSector[0],weight:largestSector[1]} : null,
    warnings:humanizeReasonList(intelligence.reasons),
  };
}

export function buildCashDeploymentPlan(cash: number, candidateSymbols: string[] = [], minimumTradeValue = 1000,
                                        holdings: UserHolding[] = [], preference: RiskPreference = "moderate", version: number|null = null): CashDeploymentPlan {
  const result = evaluatePortfolio({holdings,cash,preference,version,minimumTradeValue,buyOnly:true,candidateSymbols},snapshotPortfolioContext());
  const rows = result.rows.flatMap(row => row.feasible && row.feasible>0 && row.price !== null ? [{
    symbol:row.symbol, quantity:row.feasible, latestPrice:row.price/100, buyValue:row.feasible*row.price/100,
    modelValue:(row.desired??0)*row.price/100, modelWeight:row.targetWeight, reason:humanizeReasonList(row.reasonCodes).join(" · "),
  }] : []);
  const minimum = result.proposalEligible ? result.rows.filter(r=>r.price!==null && r.targetWeight>0)
    .map(r=>Math.max(1,Math.ceil(minimumTradeValue*100/(r.price as number)))*(r.price as number)/100)
    .sort((a,b)=>a-b)[0] : undefined;
  return {rows,totalUsed:result.costs.purchase+result.costs.buyCost,cashLeft:result.costs.settledAfter??0,
    minimumNeeded:minimum??0,minimumNeededSymbol:null,action:rows.length?"Deploy":"Wait",
    message:result.reasons.length?humanizeReasonList(result.reasons).join(" · "):rows.length?"Feasible proposals based on settled cash and estimated costs.":"No purchase meets the applicable cash, minimum size and risk constraints."};
}

export function formatCurrency(value: number | null): string {
  if (value === null) return "Unavailable";
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

export function explainInvestorModel(regime:string|undefined, allocation:ReturnType<typeof getLatestAllocation>,
    decision:string|undefined, risk:string, eligible?:boolean) {
  const weights = allocation ? [
    ["Momentum",allocation.momentum_weight],["Value",allocation.value_weight],
    ["Quality",allocation.quality_weight],["Low volatility",allocation.low_volatility_weight],
  ] as const : [];
  const factors=weights.filter(([,weight])=>Number.isFinite(weight))
    .map(([name,weight])=>name+" "+Math.round(weight*100)+"%").join(", ");
  return [
    regime ? `Observed research regime: ${regime}.` : "The market regime is unavailable.",
    factors ? `Published factor allocation: ${factors}.` : "Factor weights are unavailable.",
    decision ? `Published strategic stance: ${decision}.` : "The strategic decision is unavailable.",
    `Market risk overlay: ${risk}.`,
    eligible===undefined ? "" : eligible ? "Review the eligible proposal and its cash constraints in My Plan."
      : "Personal proposals are withheld until verified prices and eligible targets are available.",
  ].filter(Boolean).join(" ");
}

export function tradePlanToCsv(rows: TradePlanRow[]): string {
  const headers = [
    "symbol",
    "you_have_qty",
    "model_wants_qty",
    "monthly_trade_qty",
    "final_trade_qty_today",
    "action",
    "latest_price",
    "trade_value",
    "target_weight",
    "reason",
  ];
  const escape = (value: unknown) => {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const body = rows.map((row) =>
    [
      row.symbol,
      row.currentQuantity,
      row.targetQuantity,
      row.monthlyTradeQuantity,
      row.finalTradeQuantity,
      row.action,
      row.latestPrice?.toFixed(2) ?? "",
      row.tradeValue.toFixed(2),
      row.targetWeight.toFixed(6),
      row.reason,
    ]
      .map(escape)
      .join(",")
  );
  return [headers.join(","), ...body].join("\n");
}

export function downloadTextFile(filename: string, text: string): void {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function buildDeterministicExplanation(
  risk: RiskAssessment,
  rows: TradePlanRow[]
): string {
  if (!rows.length || rows.every((row) => row.action === "WITHHELD")) {
    return "Personalized proposals are withheld because verified inputs are incomplete. Holding research remains available where supported.";
  }
  const eligible = rows.filter(row => row.finalTradeQuantity!==0).length;
  return `${eligible} feasible proposal rows after verified quote, settlement and risk checks. Market overlay ${risk.status}. No orders were placed.`;
}

export function getDecisionSnapshot(): {
  decision: AllocationDecision | null;
  allocation: FactorAllocation | null;
  risk: RiskAssessment;
  latestMonth: string;
  latestEod: string;
} {
  const decision = getLatestDecision();
  const allocation = getLatestAllocation();
  const regime = getLatestRegime();
  return {
    decision,
    allocation,
    risk: assessDailyRisk(),
    latestMonth: regime?.month || decision?.month || allocation?.month || "—",
    latestEod: getSnapshotStatus()?.manifest.readiness.current_market_quotes?.observation_date ?? "—",
  };
}

export function getBenchmarkVerdicts(): {
  dynamic: BacktestSummary | undefined;
  staticMix: BacktestSummary | undefined;
  nifty: BacktestSummary | undefined;
  rows: { question: string; answer: string }[];
} {
  const summaries = getBacktestSummary();
  const dynamic = summaries.find((s) => s.strategy_name === "Dynamic Regime Factor Allocation");
  const staticMix = summaries.find((s) => s.strategy_name === "Static 25/25/25/25");
  const nifty = summaries.find((s) => s.strategy_name === "Nifty 200 Buy & Hold");

  return {
    dynamic,
    staticMix,
    nifty,
    rows: [
      {
        question: "Did it beat Nifty 200?",
        answer:
          dynamic?.cagr != null && nifty?.cagr != null
            ? dynamic.cagr > nifty.cagr
              ? "Yes, on CAGR in this backtest."
              : "No, Nifty 200 did better on CAGR."
            : "Full-period CAGR comparison unavailable because the return path is incomplete.",
      },
      {
        question: "Did it beat static factor mix?",
        answer:
          dynamic?.cagr != null && staticMix?.cagr != null
            ? dynamic.cagr > staticMix.cagr
              ? "Yes, dynamic allocation did better."
              : "No, the simple fixed factor mix did better."
            : "Full-period CAGR comparison unavailable because the return path is incomplete.",
      },
      {
        question: "Worst fall from peak",
        answer: dynamic?.max_drawdown != null ? formatPercent(dynamic.max_drawdown, 1) : "Withheld because the return path is incomplete.",
      },
      {
        question: "Blind auto-trading?",
        answer: "No. Review monthly decisions and daily risk status.",
      },
    ],
  };
}

export function scoreBacktestSummary(summary: BacktestSummary): number | null {
  if ([summary.cagr, summary.max_drawdown, summary.calmar, summary.sharpe, summary.avg_turnover].some((value) => value == null)) return null;
  const cagr = summary.cagr as number;
  const maxDrawdown = summary.max_drawdown as number;
  const calmar = summary.calmar as number;
  const sharpe = summary.sharpe as number;
  const turnover = summary.avg_turnover as number;
  const returnScore = Math.max(0, cagr) * 25;
  const drawdownScore = Math.max(0, 1 + maxDrawdown) * 20;
  const calmarScore = Math.max(0, calmar) * 15;
  const sharpeScore = Math.max(0, sharpe) * 15;
  const turnoverPenalty = Math.max(0, turnover) * 10;
  return returnScore + drawdownScore + calmarScore + sharpeScore - turnoverPenalty;
}

export function getModelComparisonRows() {
  return getBacktestSummary()
    .map((summary) => ({
      strategy: summary.strategy_name,
      score: scoreBacktestSummary(summary),
      cagr: summary.cagr,
      maxDrawdown: summary.max_drawdown,
      sharpe: summary.sharpe,
      calmar: summary.calmar,
      turnover: summary.avg_turnover,
    }))
    .filter((row): row is typeof row & { score: number } => row.score !== null)
    .sort((a, b) => b.score - a.score);
}

export function getCurrentSectorExposure() {
  return getSectorExposure(getPortfolioTargets());
}
