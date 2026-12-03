import type { ObservedQuote } from "@/types";
import type { PortfolioContext, PortfolioRequest } from "./portfolioEngine";

export const scenarios = ["Existing investor", "Fresh capital", "Deterioration", "Sector concentration", "Missing quote", "Unavailable model", "Insufficient cash", "Feasible plan"] as const;
export type Scenario = typeof scenarios[number];

function simulatedIsin(number: number) {
  const prefix = "IN" + String(number).padStart(9,"0");
  for (let check=0;check<=9;check+=1) {
    const value=prefix+check;
    const digits=[...value].map(c=>String(parseInt(c,36))).join("");
    if ([...digits].reverse().reduce((sum,digit,i)=>{
      const n=Number(digit)*(i%2?2:1);
      return sum+Math.floor(n/10)+n%10;
    },0)%10===0) return value;
  }
  throw new Error("Invalid synthetic identity");
}

export function simulationInputs(scenario: Scenario) {
  const symbols = ["SIM-ALPHA","SIM-BETA","SIM-GAMMA","SIM-DELTA","SIM-EPSILON","SIM-ZETA"];
  const dates = Array.from({length:21},(_,i)=>`2025-01-${String(i+1).padStart(2,"0")}`);
  const sector = (symbol:string) => scenario==="Sector concentration" ? "Synthetic Sector A" : `Synthetic sector ${symbols.indexOf(symbol)}`;
  const context: PortfolioContext = {
    simulation:true,snapshotId:"synthetic-snapshot-v1",modelVersion:"synthetic-retained-v1",modelRunId:"synthetic-run",
    cutoff:"2025-01-21T18:00:00+05:30",now:"2025-01-22T08:00:00+05:30",
    quoteClock:{expectedSession:"2025-01-21",checkedAt:"2025-01-21T18:00:00+05:30",verifiedThrough:"2025-01-22T15:30:00+05:30"},
    strategic:{status:scenario==="Unavailable model"?"unavailable":"finalized",stance:"RETAIN",
      verified:scenario!=="Unavailable model",targets:symbols.map((symbol,i)=>({symbol,weight:[.048,.044,.040,.036,.032,.026][i],sector:sector(symbol)}))},
    quote:symbol=>{
      const index=symbols.indexOf(symbol), missing=index<0 || (scenario==="Missing quote" && index===0);
      const row:ObservedQuote={symbol,isin:missing?null:simulatedIsin(index+1),raw_price:missing?null:100,
        identity_evidence: missing ? undefined : {source:"synthetic",effectiveFrom:"2025-01-01",effectiveThrough:"2025-01-31"},
        session_date:missing?null:"2025-01-21",source:"Verified within synthetic fixture only",
        freshness:missing?"unverified":"fresh",verification:missing?"unverified":"verified",
        availability:missing?"missing_price":"available",reason_codes:missing?["SIMULATED_MISSING_QUOTE"]:[],
        valuation_permitted:!missing,execution_planning_permitted:!missing};
      return row;
    },
    sector,
    history:symbol=>({verifiedSessions:dates,adjustment:"verified_no_actions",closes:dates.map((session_date,i)=>({
      session_date,close:scenario==="Deterioration"&&symbol===symbols[0]?125-i*1.25:98+i*0.1,source:"Synthetic fixture",
    }))}),
  };
  const holdings = scenario==="Fresh capital" || scenario==="Insufficient cash" || scenario==="Feasible plan" ? []
    : scenario==="Sector concentration" ? symbols.map(symbol=>({symbol,quantity:40,avgPrice:90}))
    : [{symbol:symbols[0],quantity:80,avgPrice:90}];
  const request:PortfolioRequest={holdings,cash:scenario==="Insufficient cash"?500:scenario==="Sector concentration"?55000:95000,
    preference:"aggressive",version:1,minimumTradeValue:1000,buyOnly:!holdings.length};
  return {request,context};
}
