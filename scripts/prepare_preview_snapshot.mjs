import {mkdir,writeFile} from "node:fs/promises";
import {dirname,join,resolve,relative,isAbsolute,sep} from "node:path";
import {fileURLToPath} from "node:url";
import {loadMonitoringGeneration} from "./run_portfolio_monitor.mjs";

async function main(){
  const [input,output,approvedHash,mode,...extra]=process.argv.slice(2);
  if (extra.length || (mode !== undefined && mode !== "--build")) throw Error("Unsupported preview option");
  if(!input||!output||!/^[a-f0-9]{64}$/.test(approvedHash??"")) throw Error("Approved pointer digest required");
  const repo=resolve(dirname(fileURLToPath(import.meta.url)),"..");
  const destination=resolve(output);
  const rel=relative(repo,destination);
  if(!rel||(!rel.startsWith(".."+sep)&&!isAbsolute(rel))) throw Error("Use a new output outside the checkout");
  const chosen=await loadMonitoringGeneration(resolve(input),undefined,approvedHash);
  // The current approved preview scope is observational.
  if(chosen.manifest.readiness.executable_portfolio_targets?.status==="ready" ||
      JSON.parse(chosen.artifacts.get("valuation_quotes")).some(q=>q.execution_planning_permitted)) {
    throw Error("Executable generation requires separate review");
  }
  await mkdir(destination);
  const publicRoot=mode === "--build" ? join(destination,"public") : destination;
  const data=join(publicRoot,"data"), generation=join(data,"snapshots",chosen.id);
  await mkdir(generation,{recursive:true});
  await writeFile(join(generation,"manifest.json"),chosen.body,{flag:"wx"});
  for(const [name,bytes] of chosen.artifacts) await writeFile(join(generation,name+".json"),bytes,{flag:"wx"});
  await writeFile(join(data,"snapshot-pointer.json"),chosen.pointerBytes,{flag:"wx"});
  if (mode === "--build") {
    const {build}=await import("vite");
    // Use only the authorized generation as Vite's public directory. Vite copies
    // this immutable data into dist, alongside the compiled frontend.
    await build({root:repo,publicDir:publicRoot,build:{outDir:join(destination,"dist")}});
  }
  console.log(JSON.stringify({generation:chosen.id,artifacts:chosen.artifacts.size,scope:"observational"}));
}
main().catch(()=>{console.error("Preview snapshot preparation failed; check approved digest, input and new isolated destination.");process.exitCode=1;});
