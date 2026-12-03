import { assessHoldingHealth, indiaDate } from "./holdingHealth";
import { evaluatePortfolio, type PortfolioContext, type PortfolioRequest } from "./portfolioEngine";
import { validEquityIsin } from "./portfolioInputs";

export interface ReplacementSecurity {symbol: string; discoveryOnly?: boolean; industry?: string}
type Eligibility = "discovery_only" | "observational" | "research" | "executable" | "withheld";
const criteria = [
  ["return5", 1, .05], ["return20", 1, .10], ["drawdown20", 1, .10],
  ["volatility20", -1, .02], ["relativeStrength20", 1, 10],
] as const;
export const replacementRule = "replacement-v1";

export function compareReplacements(held: string, universe: ReplacementSecurity[], request: PortfolioRequest,
  context: PortfolioContext, manual = false) {
  const baseline = evaluatePortfolio(request, context);
  const holding = baseline.rows.find(row => row.symbol === held && row.quantity > 0);
  const cutoff = context.cutoff;
  const cutoffDay=indiaDate(cutoff??"");
  const heldHistory = context.history(held);
  const health = cutoff ? assessHoldingHealth(heldHistory, cutoff) : null;
  const review = holding?.review ?? "MANUAL";
  const allowed = manual || (baseline.weightBasis === "verified_current" && review === "REVIEW_CONCENTRATION") ||
    review === "REVIEW_DETERIORATION" || (holding?.drift != null && holding.drift < -.02);
  const heldIndustry = universe.find(item => item.symbol === held)?.industry;
  const candidates = [...new Map(universe.map(item => [item.symbol,item])).values()].filter(item => item.symbol !== held)
    .map(item => {
      const reasons: string[] = [];
      const quote = context.quote(item.symbol);
      const candidateHistory = context.history(item.symbol);
      const candidate = cutoff ? assessHoldingHealth(candidateHistory, cutoff) : null;
      const sameSector = context.sector(held) !== "Unknown" && context.sector(held) === context.sector(item.symbol);
      const relation = heldIndustry && heldIndustry === item.industry ? "Same documented industry" : sameSector ? "Same broad sector" : "Other or unclassified sector";
      if (!allowed) reasons.push("REVIEW_OR_MANUAL_REQUEST_REQUIRED");
      if (!cutoff || !health || !candidate) reasons.push("SNAPSHOT_CUTOFF_UNAVAILABLE");
      const heldQuote = context.quote(held);
      if ([quote,heldQuote].some(q => q.raw_price == null || !Number.isFinite(q.raw_price) || q.raw_price <= 0 ||
          !q.session_date || !cutoff || q.session_date > cutoffDay ||
          !["available","stale_price","unverified_identity"].includes(q.availability))) reasons.push("QUOTE_EVIDENCE_UNAVAILABLE");
      if (quote.symbol !== item.symbol || heldQuote.symbol !== held || (quote.isin && quote.isin === heldQuote.isin)) reasons.push("AMBIGUOUS_IDENTITY");
      const conflictingAdjustment = heldHistory.adjustment !== candidateHistory.adjustment ||
        heldHistory.adjustment === "unsupported" || candidateHistory.adjustment === "unsupported";
      if (conflictingAdjustment) reasons.push("ADJUSTMENT_SEMANTICS_INCOMPATIBLE");
      const features = criteria.map(([key,direction,scale]) => {
        const a = health?.indicators.find(i=>i.key===key);
        const b = candidate?.indicators.find(i=>i.key===key);
        const count = key === "return5" ? 6 : 21;
        const sessions = (history: typeof heldHistory) => history.closes.filter(row=>cutoff && row.session_date<=cutoffDay)
          .map(row=>row.session_date).sort().slice(-count).join(",");
        const comparable = !conflictingAdjustment && a?.value != null && b?.value != null && a.quality === b.quality &&
          a.definition === b.definition && a.window.join() === b.window.join() && sessions(heldHistory) === sessions(candidateHistory);
        const difference=comparable && a.value!==null && b.value!==null ? b.value-a.value : null;
        return {key, holding:a?.value??null, candidate:b?.value??null, window:comparable?a.window:null,
          quality:comparable?a.quality:null, difference,
          normalized:difference===null?null:Math.max(-1,Math.min(1,difference*direction/scale))};
      });
      const comparable = features.filter(f=>f.normalized!==null);
      const factorPairs = ["Momentum","Value","Quality","Low Volatility"].map(factor=>{
        const matches=health?.factorEvidence.filter(row=>row.factor===factor).flatMap(a=>(candidate?.factorEvidence??[])
          .filter(b=>a.observedAt===b.observedAt && a.source===b.source && b.factor===factor).map(b=>({a,b})))??[];
        const pair=matches.sort((x,y)=>Date.parse(y.a.observedAt)-Date.parse(x.a.observedAt))[0];
        return {factor,holding:pair?.a.score??null,candidate:pair?.b.score??null,at:pair?.a.observedAt??null,source:pair?.a.source??null};
      });
      const fullCore = criteria.slice(0,4).every(([key]) => comparable.some(f=>f.key===key));
      let eligibility: Eligibility = item.discoveryOnly ? "discovery_only" : "withheld";
      if (!fullCore) reasons.push("COMPARABLE_CORE_COVERAGE_INSUFFICIENT");
      if (fullCore && !reasons.length && !item.discoveryOnly) eligibility =
        comparable.every(f=>f.quality==="verified") && heldQuote.verification==="verified" && quote.verification==="verified" &&
        !!heldQuote.isin && validEquityIsin(heldQuote.isin) && !!quote.isin && validEquityIsin(quote.isin) ? "research" : "observational";
      const score = eligibility === "research" ?
        features.slice(0,4).reduce((sum, f)=>sum+(f.normalized??0),0)/4 : null;
      let switchPlan: ReturnType<typeof evaluatePortfolio> | null = null;
      const targets = context.strategic.targets;
      const from = targets.find(t=>t.symbol===held), to = targets.find(t=>t.symbol===item.symbol);
      if (eligibility === "research" && holding && request.version !== null && baseline.valuation==="verified_current" &&
          context.strategic.verified && from?.weight===0 && to && to.weight>0) {
        const otherHeld = new Set(request.holdings.filter(h=>h.symbol!==held).map(h=>h.symbol));
        const otherTargets = targets.filter(t=>otherHeld.has(t.symbol));
        const result = evaluatePortfolio({...request,buyOnly:false,candidateSymbols:[item.symbol]}, {
          ...context,strategic:{...context.strategic,targets:[from,to,...otherTargets]},
        });
        if (result.proposalEligible && result.rows.find(r=>r.symbol===held)?.action==="SELL" &&
            (result.rows.find(r=>r.symbol===item.symbol)?.feasible??0)>0 &&
            result.rows.every(r=>r.symbol===held||r.symbol===item.symbol||!r.feasible)) {
          eligibility="executable";
          switchPlan=result;
        }
      }
      if (eligibility !== "executable") reasons.push("EXECUTABLE_SWITCH_NOT_SUPPORTED");
      const sector = context.sector(item.symbol);
      const afterSector = switchPlan?.rows.filter(r=>r.sector===sector)
        .reduce((sum,r)=>sum+(switchPlan?.postWeights?.[r.symbol]??0),0);
      return {symbol:item.symbol,eligibility,score,relation,features,factorPairs,reasons,switchPlan,
        strengths:comparable.filter(f=>(f.normalized??0)>0).map(f=>f.key),
        weaknesses:comparable.filter(f=>(f.normalized??0)<0).map(f=>f.key),
        missing:[...features.filter(f=>f.normalized===null).map(f=>f.key),...factorPairs.filter(f=>f.at===null).map(f=>f.factor),
          "Verified liquidity","Portfolio factor exposure","Portfolio covariance"],
        heldIssuerEvidence:health?.issuerEvidence??[], candidateIssuerEvidence:candidate?.issuerEvidence??[],
        observationDate:quote.session_date,sectorBefore:baseline.sectors[sector]??null,sectorAfter:afterSector??null};
    }).sort((a,b)=>(b.score??-Infinity)-(a.score??-Infinity) || a.symbol.localeCompare(b.symbol));
  const ranked = candidates.filter(c=>c.score!==null);
  const best = ranked[0];
  return {held,review,candidates,best:best && (best.score??0)>0 && best.score!==ranked[1]?.score ? best.symbol:null,
    snapshotId:context.snapshotId,cutoff,modelVersion:context.modelVersion,modelRunId:context.modelRunId??null,
    simulation:!!context.simulation,rule:replacementRule};
}
