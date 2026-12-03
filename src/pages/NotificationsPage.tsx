import { useState } from "react";
import { Card } from "@/components/UI";
import { categories, countUnread, type Alert } from "@/lib/notifications";

export function NotificationsPage({rows,error,refresh,change,openHolding}:{
  rows:Alert[]; error:string; refresh:()=>void;
  change:(id:string,action:"read"|"acknowledge"|"deliver")=>void; openHolding?:(symbol:string)=>void;
}) {
  const [category,setCategory]=useState("");
  const [severity,setSeverity]=useState("");
  const [page,setPage]=useState(0);
  const matches=rows.filter(r=>(!category||r.category===category)&&(!severity||r.severity===severity)).reverse();
  const current=Math.min(page,Math.max(0,Math.ceil(matches.length/10)-1));
  return <section className="space-y-4">
    <div><h1 className="text-2xl font-semibold">Notifications</h1>
      <p className="text-sm text-slate-600">Evaluated in the app after sign-in, when a snapshot loads, or on refresh.</p></div>
    <div className="flex flex-wrap gap-3 text-sm">
      <select aria-label="Category" className="rounded border p-2" value={category} onChange={e=>{setCategory(e.target.value);setPage(0);}}>
        <option value="">All categories</option>{categories.map(c=><option key={c}>{c}</option>)}
      </select>
      <select aria-label="Severity" className="rounded border p-2" value={severity} onChange={e=>{setSeverity(e.target.value);setPage(0);}}>
        <option value="">All severities</option>{["information","review","warning","critical"].map(s=><option key={s}>{s}</option>)}
      </select>
      <button className="rounded border px-3" onClick={refresh}>Refresh monitoring</button>
    </div>
    {error&&<p role="alert" className="rounded border border-amber-400 p-3 text-sm">{error}</p>}
    <p className="text-sm">{countUnread(rows)} unread · {matches.length} matching alerts</p>
    {!matches.length&&!error&&<p className="text-sm">No alerts match the selected filters.</p>}
    {matches.slice(current*10,current*10+10).map(row=><Card key={row.id} title={row.category.replaceAll("_"," ")+" · "+row.subject}>
      <p className="text-sm">{row.severity} · {row.status} · {row.acknowledgedAt?"Acknowledged":row.readAt?"Read":"Unread"}</p>
      <p className="mt-2 text-sm">{row.detail}</p>
      <p className="text-xs text-slate-600">Observed {row.observedAt} · Snapshot {row.snapshotId} · Cutoff {row.cutoff} · {row.rule}</p>
      {row.value!==null&&<p className="text-xs">Observed value {row.value.toFixed(4)}{row.threshold!==null?` · threshold ${row.threshold}`:""}</p>}
      <p className="text-xs text-slate-600">Descriptive condition{row.evaluation.horizon?` · Future evaluation window ${row.evaluation.horizon} eligible sessions`:""}</p>
      <div className="mt-2 flex flex-wrap gap-3 text-sm">
        {!row.readAt&&<button className="underline" onClick={()=>change(row.id,"read")}>Mark read</button>}
        {!row.acknowledgedAt&&<button className="underline" onClick={()=>change(row.id,"acknowledge")}>Acknowledge</button>}
        {openHolding&&row.subject!=="portfolio"&&row.subject!=="model"&&row.category!=="SECTOR_CONCENTRATION"&&
          <button className="underline" onClick={()=>{change(row.id,"read");openHolding(row.subject);}}>Open stock and comparison</button>}
      </div>
    </Card>)}
    {matches.length>10&&<div className="flex gap-3 text-sm">
      <button disabled={current===0} onClick={()=>setPage(current-1)}>Previous</button><span>Page {current+1}</span>
      <button disabled={(current+1)*10>=matches.length} onClick={()=>setPage(current+1)}>Next</button>
    </div>}
  </section>;
}
