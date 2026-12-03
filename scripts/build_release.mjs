import { createHash } from "node:crypto";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "vite";
import { loadMonitoringGeneration } from "./run_portfolio_monitor.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const hashPattern = /^[a-f0-9]{64}$/;
const required = ["valuation_quotes","stock_prices_daily","backtest_chronological_coverage",
  "regime_predictions","factor_returns","factor_allocations","factor_baskets","experiment_manifest",
  "portfolio_targets","market_index","stocks","stock_prices"];
const strategies = ["Dynamic Regime Factor Allocation","Static 25/25/25/25","Nifty 200 Buy & Hold","Universe Equal-Weight"];
const months = Array.from({length:152},(_,i)=>new Date(Date.UTC(2014,2+i,1)).toISOString().slice(0,7));

async function main() {
  const {DASHBOARD_RELEASE_DATA_DIR, DASHBOARD_RELEASE_POINTER_SHA256, DASHBOARD_RELEASE_ARCHIVE_FILE,
    DASHBOARD_RELEASE_ARCHIVE_SHA256} = process.env;
  if (!DASHBOARD_RELEASE_DATA_DIR || !DASHBOARD_RELEASE_ARCHIVE_FILE ||
      !hashPattern.test(DASHBOARD_RELEASE_POINTER_SHA256??"") || !hashPattern.test(DASHBOARD_RELEASE_ARCHIVE_SHA256??"")) {
    throw Error("Set the approved release data and archive paths and their SHA-256 values.");
  }
  if(process.env.VITE_HISTORICAL_PRESENTATION==="1") throw Error("The fictional presentation build is prohibited in a hosted release.");
  const clientUrl=process.env.VITE_SUPABASE_URL;
  const clientKey=process.env.VITE_SUPABASE_ANON_KEY;
  if(Boolean(clientUrl)!==Boolean(clientKey)) throw Error("Set both public Supabase client variables or neither for an offline build check.");
  if(clientUrl && clientKey){
    let target,role;
    try{
      target=new URL(clientUrl);
      const parts=clientKey.split(".");
      if(parts.length===3) role=JSON.parse(Buffer.from(parts[1],"base64url")).role;
    }catch{throw Error("Invalid public Supabase configuration.");}
    if(target.protocol!=="https:" || target.hostname.endsWith(".invalid") || target.username || target.password ||
      target.pathname!=="/" || target.search || target.hash || !(clientKey.startsWith("sb_publishable_") || role==="anon")) {
      throw Error("Hosted builds require a real HTTPS project root and a public publishable or anon key.");
    }
  }
  const chosen = await loadMonitoringGeneration(resolve(DASHBOARD_RELEASE_DATA_DIR), undefined, DASHBOARD_RELEASE_POINTER_SHA256);
  if(chosen.artifacts.size!==42 || required.some(name=>!chosen.artifacts.has(name))) throw Error("Required release artifacts are missing.");
  const archiveBytes = await readFile(resolve(DASHBOARD_RELEASE_ARCHIVE_FILE));
  if(sha(archiveBytes)!==DASHBOARD_RELEASE_ARCHIVE_SHA256) throw Error("Archived return digest mismatch.");
  const rows = JSON.parse(archiveBytes);
  if(!Array.isArray(rows)) throw Error("Archived return series must be an array.");
  for(const name of strategies) {
    const matches=rows.filter(row=>row.strategy_name===name && months.includes(row.month));
    if(matches.length!==months.length || new Set(matches.map(row=>row.month)).size!==months.length ||
        matches.some(row=>!Number.isFinite(row.monthly_return)||row.monthly_return<=-1)) throw Error("Archived return periods are incomplete.");
  }

  process.env.VITE_HISTORICAL_PRESENTATION="0";
  process.env.VITE_SUPABASE_URL=clientUrl??"";
  process.env.VITE_SUPABASE_ANON_KEY=clientKey??"";
  process.env.VITE_RELEASE_SNAPSHOT_REQUIRED="1";
  process.env.VITE_RELEASE_BASELINE="1";
  await build({publicDir:false,build:{outDir:"dist",emptyOutDir:true}});
  const publicDir=resolve("dist");
  const data=join(publicDir,"data");
  const selected=join(data,"snapshots",chosen.id);
  const research=join(publicDir,"research-baseline");
  await mkdir(selected,{recursive:true});
  await mkdir(research);
  await writeFile(join(data,"snapshot-pointer.json"),chosen.pointerBytes);
  await writeFile(join(selected,"manifest.json"),chosen.body);
  for(const [name,bytes] of chosen.artifacts) await writeFile(join(selected,name+".json"),bytes);
  const archive=JSON.stringify({source:"Archived monthly return export · SHA-256 "+DASHBOARD_RELEASE_ARCHIVE_SHA256.slice(0,12),
    sha256:DASHBOARD_RELEASE_ARCHIVE_SHA256,rows});
  await writeFile(join(research,"monthly-returns.json"),archive);
  const distributed=await loadMonitoringGeneration(resolve("dist/data"),chosen.id,DASHBOARD_RELEASE_POINTER_SHA256);
  if(distributed.artifacts.size!==42 || await readFile("dist/research-baseline/monthly-returns.json","utf8")!==archive) {
    throw Error("Release distribution is incomplete.");
  }
  if(process.argv.includes("--prebuilt")){
    const {routes}=JSON.parse(await readFile("vercel.json","utf8"));
    const output=resolve(".vercel/output");
    await mkdir(output,{recursive:true});
    await cp(resolve("dist"),join(output,"static"),{recursive:true,force:false,errorOnExist:true});
    await writeFile(join(output,"config.json"),JSON.stringify({version:3,routes},null,2),{flag:"wx"});
  }
  console.log("Release artifact digests verified",distributed.artifacts.size,"archived return rows",rows.length);
}

main().catch(error=>{console.error("Release build failed:",error.message);process.exitCode=1;});
