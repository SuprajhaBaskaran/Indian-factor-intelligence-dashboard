import { useState } from "react";
import { Card } from "./UI";
import { compareReplacements, type ReplacementSecurity } from "@/lib/replacement";
import type { PortfolioContext, PortfolioRequest } from "@/lib/portfolioEngine";

export function ReplacementPanel({held, universe, request, context}:{
  held:string; universe:ReplacementSecurity[]; request:PortfolioRequest; context:PortfolioContext;
}) {
  const [selected,setSelected]=useState("");
  const [requested,setRequested]=useState(false);
  const comparison=requested?compareReplacements(held,selected ? universe.filter(row=>[held,selected].includes(row.symbol)) :
    universe,request,context,true):null;
  const ranked=comparison?.candidates.filter(row=>row.score!==null)??[];
  const unavailable=comparison?.candidates.filter(row=>row.score===null)??[];
  const visible=selected?comparison?.candidates??[]:[...ranked.slice(0,8),...unavailable.slice(0,4)];
  return <Card title={"Compare alternatives for "+held}>
    <div className="flex flex-wrap gap-2">
      <select aria-label="Comparison candidate" value={selected} onChange={event=>{setSelected(event.target.value);setRequested(false);}} className="rounded border p-2 text-sm">
        <option value="">Screen available securities</option>
        {universe.filter(r=>r.symbol!==held).map(r=><option key={r.symbol}>{r.symbol}</option>)}
      </select>
      <button className="rounded bg-blue-700 px-3 py-2 text-sm text-white" onClick={()=>setRequested(true)}>Compare</button>
    </div>
    {comparison&&<div className="mt-3 space-y-3 text-sm">
      <p>{comparison.best?`Candidate for investigation: ${comparison.best}`:"No suitable alternative identified."} · {comparison.review}</p>
      <p className="text-xs text-slate-500">{comparison.rule} · {comparison.snapshotId??"Snapshot unavailable"} · {comparison.cutoff??"Cutoff unavailable"}</p>
      {!selected&&<p>Showing {visible.length} of {comparison.candidates.length} screened securities. Select a security to inspect its evidence.</p>}
      {visible.map(row=><details key={row.symbol} open={selected?true:undefined} className="rounded border px-3 py-2">
        <summary>{row.symbol} · {row.eligibility.replaceAll("_"," ")} · {row.relation}</summary>
        <p className="mt-2">Quote date {row.observationDate??"unavailable"} · Observed comparison score {row.score?.toFixed(3)??"unavailable"}</p>
        <p>Strengths {row.strengths.join(", ")||"none evidenced"} · Weaknesses {row.weaknesses.join(", ")||"none evidenced"}</p>
        <div className="overflow-auto"><table className="my-2 w-full text-left">
          <thead><tr><th>Indicator</th><th>{held}</th><th>{row.symbol}</th><th>Comparable window</th></tr></thead>
          <tbody>{row.features.map(f=><tr key={f.key}><td>{f.key}</td><td>{f.holding?.toFixed(4)??"Unavailable"}</td>
            <td>{f.candidate?.toFixed(4)??"Unavailable"}</td><td>{f.window?.join(" to ")??"Unavailable"}</td></tr>)}</tbody>
        </table></div>
        {row.factorPairs.filter(f=>f.at).map(f=><p key={f.factor} className="text-xs">{f.factor} · {f.holding} → {f.candidate} · {f.at} · {f.source}</p>)}
        <p>Missing evidence {row.missing.join(", ")}</p>
        <p>{row.reasons.join(" · ")}</p>
        {row.switchPlan&&<p>Eligible modeled switch · Sale proceeds excluded from settled funds · Estimated friction ₹{(row.switchPlan.costs.buyCost+row.switchPlan.costs.sellCost).toFixed(2)} · Candidate sector {row.sectorBefore===null?"unknown":(row.sectorBefore*100).toFixed(2)+"%"} → {row.sectorAfter===null?"unknown":(row.sectorAfter*100).toFixed(2)+"%"}</p>}
        {row.switchPlan&&<p>{row.switchPlan.rows.filter(item=>item.feasible).map(item=>item.symbol+" "+item.action+" "+Math.abs(item.feasible??0)).join(" · ")} · Settled cash remaining ₹{row.switchPlan.costs.settledAfter?.toFixed(2)}</p>}
        {row.candidateIssuerEvidence.map(article=><p key={article.url}>{article.publishedAt} · {article.title}</p>)}
      </details>)}
    </div>}
  </Card>;
}
