import {useEffect,useState} from "react";
import {supabase} from "@/lib/supabase";
import {getMonthlyPriceCoverage,getNifty500DataAudit,getObservedQuote,getStocks} from "@/lib/data";
import {version} from "../../package.json";
import { Badge, Card, Table } from "@/components/UI";
import { getEodRefreshStatus, getLangGraphRunReport, getSnapshotStatus } from "@/lib/data";
import { assessDailyRisk } from "@/lib/product";
import type { EodRefreshStatus } from "@/types";

type EodRefreshStatusWithAttempts = EodRefreshStatus & {
  last_successful_session?: string | null;
  last_attempted_date?: string | null;
  last_attempted_status?: string | null;
  last_attempted_message?: string | null;
};

type OperationalStatus = {portfolioRpc:boolean;inboxRpc:boolean;
  workerRun?:{status:string;generation:string;startedAt:string;completedAt:string|null}|null;lastEvaluation?:string|null};

export function AdminStatusPage() {
  const [status,setStatus]=useState<OperationalStatus|null>(null);
  const [error,setError]=useState("");
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!supabase) return;
    let active=true;
    void supabase.rpc("admin_service_status_v1").then(({data,error})=>{
      if(!active) return;
      if(error || typeof data?.portfolioRpc!=="boolean" || typeof data?.inboxRpc!=="boolean"){
        setStatus(null);setError("The administrator service check could not be completed.");return;
      }
      setStatus(data);setError("");
    });
    return ()=>{active=false;};
  },[attempt]);
  const snapshot = getSnapshotStatus();
  const eod = getEodRefreshStatus();
  const eodMeta = eod as EodRefreshStatusWithAttempts;
  const report = getLangGraphRunReport();
  const risk = assessDailyRisk();
  const graphMissing = Boolean(snapshot && !snapshot.manifest.artifacts.langgraph_run_report);

  const audit=getNifty500DataAudit();
  const monthly=getMonthlyPriceCoverage();
  const stocks=getStocks();
  const chartCount=audit?.rows.filter(row=>monthly.has(row.symbol)).length;
  const quoteCount=stocks.filter(row=>getObservedQuote(row.symbol).raw_price!==null).length;
  const quoteState=snapshot?.manifest.readiness.current_market_quotes;
  const rows = [
    {item:"Application version",value:version},
    {item:"Snapshot integrity",value:snapshot?"Selected frontend artifacts verified":"Legacy data view"},
    {item:"Latest dated market observation",value:quoteState?.observation_date??"No dated quote published"},
    {item:"Nifty 200 stock coverage",value:stocks.length+" stock records · "+quoteCount+" with dated prices"},
    {item:"Nifty 500 selected chart coverage",value:audit?chartCount+"/"+audit.rows.length:"No discovery inventory"},

    { item: "Snapshot generation", value: snapshot?.manifest.generation_id ?? "Historical baseline" },
    { item: "Generated at", value: snapshot?.manifest.generated_at ?? "—" },
    { item: "Published at", value: snapshot?.publishedAt ?? "—" },
    { item: "Information cutoff", value: snapshot?.manifest.information_cutoff ?? "—" },
    { item: "Recorded refresh attempt", value: eod.status || "not loaded" },
    { item: "Requested date", value: eod.requested_date || "—" },
    { item: "Resolved EOD date", value: eod.resolved_date || "—" },
    { item: "Last successful session", value: eodMeta.last_successful_session ?? (eod.status === "ok" ? eod.resolved_date : null) ?? "—" },
    { item: "Stock rows", value: String(eod.stock_rows || 0) },
    { item: "Index rows", value: String(eod.index_rows || 0) },
    { item: "Started at", value: eod.started_at || "—" },
    { item: "Finished at", value: eod.finished_at || "—" },
    { item: "Last attempted date", value: eodMeta.last_attempted_date || "—" },
    { item: "Last attempted status", value: eodMeta.last_attempted_status || "—" },
    { item: "Daily risk status", value: `${risk.status} (${risk.executionMode})` },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Admin Status</h2>
        <p className="mt-1 text-sm text-slate-500">
          Publication, source observations and component readiness.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Badge color={eod.status === "ok" ? "green" : "amber"}>EOD {eod.status}</Badge>
        <Badge color={graphMissing || report.human_approval_required ? "amber" : "green"}>
          Human approval {graphMissing ? "status unavailable" : report.human_approval_required ? "required" : "not required"}
        </Badge>
        <Badge color={risk.status === "Normal" ? "green" : "amber"}>Risk {risk.status}</Badge>
      </div>

      {snapshot && <Card title="Component readiness">
        <Table columns={[{ key: "component", label: "Component" }, { key: "status", label: "Status" },
          { key: "date", label: "Observation" }, { key: "reason", label: "Limitations" }]}
          data={Object.entries(snapshot.manifest.readiness).map(([component, state]) => ({
            component: component.replaceAll("_", " "), status: state.status,
            date: state.observation_date ?? "—", reason: state.reason_codes.join(", ") || "—",
          }))} />
      </Card>}
      <Card title="Pipeline Snapshot" subtitle={eod.message}>
        <Table
          maxHeight="420px"
          columns={[
            { key: "item", label: "Item" },
            { key: "value", label: "Value" },
          ]}
          data={rows}
        />
      </Card>

      {eodMeta.last_attempted_status && (
        <Card title="Latest Attempt Note" subtitle="A failed/no-data attempt does not overwrite the last successful EOD">
          <div className="rounded-lg bg-slate-50 p-4 text-sm leading-6 text-slate-700">
            <p>
              Last successful resolved EOD remains <span className="font-semibold">{eod.resolved_date || "—"}</span>.
              Latest attempted refresh for <span className="font-semibold">{eodMeta.last_attempted_date}</span> returned{" "}
              <span className="font-semibold">{eodMeta.last_attempted_status}</span>.
            </p>
            {eodMeta.last_attempted_message && (
              <p className="mt-2 text-xs text-slate-500">{eodMeta.last_attempted_message}</p>
            )}
          </div>
        </Card>
      )}

      <Card title="Graph / Model Warnings">
        {report.warnings.length ? (
          <ul className="space-y-2 text-sm text-slate-700">
            {report.warnings.map((warning) => (
              <li key={warning} className="rounded-lg bg-amber-50 p-3 text-amber-800">
                {warning}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">{graphMissing ? "No graph run report was published with this snapshot." : "No model warnings in the current snapshot."}</p>
        )}
      </Card>

      <Card title="Backend service check" subtitle="Read-only · administrator authorization is checked by the database">
        {error&&<p role="alert" className="mb-3 text-sm text-amber-800">{error}</p>}
        <Table columns={[{key:"item",label:"Service"},{key:"value",label:"Observed state"}]} data={[
          {item:"Database",value:status?"Responded to the administrator check":supabase?"Connection unconfirmed":"Client not configured"},
          {item:"Portfolio read RPC",value:status?(status.portfolioRpc?"Installed":"Missing"):"Unconfirmed"},
          {item:"Notification inbox RPC",value:status?(status.inboxRpc?"Installed":"Missing"):"Unconfirmed"},
          {item:"Monitoring worker",value:status?.workerRun?.status??(status?"No recorded run":"Unconfirmed")},
          {item:"Latest worker start",value:status?.workerRun?.startedAt??"No recorded time"},
          {item:"Latest worker completion",value:status?.workerRun?.completedAt??"No recorded time"},
          {item:"Last successful account evaluation",value:status?.lastEvaluation??"No recorded evaluation"},
        ]}/>
        {supabase&&<button type="button" className="mt-3 rounded border px-3 py-2 text-sm" onClick={()=>setAttempt(value=>value+1)}>Recheck backend</button>}
      </Card>
    </div>
  );
}
