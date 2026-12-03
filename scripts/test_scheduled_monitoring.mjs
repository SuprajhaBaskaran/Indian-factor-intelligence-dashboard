import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {once} from "node:events";
import {createHash} from "node:crypto";
import {createServer as createHttpServer} from "node:http";
import {mkdtemp,readFile,writeFile,mkdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {createServer} from "vite";
import {loadMonitoringGeneration,processMonitoring} from "./run_portfolio_monitor.mjs";

const disabled=spawnSync(process.execPath,["scripts/run_portfolio_monitor.mjs"],{
  env:{...process.env,PORTFOLIO_MONITOR_ENABLED:"0",PORTFOLIO_MONITOR_SERVICE_KEY:"TEST_SECRET_FIXTURE"},encoding:"utf8"});
assert.equal(disabled.status,1);
assert.doesNotMatch(disabled.stderr,/TEST_SECRET_FIXTURE/);
console.log("PASS disabled worker and redacted failure");

const fixturesOnly=process.argv.includes("--fixtures-only");
const root=fixturesOnly?await mkdtemp(join(tmpdir(),"monitor-fixture-")):resolve(process.argv[2]??"../phase6/site/data");
if(fixturesOnly){
  const id="a".repeat(32);
  const folder=join(root,"snapshots",id);
  await mkdir(folder,{recursive:true});
  const entry={generation_id:id,size:2,sha256:createHash("sha256").update("[]").digest("hex")};
  const manifest=JSON.stringify({schema_version:1,generation_id:id,information_cutoff:"2025-01-21T08:00:00Z",
    model_configuration_version:"fictional-v1",readiness:{},
    artifacts:{stock_prices_daily:entry,valuation_quotes:entry}});
  await writeFile(join(folder,"manifest.json"),manifest);
  await writeFile(join(folder,"stock_prices_daily.json"),"[]");
  await writeFile(join(folder,"valuation_quotes.json"),"[]");
  await writeFile(join(root,"snapshot-pointer.json"),JSON.stringify({schema_version:1,generation_id:id,
    published_at:"2025-01-21T09:00:00Z",manifest_sha256:createHash("sha256").update(manifest).digest("hex")}));
}
const selected=await loadMonitoringGeneration(root);
const pointerHash=createHash("sha256").update(selected.pointerBytes).digest("hex");
await assert.rejects(loadMonitoringGeneration(root,selected.id,"0".repeat(64)),/Unapproved pointer/);
await assert.rejects(loadMonitoringGeneration(root,"0".repeat(32)));
const bad=await mkdtemp(join(tmpdir(),"monitor-corrupt-"));
await mkdir(join(bad,"snapshots",selected.id),{recursive:true});
await writeFile(join(bad,"snapshot-pointer.json"),JSON.stringify(selected.pointer));
await writeFile(join(bad,"snapshots",selected.id,"manifest.json"),"{}");
await assert.rejects(loadMonitoringGeneration(bad),/checksum/);
console.log("PASS immutable selection and corrupt snapshot rejection");

const app=await createServer({server:{middlewareMode:true,watch:null,hmr:false},optimizeDeps:{noDiscovery:true},appType:"custom"});
const nativeFetch=globalThis.fetch;
try {
  const {evaluateMonitoring,monitoringSnapshotIsStale}=await app.ssrLoadModule("/src/lib/monitoringService.ts");
  const {simulationInputs}=await app.ssrLoadModule("/src/lib/portfolioSimulation.ts");
  const {request,context}=simulationInputs("Deterioration");
  assert.equal(monitoringSnapshotIsStale(context,true),false);
  assert.equal(monitoringSnapshotIsStale(context,false),true);
  assert.equal(monitoringSnapshotIsStale({...context,quoteClock:{...context.quoteClock,verifiedThrough:"invalid"}},true),true);
  const user={...request,owner:"fixture-a",portfolioId:"fixture-portfolio",watchlist:[],revision:0,rows:[]};
  const user2={...user,owner:"fixture-b"};
  const optedOut={...user,owner:"fixture-out",enabled:false};
  let locked=false,fail=true;
  const done=new Set(),accounts=[user,user2,optedOut];
  const rpc=async(name,params)=>{
    if(name==="monitor_begin_v9") {
      if(locked) return -1;
      locked=true;return 2;
    }
    if(name==="monitor_batch_v9") return accounts.filter(x=>x.enabled!==false&&!done.has(x.owner) && x.owner>(params.p_after??""));
    if(name==="monitor_commit_v9") {
      if(params.p_owner===user2.owner&&fail){fail=false;return false;}
      const who=accounts.find(x=>x.owner===params.p_owner);
      who.rows=params.p_rows;done.add(who.owner);
      return true;
    }
    if(name==="monitor_finish_v9"){locked=false;return null;}
    if(name==="monitor_attempt_v9") return null;
    throw Error("Unexpected route");
  };
  const calls={rpc,generation:context.snapshotId,stale:false,evaluate:(a,now)=>
    evaluateMonitoring(a.rows,a,{...context,now},a.watchlist)};
  // Use the historical fictional clock for the engine's fresh market fixture.
  const fixtureCalls={...calls,evaluate:a=>evaluateMonitoring(a.rows,a,context,a.watchlist)};
  const [first,parallel]=await Promise.all([processMonitoring(fixtureCalls),processMonitoring(fixtureCalls)]);
  assert.equal(first.status,"partial");
  assert.equal(parallel.status,"locked");
  assert.ok(user.rows.some(row=>row.category==="HOLDING_DETERIORATION" && row.readAt===null && row.simulation));
  assert.deepEqual(optedOut.rows,[]);
  assert.equal((await processMonitoring(fixtureCalls)).processed,1);
  assert.equal((await processMonitoring(fixtureCalls)).processed,0);
  assert.deepEqual(evaluateMonitoring(user.rows,user,context,[]),user.rows);
  const stale=evaluateMonitoring(user.rows,user,context,[],true);
  for(const row of user.rows) assert.deepEqual(stale.find(r=>r.id===row.id),row);
  console.log("PASS offline fictional generation, opted-out exclusion, concurrent run, conflict, retry, browser deduplication and stale preservation");

  if(!fixturesOnly){
  globalThis.fetch=async url=>{
    try{return new Response(await readFile(join(root,String(url).replace(/^\/data\//,""))));}
    catch{return new Response(null,{status:404});}
  };
  const data=await app.ssrLoadModule("/src/lib/data.ts");
  const {snapshotPortfolioContext}=await app.ssrLoadModule("/src/lib/product.ts");
  await data.loadDashboardData();
  const now=new Date().toISOString();
  const real=snapshotPortfolioContext(now);
  const rows=evaluateMonitoring([],{version:1,preference:"moderate",cash:0,holdings:[{symbol:"360ONE",quantity:1}]},real,[],true);
  assert.equal(real.snapshotId,selected.id);
  assert.ok(rows.length>0);
  assert.ok(rows.every(row=>!row.simulation && row.generatedAt===now && row.readAt===null &&
      (row.category==="DATA_STALE"||row.category.startsWith("DATED_"))));
  console.log(JSON.stringify({test:"real snapshot",conditions:rows.length,datedConditions:rows.filter(row=>row.category.startsWith("DATED_")).length}));
  }
} finally {globalThis.fetch=nativeFetch;await app.close();}

if(process.argv.includes("--cli")) {
  let persisted=[], finished=null, batches=0;
  const account={owner:"fixture-offline",portfolioId:"fixture-portfolio",version:1,revision:0,
    holdings:[{symbol:"360ONE",quantity:1}],preference:"moderate",cash:0,watchlist:[],rows:[]};
  const fixture=createHttpServer(async(req,res)=>{
    const chunks=[];
    for await (const value of req) chunks.push(value);
    const body=JSON.parse(Buffer.concat(chunks));
    if(req.headers.authorization!=="Bearer LOOPBACK_FIXTURE_ONLY"){res.writeHead(401).end();return;}
    let result;
    switch(req.url) {
      case "/rest/v1/rpc/monitor_begin_v9": result=1;break;
      case "/rest/v1/rpc/monitor_batch_v9": result=batches++?[]:[account];break;
      case "/rest/v1/rpc/monitor_commit_v9": persisted=body.p_rows;result=true;break;
      case "/rest/v1/rpc/monitor_finish_v9": finished=body.p_summary;result=null;break;
      default:res.writeHead(404).end();return;
    }
    res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify(result));
  });
  fixture.listen(0,"127.0.0.1");
  await once(fixture,"listening");
  try {
    const child=spawn(process.execPath,["scripts/run_portfolio_monitor.mjs",root,selected.id],{
      env:{...process.env,PORTFOLIO_MONITOR_ENABLED:"1",PORTFOLIO_MONITOR_REFRESH_FAILED:"1",
        PORTFOLIO_MONITOR_POINTER_SHA256:pointerHash,
        PORTFOLIO_MONITOR_SUPABASE_URL:"http://127.0.0.1:"+fixture.address().port,
        PORTFOLIO_MONITOR_SERVICE_KEY:"LOOPBACK_FIXTURE_ONLY"},stdio:["ignore","pipe","pipe"],windowsHide:true,
    });
    let output="";
    child.stdout.on("data",chunk=>output+=chunk);
    child.stderr.on("data",chunk=>output+=chunk);
    const [code]=await once(child,"close");
    assert.equal(code,0,output);
    assert.equal(finished.status,"complete");
    assert.ok(persisted.every(row=>!row.simulation&&row.readAt===null&&(row.category.startsWith("DATA_")||row.category.startsWith("DATED_"))));
    assert.ok(persisted.length);
    assert.doesNotMatch(output,/LOOPBACK_FIXTURE_ONLY|fixture-offline|360ONE/);
    console.log("PASS unattended CLI through isolated loopback RPC, failed-refresh quality conditions and redacted aggregate output");
  } finally {await new Promise((done,reject)=>fixture.close(err=>err?reject(err):done()));}
}
