import type { ObservedQuote } from "@/types";
import { validEquityIsin, validateHoldings, type Holding, type RiskPreference } from "./portfolioInputs";
import { assessHoldingHealth, indiaDate, type HistoryEvidence } from "./holdingHealth";

export const portfolioRules = {
  version: "portfolio-v1",
  conservative: {holding: 0.035, sector: 0.20, reserve: 0.15},
  moderate: {holding: 0.045, sector: 0.25, reserve: 0.10},
  aggressive: {holding: 0.05, sector: 0.30, reserve: 0.05},
};
type Target = {symbol: string; weight: number; sector: string};
export interface PortfolioContext {
  snapshotId: string | null;
  modelVersion: string | null;
  modelRunId?: string;
  cutoff: string | null;
  now: string;
  quoteClock?: { expectedSession: string; verifiedThrough: string; checkedAt: string };
  strategic: {status: "unavailable" | "preview" | "finalized"; stance: string; verified: boolean; targets: Target[]};
  quote: (symbol: string) => ObservedQuote;
  history: (symbol: string) => HistoryEvidence;
  sector: (symbol: string) => string;
  buyRestriction?: boolean;
  simulation?: boolean;
}

export interface PortfolioRequest {
  holdings: Holding[];
  cash: number;
  preference: RiskPreference;
  horizonMonths?: number;
  version: number | null;
  minimumTradeValue?: number;
  feeBps?: number;
  slippageBps?: number;
  buyOnly?: boolean;
  candidateSymbols?: string[];
}

function decimalMoney(value: number) { return Number.isFinite(value) && value >= 0 && Number.isSafeInteger(Math.round(value * 100)); }

export function currentEligibleQuote(quote: ObservedQuote, holding: Holding | undefined, context: PortfolioContext) {
  const clock = context.quoteClock;
  const now = Date.parse(context.now);
  return Boolean(clock && Number.isFinite(now) && Date.parse(clock.checkedAt) <= now
    && now <= Date.parse(clock.verifiedThrough) && quote.session_date === clock.expectedSession
    && quote.freshness === "fresh" && quote.verification === "verified"
    && quote.valuation_permitted && typeof quote.isin === "string" && validEquityIsin(quote.isin)
    && quote.session_date && quote.identity_evidence?.source
    && quote.identity_evidence.effectiveFrom <= quote.session_date
    && quote.identity_evidence.effectiveThrough >= quote.session_date
    && (!holding || quote.symbol === holding.symbol)
    && (!holding?.isin || holding.isin === quote.isin)
    && quote.raw_price !== null && decimalMoney(quote.raw_price) && Math.round(quote.raw_price * 100) > 0);
}

export function evaluatePortfolio(request: PortfolioRequest, context: PortfolioContext) {
  const {holdings, rejected} = validateHoldings(request.holdings);
  const limits = portfolioRules[request.preference];
  const min = request.minimumTradeValue ?? 1000;
  const feeBps = request.feeBps ?? 20, slippageBps = request.slippageBps ?? 0;
  const friction = feeBps + slippageBps;
  const validInput = rejected.length === 0 && decimalMoney(request.cash) && decimalMoney(min) && Boolean(limits)
    && [feeBps,slippageBps].every((x) => Number.isFinite(x) && x >= 0) && friction <= 10000
    && (request.version == null || Number.isSafeInteger(request.version) && request.version >= 0)
    && (request.horizonMonths === undefined || Number.isSafeInteger(request.horizonMonths) && request.horizonMonths > 0);
  const cash = validInput ? Math.round(request.cash * 100) : null;
  const positions = new Map(holdings.map((h) => [h.symbol,h]));
  const targets = new Map(context.strategic.targets.map((t) => [t.symbol,t]));
  const validTargets = context.strategic.targets.length > 0 && targets.size === context.strategic.targets.length &&
    context.strategic.targets.every(t => /^[A-Z0-9][A-Z0-9&-]{0,29}$/.test(t.symbol) && !/-(BE|SM|BZ)$/.test(t.symbol) &&
      Number.isFinite(t.weight) && t.weight >= 0 && t.weight <= 1 && t.sector && t.sector !== "Unknown") &&
    context.strategic.targets.reduce((sum,t)=> sum+t.weight,0) <= 1.00000001;
  const symbols = [...new Set([...positions.keys(), ...targets.keys()])].sort();
  const quotes = new Map(symbols.map(symbol => [symbol, context.quote(symbol)]));
  const identities = new Map<string, number>();
  for (const quote of quotes.values()) {
    if (quote.isin && currentEligibleQuote(quote, undefined, context)) {
      identities.set(quote.isin, (identities.get(quote.isin) ?? 0) + 1);
    }
  }
  const rows = symbols.map((symbol) => {
    const holding = positions.get(symbol), quote = quotes.get(symbol)!;
    const sector = targets.get(symbol)?.sector ?? context.sector(symbol);
    const raw = quote.raw_price;
    const compatible = quote.symbol === symbol && (!holding?.isin || (quote.verification === "verified" && quote.isin === holding.isin));
    const price = compatible && raw !== null && decimalMoney(raw) && Math.round(raw*100) > 0 &&
      quote.session_date && quote.session_date <= indiaDate(context.cutoff ?? context.now) &&
      !["invalid_price","missing_price","unknown_symbol"].includes(quote.availability) ? Math.round(raw*100) : null;
    const identityConflict = !!quote.isin && (identities.get(quote.isin) ?? 0) > 1;
    const eligible = price !== null && !identityConflict && currentEligibleQuote(quote, holding, context);
    const quantity = holding?.quantity ?? 0;
    const knownValue = price !== null && Number.isSafeInteger(price * quantity) ? price * quantity : null;
    const health = assessHoldingHealth(context.history(symbol), context.cutoff ?? context.now);
    return {symbol, sector, quote, quantity, price, avgPrice:holding?.avgPrice ?? null, eligible, knownValue, health,
      review: "INSUFFICIENT_EVIDENCE", targetWeight: targets.get(symbol)?.weight ?? 0,
      weight: null as number | null, investedWeight: null as number | null, drift: null as number | null,
      desired: null as number | null, proposed: null as number | null, feasible: null as number | null,
      action: "WITHHELD" as "WITHHELD"|"HOLD"|"BUY"|"ADD"|"SELL"|"REDUCE"|"PAUSED",
      reasonCodes: [...health.reasonCodes, ...(!eligible ? quote.reason_codes : []), ...(identityConflict ? ["AMBIGUOUS_SECURITY_IDENTITY"] : [])]};
  });
  const held = rows.filter(r=>r.quantity>0);
  const unpriced = held.filter(r=>r.knownValue===null).map(r=>r.symbol);
  const knownSubtotal = held.reduce((sum,r)=>sum+(r.knownValue??0),0);
  const costed = held.filter(row=>row.avgPrice!==null);
  const acquisitionSubtotal = costed.reduce((sum,row)=>sum+(row.avgPrice??0)*row.quantity,0);
  const acquisitionCost = costed.length===held.length && rejected.length===0 ? acquisitionSubtotal : null;
  const unrealizedPnl = held.length>0 && unpriced.length===0 && acquisitionCost!==null
    ? knownSubtotal/100-acquisitionCost : null;
  const valueKnown = validInput && unpriced.length === 0 && cash !== null && Number.isSafeInteger(knownSubtotal + cash);
  const nav = valueKnown && cash !== null ? knownSubtotal + cash : null;
  const valuation = !validInput ? "unavailable" : unpriced.length ? held.length === unpriced.length ? "unavailable" : "partial"
    : nav === null ? "unavailable" : held.every(r=>r.eligible) ? "verified_current" : "dated_observation";
  const sectors: Record<string,number> = Object.create(null);
  const observationsAligned = held.length > 0 && new Set(held.map(r=>r.quote.session_date)).size === 1;
  const weightBasis = valuation === "verified_current" ? "verified_current"
    : valuation === "dated_observation" && observationsAligned ? "same_session_observation" : "unavailable";
  const strategyEligible = context.strategic.status === "finalized" && context.strategic.verified && validTargets &&
    Boolean(context.snapshotId && context.modelVersion && context.modelRunId && context.cutoff &&
      Date.parse(context.cutoff) <= Date.parse(context.now));
  for (const r of rows) {
    if (weightBasis !== "unavailable" && nav && r.knownValue !== null) {
      r.weight = r.knownValue/nav;
      r.investedWeight = knownSubtotal ? r.knownValue/knownSubtotal : null;
      sectors[r.sector] = (sectors[r.sector] ?? 0) + r.weight;
      if (strategyEligible && weightBasis === "verified_current") r.drift = r.targetWeight-r.weight;
    }
  }
  for (const r of rows) {
    if (r.quantity && limits && ((r.weight ?? 0) > limits.holding || (sectors[r.sector] ?? 0) > limits.sector)) {
      r.review = "REVIEW_CONCENTRATION"; r.reasonCodes.push(weightBasis==="verified_current"?"PERSONAL_CONCENTRATION_LIMIT":"DATED_OBSERVATIONAL_CONCENTRATION");
    } else if (r.health.status === "ELEVATED_RISK" || r.health.status === "WEAKENING") r.review = "REVIEW_DETERIORATION";
    else if (r.health.status === "INSUFFICIENT_EVIDENCE") r.review = "INSUFFICIENT_EVIDENCE";
    else r.review = "NO_REVIEW_REQUIRED";
  }
  const reasons: string[] = [];
  if (!validInput) reasons.push("INVALID_PORTFOLIO_INPUT");
  if (!strategyEligible) reasons.push(context.strategic.status === "preview" ? "PREVIEW_TARGETS_INELIGIBLE" : "VERIFIED_TARGETS_UNAVAILABLE");
  if (valuation !== "verified_current" || rows.some(r=>!r.eligible || r.sector === "Unknown")) reasons.push("REQUIRED_EXECUTION_QUOTES_OR_SECTORS_UNAVAILABLE");
  if (rows.some(r=>!r.quote.execution_planning_permitted)) reasons.push("EXECUTION_PERMISSION_UNAVAILABLE");
  if (!nav) reasons.push("NO_VERIFIED_POSITIVE_PORTFOLIO_VALUE");
  let purchase=0, sale=0, buyCost=0, sellCost=0, settled=cash??0;
  let postWeights: Record<string,number> | null = null;
  const eligible = reasons.length === 0;
  if (eligible && nav !== null && cash !== null) {
    const reserve = Math.ceil(nav * limits.reserve);
    const cost = (gross: number) => Math.ceil(gross * friction / 10000);
    const minimum = Math.ceil(min * 100);
    const remaining = new Map<string,number>();
    for (const row of rows) {
      const price = row.price as number;
      row.desired = Math.floor(nav * Math.min(limits.holding,row.targetWeight)/price);
      row.proposed = row.desired-row.quantity;
      row.feasible = 0;
      const canReduce = !request.buyOnly && row.proposed < 0 && -row.proposed * price >= minimum;
      if (canReduce) {
        const gross = -row.proposed*price, charge = cost(gross);
        if (settled-charge >= reserve) {
          row.feasible = row.proposed;
          sale += gross; sellCost += charge; settled -= charge;
        }
      }
      remaining.set(row.symbol,row.quantity+row.feasible);
    }
    const candidates = new Set(request.candidateSymbols ?? []);
    const buyRows = rows.filter(r=>(r.proposed??0)>0 && (!candidates.size || candidates.has(r.symbol)))
      .sort((a,b)=> (b.drift??0)-(a.drift??0) || b.targetWeight-a.targetWeight || a.symbol.localeCompare(b.symbol));
    for (const row of context.buyRestriction ? [] : buyRows) {
      const price = row.price as number;
      const sectorValue = rows.filter(r=>r.sector===row.sector).reduce((s,r)=>s+(remaining.get(r.symbol)??0)*(r.price as number),0);
      let low=0, high=Math.min(row.proposed as number,Math.max(0,Math.floor((settled-reserve)/price)));
      while(low<high) {
        const q=Math.ceil((low+high)/2), gross=q*price, charge=cost(gross);
        const after=nav-sellCost-buyCost-charge;
        if(gross+charge<=settled-reserve && (row.quantity+q)*price<=after*limits.holding &&
          sectorValue+gross<=after*limits.sector) low=q;
        else high=q-1;
      }
      if (low>0 && low*price>=minimum) {
        row.feasible=low; const gross=low*price, charge=cost(gross);
        purchase+=gross; buyCost+=charge; settled-=gross+charge;
        remaining.set(row.symbol,row.quantity+low);
      }
    }
    const denominator = nav-buyCost-sellCost;
    const postSectors: Record<string,number> = Object.create(null);
    postWeights = Object.fromEntries(rows.map(r=>{
      const weight=(remaining.get(r.symbol)??0)*(r.price as number)/denominator;
      postSectors[r.sector]=(postSectors[r.sector]??0)+weight;
      return [r.symbol,weight];
    }));
    if (Object.values(postWeights).some(w=>w>limits.holding+1e-10) ||
        Object.values(postSectors).some(w=>w>limits.sector+1e-10) || denominator<=0 ||
        settled < reserve || !Number.isSafeInteger(sale+purchase+buyCost+sellCost)) {
      reasons.push("NO_FEASIBLE_PLAN_WITHIN_POST_TRADE_LIMITS");
      postWeights=null; purchase=0; sale=0; buyCost=0; sellCost=0; settled=cash;
      for(const r of rows) r.feasible=null;
    } else for(const r of rows){
      const q=r.feasible??0;
      r.action=q>0 ? r.quantity ? "ADD":"BUY" : q<0 ? q===-r.quantity ? "SELL":"REDUCE" : r.proposed===0 ? "HOLD":"PAUSED";
      if (r.action==="PAUSED") r.reasonCodes.push(context.buyRestriction ? "MARKET_BUYS_PAUSED" : "RESERVE_COST_CONCENTRATION_OR_MINIMUM_RESTRICTION");
    }
  }
  const proposalEligible = reasons.length===0;
  return {
    simulation: context.simulation===true, valuation, knownSubtotal: knownSubtotal/100,
    total: nav===null ? null : nav/100, unpriced, rejected, coverage: {valued: held.length-unpriced.length,total:held.length},
    sectors, postWeights, weightBasis, cashWeight: weightBasis!=="unavailable" && nav && cash!==null ? cash/nav : null,
    investedSubtotal: knownSubtotal/100, acquisitionCost, acquisitionSubtotal, unrealizedPnl,
    costedHoldings:costed.length, assessedHoldings:held.filter(r=>r.health.status!=="INSUFFICIENT_EVIDENCE").length,
    reviewCount: held.filter(r=>r.review.startsWith("REVIEW")).length,
    elevatedWeight: weightBasis!=="unavailable" && nav ? held.filter(r=>r.review.startsWith("REVIEW")).reduce((sum,r)=>sum+(r.weight??0),0) : null,
    rows: rows.map(r=>({...r, reasonCodes:[...new Set([...r.reasonCodes,...reasons])],
      observedValue: r.knownValue===null ? null : r.knownValue/100,
      pnl: r.knownValue!==null && r.avgPrice!==null && r.quantity>0 ? r.knownValue/100-r.avgPrice*r.quantity : null,
    })),
    proposalEligible, reasons, limits, riskPreference:request.preference, horizonMonths:request.horizonMonths??null,
    costs:{purchase:purchase/100,sale:sale/100,buyCost:buyCost/100,sellCost:sellCost/100,feeBps,slippageBps,
      netCashImpact:(sale-sellCost-purchase-buyCost)/100,settledAfter:cash===null?null:settled/100,
      unsettledNetSale:(sale-sellCost)/100},
    provenance:{portfolioVersion:request.version,snapshotId:context.snapshotId,modelVersion:context.modelVersion,modelRunId:context.modelRunId??null,
      cutoff:context.cutoff,generatedAt:context.now,strategyStance:context.strategic.stance,ruleVersion:portfolioRules.version,
      quoteDates:Object.fromEntries(rows.map(r=>[r.symbol,r.quote.session_date]))},
  };
}
