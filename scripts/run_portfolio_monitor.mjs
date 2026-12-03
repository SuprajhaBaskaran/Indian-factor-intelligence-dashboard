import {createHash,randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {resolve,join} from "node:path";
import {pathToFileURL} from "node:url";
import {createServer} from "vite";

const hash=bytes=>createHash("sha256").update(bytes).digest("hex");

export async function loadMonitoringGeneration(root,wanted,trustedPointerHash) {
  const pointerBytes=await readFile(join(root,"snapshot-pointer.json"));
  if(trustedPointerHash && hash(pointerBytes)!==trustedPointerHash) throw Error("Unapproved pointer digest");
  const pointer=JSON.parse(pointerBytes);
  const id=pointer.generation_id;
  if (pointer.schema_version!==1 || !/^[a-f0-9]{32}$/.test(id) || (wanted && wanted!==id)) throw Error("Invalid pointer");
  const folder=join(root,"snapshots",id);
  const body=await readFile(join(folder,"manifest.json"));
  if(hash(body)!==pointer.manifest_sha256) throw Error("Manifest checksum failed");
  const manifest=JSON.parse(body);
  const cutoff=Date.parse(manifest.information_cutoff), published=Date.parse(pointer.published_at);
  if(manifest.schema_version!==1 || manifest.generation_id!==id || !Number.isFinite(cutoff) ||
      !Number.isFinite(published) || published<cutoff || cutoff>Date.now() || published>Date.now() ||
      !manifest.model_configuration_version || !manifest.readiness) throw Error("Invalid provenance");
  const artifacts=new Map();
  for(const [key,entry] of Object.entries(manifest.artifacts)) {
    if(!/^[a-z][a-z0-9_]*$/.test(key) || entry.generation_id!==id) throw Error("Artifact identity failed");
    const raw=await readFile(join(folder,key+".json"));
    if(raw.length!==entry.size || hash(raw)!==entry.sha256) throw Error("Artifact checksum failed");
    artifacts.set(key,raw);
  }
  const dates=[...JSON.parse(artifacts.get("stock_prices_daily")),...JSON.parse(artifacts.get("valuation_quotes"))];
  for(const row of dates) if(row.session_date && (!/^\d{4}-\d{2}-\d{2}$/.test(row.session_date) ||
      Date.parse(row.session_date)>cutoff+19_800_000)) throw Error("Post-cutoff observation");
  return {id,manifest,artifacts,pointer,body,pointerBytes};
}

export async function processMonitoring({rpc,generation,stale,evaluate,maxAccounts=50,maxMs=120000}) {
  const run=randomUUID(), mode=stale?"stale":"current";
  const summary={run,generation,mode,eligible:0,processed:0,skipped:0,failed:0,newNotifications:0,
    duplicateSuppressions:0,unavailableConditions:0,status:"failed",retryPending:false};
  const eligible=await rpc("monitor_begin_v9",{p_run:run,p_generation:generation,p_mode:mode});
  if(eligible===-1) return {...summary,status:"locked",retryPending:true};
  summary.eligible=eligible;
  let after=null;
  const deadline=Date.now()+maxMs;
  const mark=async (owner,status)=>{
    try {await rpc("monitor_attempt_v9",{p_run:run,p_owner:owner,p_status:status});}
    catch {summary.retryPending=true;}
  };
  try {
    summary.status="complete";
    let handled=0;
    while(true) {
      if(Date.now()>=deadline){summary.status="partial";break;}
      const batch=await rpc("monitor_batch_v9",{p_run:run,p_after:after});
      if(!Array.isArray(batch) || batch.length>10) throw Error("Invalid batch");
      if(!batch.length) break;
      for(const account of batch) {
        if(handled>=maxAccounts || Date.now()>=deadline){summary.status="partial";break;}
        handled++;
        after=account.owner;
        try {
          if(!Number.isSafeInteger(account.version) || !["moderate","aggressive","conservative"].includes(account.preference)) throw Error("Invalid account state");
          const rows=evaluate(account,new Date().toISOString());
          const ids=new Set(account.rows.map(row=>row.id));
          const created=rows.filter(row=>!ids.has(row.id));
          const ok=await rpc("monitor_commit_v9",{p_run:run,p_owner:account.owner,p_portfolio:account.portfolioId,
            p_version:account.version,p_revision:account.revision,p_rows:rows});
          if(!ok){summary.skipped++;await mark(account.owner,"skipped");continue;}
          summary.processed++;
          summary.newNotifications+=created.length;
          summary.duplicateSuppressions+=Number(created.length===0 && rows.length>0);
          summary.unavailableConditions+=created.filter(x=>["DATA_STALE","DATA_UNAVAILABLE"].includes(x.category)).length;
        } catch {summary.failed++;await mark(account.owner,"failed");}
      }
      if(summary.status==="partial") break;
    }
    if(summary.failed || summary.skipped) summary.status="partial";
  } catch {summary.status="failed";}
  summary.retryPending=summary.status!=="complete";
  await rpc("monitor_finish_v9",{p_run:run,p_status:summary.status,p_summary:summary});
  return summary;
}

async function main() {
  if(process.env.PORTFOLIO_MONITOR_ENABLED!=="1") throw Error("Disabled");
  const [dir,wanted]=process.argv.slice(2);
  if(!dir) throw Error("Specify immutable data directory");
  const base=new URL(process.env.PORTFOLIO_MONITOR_SUPABASE_URL??"");
  const secret=process.env.PORTFOLIO_MONITOR_SERVICE_KEY;
  if(!secret || !["https:","http:"].includes(base.protocol) || (base.protocol==="http:"&&!["127.0.0.1","localhost"].includes(base.hostname)) ||
      base.username || base.password || base.pathname!=="/") throw Error("Invalid backend configuration");
  const nativeFetch=globalThis.fetch;
  const rpc=async(name,payload)=>{
    const response=await nativeFetch(new URL("/rest/v1/rpc/"+name,base),{method:"POST",redirect:"error",
      headers:{apikey:secret,Authorization:"Bearer "+secret,"Content-Type":"application/json"},body:JSON.stringify(payload),
      signal:AbortSignal.timeout(8000)});
    if(!response.ok) throw Error("Backend operation failed");
    const body=await response.text();
    return body?JSON.parse(body):null;
  };
  const pointerHash=process.env.PORTFOLIO_MONITOR_POINTER_SHA256;
  if (!/^[a-f0-9]{64}$/.test(pointerHash??"")) throw Error("Approved pointer digest required");
  const selected=await loadMonitoringGeneration(resolve(dir),wanted,pointerHash);
  const app=await createServer({server:{middlewareMode:true,watch:null,hmr:false},optimizeDeps:{noDiscovery:true},appType:"custom"});
  try {
    globalThis.fetch=async input=>{
      const path=String(input);
      if(path==="/data/snapshot-pointer.json") return new Response(JSON.stringify(selected.pointer));
      const prefix="/data/snapshots/"+selected.id+"/";
      if(!path.startsWith(prefix)) return new Response(null,{status:404});
      const file=path.slice(prefix.length);
      const bytes=file==="manifest.json"?selected.body:selected.artifacts.get(file.replace(/\.json$/,""));
      return bytes?new Response(bytes):new Response(null,{status:404});
    };
    const data=await app.ssrLoadModule("/src/lib/data.ts");
    const {snapshotPortfolioContext}=await app.ssrLoadModule("/src/lib/product.ts");
    const {evaluateMonitoring,monitoringSnapshotIsStale}=await app.ssrLoadModule("/src/lib/monitoringService.ts");
    const {alertRule}=await app.ssrLoadModule("/src/lib/notifications.ts");
    if(alertRule!=="monitor-v1") throw Error("Unknown monitoring rule");
    await data.loadDashboardData();
    if(data.getSnapshotStatus()?.manifest.generation_id!==selected.id) throw Error("Selection failed");
    const initial=snapshotPortfolioContext();
    const ready=selected.manifest.readiness.current_market_quotes?.status==="ready";
    const stale=process.env.PORTFOLIO_MONITOR_REFRESH_FAILED==="1" || monitoringSnapshotIsStale(initial,ready);
    const summary=await processMonitoring({rpc,generation:selected.id,stale,evaluate:(account,now)=>{
      const context=snapshotPortfolioContext(now);
      if (!stale && monitoringSnapshotIsStale(context,ready)) throw Error("Freshness expired during run");
      return evaluateMonitoring(account.rows,account,context,account.watchlist,stale);
    }});
    console.log(JSON.stringify(summary));
    if(summary.status!=="complete") process.exitCode=1;
  } finally {globalThis.fetch=nativeFetch;await app.close();}
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(()=>{console.error("Portfolio monitoring failed before a complete run.");process.exitCode=1;});
}
