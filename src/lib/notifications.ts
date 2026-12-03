import { currentEligibleQuote, evaluatePortfolio, type PortfolioContext, type PortfolioRequest } from "./portfolioEngine";
import type { compareReplacements } from "./replacement";

export const alertRule = "monitor-v1";
export const categories = ["HOLDING_DETERIORATION","ELEVATED_VOLATILITY","RELATIVE_UNDERPERFORMANCE","DRAWDOWN_REVIEW",
  "HOLDING_CONCENTRATION","SECTOR_CONCENTRATION","DATED_HOLDING_CONCENTRATION","DATED_SECTOR_CONCENTRATION","ALLOCATION_DEVIATION","REGIME_CHANGE","FACTOR_ALIGNMENT_CHANGE","ALTERNATIVE_REVIEW",
  "ISSUER_NEWS","DATA_STALE","DATA_UNAVAILABLE"] as const;
type Category = typeof categories[number];
type Severity = "information" | "review" | "warning" | "critical";
const level: Record<Severity,number> = {information:0,review:1,warning:2,critical:3};
type Signal = {category:Category; subject:string; active:boolean; severity:Severity; observedAt:string;
  detail:string; value:number|null; threshold:number|null; token?:string};
export type Alert = Signal & {id:string; key:string; snapshotId:string; cutoff:string; modelVersion:string|null;
  modelRunId:string|null; securityIsin:string|null;
  portfolioVersion:number|null; generatedAt:string; deliveredAt:string|null; readAt:string|null; acknowledgedAt:string|null;
  status:"active"|"resolved"|"superseded"; endedAt:string|null; simulation:boolean; rule:string;
  evaluation:{kind:"descriptive";horizon:number|null;outcome:string|null;availability:"pending"|"not_applicable"}};

export function monitorPortfolio(request: PortfolioRequest, context: PortfolioContext, watchlist:string[],
    alternatives: ReturnType<typeof compareReplacements>[] = [],
    changes?: {regime?:{current:string;previous:string;at:string}; factors?:{current:string;previous:string;at:string}}) {
  const result = evaluatePortfolio(request, context);
  const symbols = new Set([...request.holdings.map(h=>h.symbol),...watchlist]);
  const signals: Signal[] = [];
  const emit = (category:Category,subject:string,active:boolean,severity:Severity,observedAt:string,detail:string,
    value:number|null=null,threshold:number|null=null,token?:string) =>
    signals.push({category,subject,active,severity,observedAt,detail,value,threshold,token});
  const expected = context.cutoff;
  if (!expected) return signals;
  const incompleteQuotes=[...symbols].some(symbol=>!currentEligibleQuote(context.quote(symbol),
    request.holdings.find(holding=>holding.symbol===symbol),context));
  emit("DATA_UNAVAILABLE","portfolio", incompleteQuotes || !context.strategic.verified || !context.quoteClock || request.version===null,
    result.valuation==="unavailable" || result.valuation==="partial"?"warning":"review",expected,
    "Verified portfolio, exchange-session or finalized target evidence is incomplete.");
  for (const symbol of symbols) {
    const held = result.rows.find(row=>row.symbol===symbol && row.quantity>0);
    if (!held) continue;
    const health = held.health;
    const last = health.indicators.find(row=>row.key==="return20")?.window[1];
    const monthly=health.indicators.find(row=>row.key==="return20")?.value??null;
    const drawdown=health.indicators.find(row=>row.key==="drawdown20")?.value??null;
    const deterioration=["WEAKENING","ELEVATED_RISK"].includes(health.status);
    if (last && health.status!=="INSUFFICIENT_EVIDENCE" && monthly!==null && drawdown!==null &&
      (deterioration || monthly>-.03 && drawdown>-.14)) emit("HOLDING_DETERIORATION",symbol,
      deterioration,health.status==="ELEVATED_RISK"?"warning":"review",last,
      "Verified price history crossed the holding review threshold.",monthly,health.thresholds.weakening);
    const rules = [
      ["ELEVATED_VOLATILITY","volatility20",.035, .028, 1],
      ["RELATIVE_UNDERPERFORMANCE","relativeStrength20",-6,-4,-1],
      ["DRAWDOWN_REVIEW","drawdown20",-.18,-.14,-1],
    ] as const;
    for (const [category,key,enter,exit,direction] of rules) {
      const item=health.indicators.find(row=>row.key===key);
      if (item?.quality!=="verified" || item.value===null || !item.window[1]) continue;
      const value = item.value;
      if (value*direction>=enter*direction || value*direction<exit*direction) {
        emit(category,symbol,value*direction>=enter*direction,"review",item.window[1],item.definition,value,enter);
      }
    }
    if (result.weightBasis!=="unavailable" && held.weight!==null && held.quote.session_date) {
      const cap=result.limits.holding;
      if (held.weight>cap || held.weight<cap-.005) emit(result.weightBasis==="verified_current"?"HOLDING_CONCENTRATION":"DATED_HOLDING_CONCENTRATION",symbol,held.weight>cap,
        held.weight>cap+.03?"warning":"review",held.quote.session_date,"Holding weight on the stated observation date crosses the configured concentration limit.",held.weight,cap);
    }
    if(held.drift!==null && held.quote.session_date){
      const deviation=Math.abs(held.drift);
      if(deviation>=.02 || deviation<.015) emit("ALLOCATION_DEVIATION",symbol,deviation>=.02,"review",held.quote.session_date,
        "Observed holding weight is more than two percentage points from the verified model target.",deviation,.02);
    }
  }
  if (result.weightBasis!=="unavailable") for (const [sector,weight] of Object.entries(result.sectors)) {
    const cap=result.limits.sector;
    if (sector!=="Unknown" && (weight>cap || weight<cap-.01)) emit(result.weightBasis==="verified_current"?"SECTOR_CONCENTRATION":"DATED_SECTOR_CONCENTRATION",sector,weight>cap,
      weight>cap+.05?"warning":"review",result.rows.find(row=>row.quantity>0)?.quote.session_date??expected,"Sector weight on the stated date crosses the concentration limit.",weight,cap);
  }
  for (const symbol of symbols) for (const article of context.history(symbol).issuerEvidence??[]) {
    if (context.quote(symbol).verification==="verified" && article.url && article.title) emit("ISSUER_NEWS",symbol,true,"information",article.publishedAt,"Verified issuer match · "+article.title,null,null,article.url);
  }
  for (const [category,change] of [["REGIME_CHANGE",changes?.regime],["FACTOR_ALIGNMENT_CHANGE",changes?.factors]] as const) {
    if (change && change.previous!==change.current && (context.strategic.verified || category==="REGIME_CHANGE"&&context.strategic.status==="preview")) {
      emit(category,"model",true,"information",change.at,(`${context.strategic.verified?"Verified":"Preliminary research"} transition from ${change.previous} to ${change.current}`),null,null,
        [change.previous,change.current,change.at].join("|"));
    }
  }
  for (const comparison of alternatives) {
    if (comparison.snapshotId!==context.snapshotId || comparison.cutoff!==expected ||
        comparison.simulation!==!!context.simulation || !request.holdings.some(h=>h.symbol===comparison.held)) continue;
    const best=comparison.candidates.find(c=>c.symbol===comparison.best && ["research","executable"].includes(c.eligibility));
    if (best) emit("ALTERNATIVE_REVIEW",comparison.held,true,"information",best.observationDate??expected,
      `Comparable evidence available for ${best.symbol}`,best.score,null,best.symbol);
  }
  return signals;
}

export function transitionAlerts(previous: Alert[], signals: Signal[], context: PortfolioContext, version:number|null,
  tracked?: {symbols:string[];holdings?:string[];sectors:string[]}) {
  const {snapshotId,cutoff,now,modelVersion}=context;
  if (!snapshotId || !cutoff || !Number.isFinite(Date.parse(cutoff)) || !(Date.parse(cutoff)<=Date.parse(now))) return previous;
  const simulation=!!context.simulation;
  if (previous.some(alert=>alert.simulation!==simulation)) throw new Error("Notification evidence mode mismatch.");
  const latest = Math.max(-Infinity,...previous.map(a=>Date.parse(a.cutoff)));
  if (Date.parse(cutoff)<latest) return previous;
  const boundary = (s:Signal) => s.category==="ISSUER_NEWS" || s.category==="REGIME_CHANGE" || s.category==="FACTOR_ALIGNMENT_CHANGE";
  const keyFor=(s:Signal)=>JSON.stringify([s.category,s.subject,boundary(s)?s.token??"":null]);
  let rows = previous.map(row=>{
    const left = tracked && (
      (["HOLDING_DETERIORATION","ELEVATED_VOLATILITY","RELATIVE_UNDERPERFORMANCE","DRAWDOWN_REVIEW","HOLDING_CONCENTRATION","DATED_HOLDING_CONCENTRATION","ALLOCATION_DEVIATION","ALTERNATIVE_REVIEW"].includes(row.category)
        && !(tracked.holdings??tracked.symbols).includes(row.subject)) ||
      (["DATA_STALE","DATA_UNAVAILABLE"].includes(row.category) && row.subject!=="portfolio" && !tracked.symbols.includes(row.subject)) ||
      (["SECTOR_CONCENTRATION","DATED_SECTOR_CONCENTRATION"].includes(row.category) && !tracked.sectors.includes(row.subject)));
    return left && row.status==="active" ? {...row,status:"superseded" as const,endedAt:now} : row;
  });
  for (const signal of signals) {
    const observed=Date.parse(signal.observedAt);
    if (!Number.isFinite(observed) || observed>Date.parse(cutoff)) continue;
    const key=keyFor(signal);
    const active=rows.find(row=>row.key===key && row.status==="active");
    if (active && observed<Date.parse(active.observedAt)) continue;
    const material = !!active && (level[signal.severity]>level[active.severity] ||
      (signal.category==="ALTERNATIVE_REVIEW" && signal.token!==active.token));
    if (active && (!signal.active || material)) rows=rows.map(row=>row===active?
      {...row,status:signal.active?"superseded":"resolved",endedAt:now}:row);
    if (!signal.active || active&&!material) continue;
    const ordinal=rows.filter(row=>row.key===key).length+1;
    const horizon=signal.category==="HOLDING_DETERIORATION"?20:null;
    const quote=/^[A-Z0-9][A-Z0-9&-]{0,29}$/.test(signal.subject) && signal.category!=="SECTOR_CONCENTRATION" ?
      context.quote(signal.subject):null;
    rows=[...rows,{...signal,id:JSON.stringify([key,ordinal]),key,snapshotId,cutoff,modelVersion,
      modelRunId:context.modelRunId??null,securityIsin:quote?.verification==="verified"?quote.isin:null,portfolioVersion:version,
      generatedAt:now,deliveredAt:null,readAt:null,acknowledgedAt:null,status:"active",endedAt:null,
      simulation,rule:alertRule,evaluation:{kind:"descriptive",horizon,outcome:horizon?
        "First verified adjusted close at least 10% below trigger close during the next 20 eligible sessions":null,
        availability:horizon?"pending":"not_applicable"}}];
  }
  return rows;
}

export function updateAlert(rows:Alert[], id:string, action:"read"|"acknowledge"|"deliver", at:string) {
  return rows.map(row=>row.id!==id?row:action==="deliver"?{...row,deliveredAt:row.deliveredAt??at}:
    {...row,readAt:row.readAt??at,acknowledgedAt:action==="acknowledge"?row.acknowledgedAt??at:row.acknowledgedAt});
}
export const countUnread=(rows:Alert[])=>rows.filter(row=>!row.readAt).length;
