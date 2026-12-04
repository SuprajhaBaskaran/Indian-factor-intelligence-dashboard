import { useState } from "react";
import { Card } from "@/components/UI";
import { categories, countUnread, type Alert } from "@/lib/notifications";
import type { MonitoringSettings } from "@/lib/useMonitoring";
import { ResearchNotifications } from "@/components/ResearchNotifications";
import type { ResearchNoticeState } from "@/lib/researchNotices";

export function NotificationsPage({rows,error,refresh,change,openHolding,settings,history,changeSettings,updating,research,onNavigate}:{
  rows:Alert[]; error:string; refresh:()=>void;
  change:(id:string,action:"read"|"acknowledge"|"deliver")=>void; openHolding?:(symbol:string)=>void;
  history?:{generation:string;mode:string;evaluatedAt:string}[]|null;
  settings?:MonitoringSettings|null; changeSettings?:(enabled:boolean)=>void; updating?:boolean;
  research?:ResearchNoticeState; onNavigate?:(page:"trade-plan"|"stock-inspector"|"market-view"|"my-portfolio")=>void;
}) {
  const [category,setCategory]=useState("");
  const [severity,setSeverity]=useState("");
  const [page,setPage]=useState(0);
  const matches=rows.filter(r=>(!category||r.category===category)&&(!severity||r.severity===severity)).reverse();
  const current=Math.min(page,Math.max(0,Math.ceil(matches.length/10)-1));
  return <section className="space-y-4">
    <div><h2 className="text-xl font-bold text-slate-900">Updates</h2>
      <p className="mt-1 text-sm text-slate-500">What changed in the market, the model's picks and your portfolio, checked every time you sign in.</p></div>
    {research&&<ResearchNotifications state={research} openHolding={openHolding} onNavigate={onNavigate}/>}
    <details open={rows.length>0} className="group surface-card px-4 py-3">
    <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold text-slate-700">
      <span>Server alerts {rows.length>0&&<span className="pill pill-brand ml-1">{countUnread(rows)} unread</span>}</span>
      <span className="text-xs font-normal text-slate-400">{error?"Not connected · your updates above still work":"Advanced"}</span>
    </summary>
    <div className="mt-3 space-y-4">
    {changeSettings&&<Card title="Automatic monitoring">
      {settings?<><label className="text-sm"><input type="checkbox" className="mr-2" checked={settings.enabled} disabled={updating}
        onChange={event=>changeSettings(event.target.checked)}/> Allow scheduled evaluations of this portfolio</label>
        <p className="mt-1 text-sm text-slate-600">{settings.lastEvaluatedAt?"Last unattended evaluation "+settings.lastEvaluatedAt:"Awaiting an authorized scheduler run."}</p>
        {settings.generation&&<p className="text-xs text-slate-600">Snapshot {settings.generation}</p>}
      </>:<p className="text-sm text-slate-600">Automatic monitoring settings are unavailable.</p>}
    </Card>}
    {history&&history.length>0&&<Card title="Scheduled evaluations">
      <ul className="space-y-1 text-sm">{history.map((row,index)=><li key={row.evaluatedAt+index}>
        {new Date(row.evaluatedAt).toLocaleString()} · {row.mode==="stale"?"Dated evidence checks":"Current evidence checks"}
      </li>)}</ul>
    </Card>}
    <div className="flex flex-wrap gap-3 text-sm">
      <select aria-label="Category" className="p-2" value={category} onChange={e=>{setCategory(e.target.value);setPage(0);}}>
        <option value="">All categories</option>{categories.map(c=><option key={c} value={c}>{c.toLowerCase().replaceAll("_"," ")}</option>)}
      </select>
      <select aria-label="Severity" className="p-2" value={severity} onChange={e=>{setSeverity(e.target.value);setPage(0);}}>
        <option value="">All severities</option>{["information","review","warning","critical"].map(s=><option key={s}>{s}</option>)}
      </select>
      <button className="btn-ghost" onClick={refresh}>Retry server alerts</button>
    </div>
    {error&&<p role="alert" className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">{error} The updates above are worked out in your browser and do not depend on this service.</p>}
    <p className="text-sm">{countUnread(rows)} unread · {matches.length} matching alerts</p>
    {!matches.length&&!error&&<p className="text-sm text-slate-500">No server alerts.</p>}
    {matches.slice(current*10,current*10+10).map(row=><Card key={row.id} title={row.category.replaceAll("_"," ")+" · "+row.subject}>
      <p className="text-sm">{row.severity} · {row.status} · {row.acknowledgedAt?"Acknowledged":row.readAt?"Read":"Unread"}</p>
      <p className="mt-2 text-sm">{row.detail}</p>
      <p className="text-xs text-slate-600">Observed {row.observedAt} · Generated {row.generatedAt} · Snapshot {row.snapshotId} · Cutoff {row.cutoff} · {row.rule}</p>
      {row.value!==null&&<p className="text-xs">Observed value {row.value.toFixed(4)}{row.threshold!==null?` · threshold ${row.threshold}`:""}</p>}
      <p className="text-xs text-slate-600">Descriptive condition{row.evaluation.horizon?` · Future evaluation window ${row.evaluation.horizon} eligible sessions`:""}</p>
      <div className="mt-2 flex flex-wrap gap-3 text-sm">
        {!row.readAt&&<button className="underline" onClick={()=>change(row.id,"read")}>Mark read</button>}
        {!row.acknowledgedAt&&<button className="underline" onClick={()=>change(row.id,"acknowledge")}>Acknowledge</button>}
        {openHolding&&row.subject!=="portfolio"&&row.subject!=="model"&&!row.category.endsWith("SECTOR_CONCENTRATION")&&
          <button className="underline" onClick={()=>{change(row.id,"read");openHolding(row.subject);}}>Open stock and comparison</button>}
      </div>
    </Card>)}
    {matches.length>10&&<div className="flex gap-3 text-sm">
      <button disabled={current===0} onClick={()=>setPage(current-1)}>Previous</button><span>Page {current+1}</span>
      <button disabled={(current+1)*10>=matches.length} onClick={()=>setPage(current+1)}>Next</button>
    </div>}
    </div>
    </details>
  </section>;
}
