import {readFile,writeFile} from "node:fs/promises";
import {resolve, join, relative, isAbsolute, sep} from "node:path";
import {createHash} from "node:crypto";
import os from "node:os";
import { performance } from "node:perf_hooks";
import {createServer} from "vite";

const [input,output]=process.argv.slice(2).map(path=>resolve(path));
const rel=output&&relative(process.cwd(),output);
if (!input || !output || !rel || (!isAbsolute(rel) && !rel.startsWith(".."+sep))) throw new Error("Use a new output outside the repository.");
const app=await createServer({server:{middlewareMode:true,watch:null,hmr:false},optimizeDeps:{noDiscovery:true},appType:"custom"});
const originalFetch=globalThis.fetch;
const timing={};
const runs=30;
const time=async(key,fn)=>{
  const samples=[];
  for(let n=0;n<runs;n++){
    const start=performance.now();
    await fn();
    samples.push(performance.now()-start);
  }
  samples.sort((a,b)=>a-b);
  timing[key]={n:runs,median_ms:(samples[14]+samples[15])/2,p95_ms:samples[Math.ceil(.95*runs)-1]};
};
try {
  const data=await app.ssrLoadModule("/src/lib/data.ts");
  const product=await app.ssrLoadModule("/src/lib/product.ts");
  const {evaluatePortfolio}=await app.ssrLoadModule("/src/lib/portfolioEngine.ts");
  const {compareReplacements}=await app.ssrLoadModule("/src/lib/replacement.ts");
  const {monitorPortfolio,transitionAlerts}=await app.ssrLoadModule("/src/lib/notifications.ts");
  const requests=new Set();
  const disk=async key=>{
    try {return new Response(await readFile(join(input,key)));}
    catch {return new Response(null,{status:404});}
  };
  globalThis.fetch=url=>{
    const key=String(url).replace(/^\/data\//,"");
    requests.add(key);
    return disk(key);
  };
  const start=performance.now();
  await data.loadDashboardData();
  const first=performance.now()-start;
  await time("dashboard_loader_local_files",data.loadDashboardData);
  const manifest=data.getSnapshotStatus().manifest;
  const blobs=await Promise.all(Object.entries(manifest.artifacts).map(async ([name,payload])=>[name,payload,
    await readFile(join(input,"snapshots",manifest.generation_id,name+".json"))]));
  await time("sha256_all_artifacts_memory_sync",()=>{
    for(const [name,entry,bytes] of blobs) if(createHash("sha256").update(bytes).digest("hex")!==entry.sha256) throw Error(name);
  });
  const context=product.snapshotPortfolioContext("2026-11-30T14:00:00+05:30");
  const universe=data.getStocks().map(row=>({symbol:row.symbol}));
  const request={holdings:universe.slice(0,10).map(row=>({symbol:row.symbol,quantity:1})),
    cash:1000,preference:"moderate",version:null};
  await time("real_portfolio_10_holdings",()=>evaluatePortfolio(request,context));
  await time("real_replacement_screen_all_names",()=>compareReplacements(universe[0].symbol,universe,request,context,true));
  await time("real_notifications_10_holdings",()=>transitionAlerts([],monitorPortfolio(request,context,[]),context,null));
  const artifactBytes=Object.fromEntries(blobs.map(([key,entry])=>[key,entry.size]));
  const totalBytes=Object.values(artifactBytes).reduce((a,b)=>a+b,0);
  await writeFile(output,JSON.stringify({snapshot:manifest.generation_id,environment:{node:process.version,
    platform:os.platform(),release:os.release(),cpu:os.cpus()[0]?.model,logical_threads:os.cpus().length},
    first_local_loader_ms:first,eager_requested_count:requests.size,eager_requests:[...requests].sort(),
    artifact_bytes:artifactBytes,artifact_total_bytes:totalBytes,timing,
    note:"Vite SSR module load excluded. First loader call is process-first, OS file cache unknown. Repeats reflect warm process and local files, not browser latency."},null,2)+"\n",{flag:"wx"});
} finally {
  globalThis.fetch=originalFetch;
  await app.close();
}
