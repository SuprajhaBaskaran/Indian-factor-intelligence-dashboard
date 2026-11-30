import { useState } from "react";
import { evaluatePortfolio } from "@/lib/portfolioEngine";
import { scenarios, simulationInputs, type Scenario } from "@/lib/portfolioSimulation";
import { ReplacementPanel } from "@/components/ReplacementPanel";
import { NotificationsPage } from "./NotificationsPage";
import { monitorPortfolio, transitionAlerts, updateAlert, type Alert } from "@/lib/notifications";
import { compareReplacements } from "@/lib/replacement";

const amount = (value:number|null) => value===null ? "Unavailable" : value.toFixed(2)+" hypothetical units";
export default function PortfolioSimulationPage() {
  const [scenario,setScenario] = useState<Scenario>("Existing investor");
  const [alerts,setAlerts]=useState<Alert[]>([]);
  const [checks,setChecks]=useState(0);
  const [demoSwitch,setDemoSwitch]=useState(false);
  const {request,context}=simulationInputs(scenario);
  const result=evaluatePortfolio(request,context);
  const held=request.holdings[0]?.symbol??"SIM-ALPHA";
  if (demoSwitch && scenario==="Deterioration") {
    context.strategic.targets=context.strategic.targets.filter(row=>row.symbol===held||row.symbol==="SIM-BETA")
      .map(row=>({...row,weight:row.symbol===held?0:row.weight}));
  }
  const universe=context.strategic.targets.map(row=>({symbol:row.symbol,industry:"Fictional peer group"}));
  const refresh=()=>{
    const alternatives=[compareReplacements(held,universe,request,context,true)];
    setAlerts(rows=>transitionAlerts(rows,monitorPortfolio(request,context,[],alternatives),context,request.version));
    setChecks(n=>n+1);
  };
  return <main className="mx-auto max-w-5xl space-y-5 p-6">
    <header className="rounded bg-amber-100 p-4">
      <h1 className="text-xl font-semibold">Simulation · fictional portfolio and quotes</h1>
      <p>Synthetic data only. Proposals are hypothetical. Account saving, exports, and exchange orders are unavailable.</p>
      <a className="underline" href="/">Exit simulation</a>
    </header>
    <label>Scenario <select className="rounded border p-2" value={scenario} onChange={e=>setScenario(e.target.value as Scenario)}>
      {scenarios.map(name=><option key={name}>{name}</option>)}</select></label>
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div><dt>Synthetic strategic stance</dt><dd>{context.strategic.stance}</dd></div>
      <div><dt>Valuation</dt><dd>{result.valuation.replaceAll("_"," ")}</dd></div>
      <div><dt>Settled cash remaining</dt><dd>{amount(result.costs.settledAfter)}</dd></div>
      <div><dt>Estimated friction</dt><dd>{amount(result.costs.buyCost+result.costs.sellCost)}</dd></div>
    </dl>
    <p>{result.reasons.join(" · ") || "Constraints evaluated using synthetic inputs."}</p>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <thead><tr>{["Fictional symbol","Current shares","Review","Proposal","Feasible change"].map(x=><th className="p-2" key={x}>{x}</th>)}</tr></thead>
      <tbody>{result.rows.map(row=><tr className="border-t" key={row.symbol}>
        <td className="p-2">{row.symbol}</td><td>{row.quantity}</td>
        <td>{row.review.replaceAll("_"," ")}</td><td>{row.action}</td><td>{row.feasible??"Unavailable"}</td>
      </tr>)}</tbody>
    </table></div>
    {scenario==="Deterioration"&&<label className="block text-sm"><input type="checkbox" checked={demoSwitch} onChange={e=>setDemoSwitch(e.target.checked)}/> Use fictional finalized exit and replacement targets</label>}
    <ReplacementPanel key={scenario+demoSwitch} held={held} universe={universe} request={request} context={context}/>
    <p className="text-sm">Fictional inbox · {checks} manual evaluations</p>
    <NotificationsPage rows={alerts} error="" refresh={refresh} change={(id,action)=>
      setAlerts(rows=>updateAlert(rows,id,action,context.now))}/>
  </main>;
}
