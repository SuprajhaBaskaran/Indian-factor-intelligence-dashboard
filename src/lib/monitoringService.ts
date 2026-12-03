import { monitorPortfolio, transitionAlerts, type Alert } from "./notifications";
import { compareReplacements } from "./replacement";
import { replacementUniverse } from "./replacementUniverse";
import { evaluatePortfolio, type PortfolioRequest, type PortfolioContext } from "./portfolioEngine";
import { getAllocationDecisions, getRegimePredictions } from "./data";

export function monitoringSnapshotIsStale(context:PortfolioContext, quotesReady:boolean) {
  const clock=context.quoteClock;
  const now=Date.parse(context.now);
  return !quotesReady || !clock || !/^\d{4}-\d{2}-\d{2}$/.test(clock.expectedSession) ||
    !(Date.parse(clock.checkedAt)<=now && now<=Date.parse(clock.verifiedThrough));
}

export function evaluateMonitoring(previous: Alert[], request: PortfolioRequest, context: PortfolioContext,
    watchlist: string[], stale = false): Alert[] {
  if (!context.cutoff || !context.snapshotId) return previous;
  const assessed=evaluatePortfolio(request,context);
  const tracked={
    symbols:[...request.holdings.map(row=>row.symbol),...watchlist],
    holdings:request.holdings.map(row=>row.symbol),
    sectors:assessed.weightBasis!=="unavailable"?Object.keys(assessed.sectors):previous.filter(row=>row.category.endsWith("SECTOR_CONCENTRATION")).map(row=>row.subject),
  };
  const retireSecurityNotices=previous.filter(row=>row.status==="active" && row.subject!=="portfolio" &&
    (row.category==="DATA_STALE"||row.category==="DATA_UNAVAILABLE")).map(row=>({...row,active:false,observedAt:context.cutoff!}));
  if (stale) {
    const signals = monitorPortfolio(request,context,watchlist).filter(signal =>
      signal.category.startsWith("DATED_"));
    signals.push({category:"DATA_STALE",subject:"portfolio",active:true,severity:"review",
      observedAt:context.cutoff,detail:"The latest available snapshot cannot establish current market conditions.",
      value:null,threshold:null});
    return transitionAlerts(previous,[...signals,...retireSecurityNotices],context,request.version,tracked);
  }
  const comparisons=assessed.rows.filter(row=>row.quantity>0 && (row.review==="REVIEW_DETERIORATION" ||
    row.review==="REVIEW_CONCENTRATION"&&assessed.weightBasis==="verified_current"))
    .map(row=>compareReplacements(row.symbol,replacementUniverse(),request,context));
  const watched=watchlist;
  const validTime=(time?:string)=>!!time && Date.parse(time)<=Date.parse(context.cutoff!);
  const regimes=getRegimePredictions().filter(r=>!r.is_warmup && validTime(r.information_cutoff) &&
    (r.decision_status==="finalized" || r.decision_status==="preview"&&context.strategic.status==="preview"))
    .sort((a,b)=>a.month.localeCompare(b.month));
  const current=regimes.at(-1), prior=regimes.filter(r=>r.decision_status==="finalized"&&r.month!==current?.month).at(-1);
  const factor=getAllocationDecisions().find(r=>r.decision_status==="finalized" && r.information_cutoff===context.cutoff);
  const serialize=(weights:Record<string,number>)=>Object.entries(weights).filter(([,v])=>Number.isFinite(v))
    .sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+" "+Math.round(v*100)+"%").join(", ");
  const changes={regime:current?.information_cutoff&&prior?{current:current.regime_label,previous:prior.regime_label,at:current.information_cutoff}:undefined,
    factors:factor?.information_cutoff?{current:serialize(factor.recommended_allocation),previous:serialize(factor.previous_allocation),at:factor.information_cutoff}:undefined};
  const signals=monitorPortfolio(request,context,watched,comparisons,changes);
  signals.push({category:"DATA_STALE",subject:"portfolio",active:false,severity:"review",observedAt:context.cutoff,detail:"Snapshot evidence is current.",value:null,threshold:null});
  return transitionAlerts(previous,[...signals,...retireSecurityNotices],context,request.version,tracked);
}
