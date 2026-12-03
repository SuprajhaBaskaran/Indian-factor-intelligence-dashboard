import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {createServer} from "vite";
const app=await createServer({server:{middlewareMode:true,watch:null},optimizeDeps:{noDiscovery:true},appType:"custom"});
const checks=[];
try {
  const {simulationInputs}=await app.ssrLoadModule("/src/lib/portfolioSimulation.ts");
  const {compareReplacements}=await app.ssrLoadModule("/src/lib/replacement.ts");
  const {monitorPortfolio,transitionAlerts,updateAlert,countUnread}=await app.ssrLoadModule("/src/lib/notifications.ts");
  const {loadInbox,saveInbox}=await app.ssrLoadModule("/src/lib/notificationPersistence.ts");
  const fixture=()=>simulationInputs("Deterioration");
  const alpha="SIM-ALPHA",beta="SIM-BETA",gamma="SIM-GAMMA";
  const universe=[alpha,beta,gamma].map(symbol=>({symbol,industry:"Fictional peers"}));
  const comparison=(modify=()=>{},candidates=universe)=>{
    const {context,request}=fixture();
    modify(context,request);
    return compareReplacements(alpha,candidates,request,context,true);
  };
  const check=async (name,fn)=>{await fn();checks.push(name);console.log("PASS",name);};
  await check("aligned peer, quality and tradeoffs",()=>{
    const row=comparison().candidates.find(r=>r.symbol===beta);
    assert.equal(row.eligibility,"research"); assert.ok(row.strengths.includes("return20"));
    assert.equal(row.relation,"Same documented industry");assert.equal(row.features.at(-1).difference,null);
    assert.equal(comparison().best,null);
    const mixed=comparison(c=>{const h=c.history;c.history=s=>s===beta?{...h(s),
      closes:h(s).closes.map((v,i)=>({...v,close:100+(i%2?20:-20)}))}:h(s);}).candidates.find(r=>r.symbol===beta);
    assert.ok(mixed.strengths.length);assert.ok(mixed.weaknesses.includes("volatility20"));
  });
  await check("discovery, quote, sparse and discontinuous exclusions",()=>{
    assert.equal(comparison(()=>{},[{symbol:beta,discoveryOnly:true}]).candidates[0].eligibility,"discovery_only");
    const missing=comparison(c=>{const q=c.quote;c.quote=s=>s===beta?{...q(s),raw_price:null}:q(s);});
    assert.ok(missing.candidates.find(r=>r.symbol===beta).reasons.includes("QUOTE_EVIDENCE_UNAVAILABLE"));
    for (const mode of ["sparse","different window","corporate action"]) {
      const r=comparison(c=>{const h=c.history;c.history=s=>s!==beta?h(s):mode==="corporate action"?
        {...h(s),adjustment:"unsupported"}:{...h(s),closes:mode==="sparse"?h(s).closes.slice(-4):h(s).closes.map((v,i)=>i===2?{...v,session_date:"2025-01-02"}:v)};});
      assert.equal(r.candidates.find(x=>x.symbol===beta).score,null,mode);
    }
  });
  await check("ranking stable, absence of targets withholds switch",()=>{
    assert.deepEqual(comparison().candidates.map(r=>r.symbol),comparison(()=>{},[...universe].reverse()).candidates.map(r=>r.symbol));
    assert.ok(comparison(c=>{c.strategic.verified=false;}).candidates.every(r=>!r.switchPlan));
  });
  await check("switch delegates cash, costs, sector and quantities to Phase 3",()=>{
    const make=(c,r,cash)=>{
      c.strategic.targets=[{symbol:alpha,weight:0,sector:"Held sector"},{symbol:beta,weight:.04,sector:"Candidate sector"}];
      c.sector=s=>s===alpha?"Held sector":"Candidate sector";
      r.cash=cash;
      r.holdings.push({symbol:gamma,quantity:10});
      c.strategic.targets.push({symbol:gamma,weight:.01,sector:"Candidate sector"});
      r.minimumTradeValue=1000;
    };
    const pair=universe.filter(r=>r.symbol!==gamma);
    const liquid=comparison((c,r)=>make(c,r,95000),pair).candidates[0];
    assert.equal(liquid.eligibility,"executable");
    assert.ok(liquid.sectorAfter>liquid.sectorBefore);assert.ok(liquid.switchPlan.costs.buyCost>0);
    assert.ok(liquid.switchPlan.costs.unsettledNetSale>0);
    assert.equal(liquid.switchPlan.rows.find(r=>r.symbol===alpha).feasible,-80);
    const illiquid=comparison((c,r)=>make(c,r,500),pair).candidates[0];
    assert.equal(illiquid.switchPlan,null);
  });
  await check("alert event identity, lifecycle, evidence guard and frozen horizon",()=>{
    const {context,request}=fixture();
    const signals=monitorPortfolio(request,context,[]);
    const signal=signals.find(r=>r.category==="HOLDING_DETERIORATION");
    const first=transitionAlerts([], [{...signal,severity:"review"}],context,request.version);
    assert.ok(first.length); assert.equal(first[0].snapshotId,context.snapshotId);
    assert.equal(first[0].portfolioVersion,1);assert.equal(first[0].id,transitionAlerts([], [{...signal,severity:"review"}],context,1)[0].id);
    const next={...context,snapshotId:"fictional-2",cutoff:"2025-01-22T11:00:00+05:30",now:"2025-01-22T13:00:00+05:30"};
    assert.deepEqual(transitionAlerts(first,[{...signal,severity:"review"}],next,2),first);
    assert.deepEqual(transitionAlerts(first,[],next,2),first);
    assert.deepEqual(transitionAlerts(first,[{...signal,observedAt:"2025-01-30"}],next,2),first);
    const escalated=transitionAlerts(first,[signal],next,2);
    assert.equal(escalated[0].status,"superseded");assert.equal(escalated[1].evaluation.horizon,20);
    assert.equal(escalated[1].evaluation.kind,"descriptive");assert.equal(escalated[1].evaluation.availability,"pending");
    const resolved=transitionAlerts(escalated,[{...signal,active:false}],next,3);
    assert.equal(resolved[1].status,"resolved");
    const recurring=transitionAlerts(resolved,[signal],next,3);
    assert.equal(recurring.length,3);
    assert.notEqual(recurring[1].id,recurring[2].id);
    const removed=transitionAlerts(recurring,[],next,4,{symbols:[],sectors:[]});
    assert.equal(removed[2].status,"superseded");
    const lifecycle=updateAlert(removed,removed[2].id,"acknowledge",next.now);
    assert.equal(countUnread(lifecycle),2);assert.equal(lifecycle[2].status,"superseded");
    assert.equal(lifecycle[2].acknowledgedAt,next.now);assert.throws(()=>transitionAlerts(first,[],{...next,simulation:false},2));
    const risk=monitorPortfolio({...request,preference:"conservative"},context,[]).find(r=>r.category==="HOLDING_CONCENTRATION");
    assert.equal(risk.threshold,.035);
  });
  await check("dated concentration produces one descriptive alert per condition",()=>{
    const {context,request}=fixture();
    context.quoteClock=undefined;
    context.strategic.verified=false;
    request.cash=1000;
    const active=monitorPortfolio(request,context,[]);
    assert.equal(active.filter(row=>row.category==="DATA_UNAVAILABLE").length,1);
    assert.ok(active.some(row=>row.category==="DATED_HOLDING_CONCENTRATION"&&row.active));
    assert.ok(active.some(row=>row.category==="DATED_SECTOR_CONCENTRATION"&&row.active));
    assert.ok(!active.some(row=>row.category==="HOLDING_CONCENTRATION"||row.category==="ALLOCATION_DEVIATION"));
    const first=transitionAlerts([],active,context,request.version);
    assert.deepEqual(transitionAlerts(first,active,context,request.version),first);
    request.cash=900000;
    const resolved=transitionAlerts(first,monitorPortfolio(request,context,[]),context,request.version);
    assert.equal(resolved.find(row=>row.category==="DATED_HOLDING_CONCENTRATION").status,"resolved");
  });
  await check("database contract rejects failures and fixture writes",async()=>{
    const {context,request}=fixture();
    const rows=transitionAlerts([],monitorPortfolio(request,context,[]),context,request.version);
    const existing={revision:3,rows:[]};
    const cloned=structuredClone(existing);
    await assert.rejects(saveInbox(()=>assert.fail("Synthetic reached RPC"),existing,rows,1));
    await assert.rejects(saveInbox(async (name,payload)=>{
      assert.equal(name,"write_notification_inbox_v4");assert.equal(payload.p_portfolio_version,1);
      return {data:null,error:{code:"40001"}};
    },existing,rows.map(row=>({...row,simulation:false})),1));
    assert.deepEqual(existing,cloned);
    await assert.rejects(loadInbox(async()=>({data:null,error:{code:"42501"}})));
  });
  if (process.env.PHASE3_REAL_SNAPSHOT) await check("real snapshot remains observational and only emits supported dated or data notices",async()=>{
    const root=process.env.PHASE3_REAL_SNAPSHOT;
    const oldFetch=globalThis.fetch;
    try {
      globalThis.fetch=async url=>{
        const key=String(url).split("?")[0].split("/data/").at(-1);
        try {return new Response(await readFile(join(root,key)),{status:200});}
        catch {return new Response("",{status:404});}
      };
      const {loadDashboardData,getStocks}=await app.ssrLoadModule("/src/lib/data.ts");
      const {snapshotPortfolioContext}=await app.ssrLoadModule("/src/lib/product.ts");
      await loadDashboardData();
      const ctx=snapshotPortfolioContext("2026-11-30T14:00:00+05:30");
      const request={holdings:[{symbol:"360ONE",quantity:1}],cash:1000,preference:"moderate",version:null};
      const r=compareReplacements("360ONE",getStocks().slice(0,40).map(row=>({symbol:row.symbol})),request,ctx,true);
      assert.ok(r.candidates.length);assert.ok(r.candidates.every(row=>!row.switchPlan&&["withheld","observational","discovery_only"].includes(row.eligibility)));
      const notices=transitionAlerts([],monitorPortfolio(request,ctx,[]),ctx,null);
      assert.ok(notices.length);assert.ok(notices.every(a=>a.category.startsWith("DATA_")||a.category.startsWith("DATED_")));
      console.log(JSON.stringify({mode:"real",ranked:r.candidates.filter(c=>c.score!==null).length,notices:notices.map(r=>r.category)}));
    } finally {globalThis.fetch=oldFetch;}
  });
  console.log(checks.length,"Phase 4 regression groups passed");
} finally {await app.close();}
