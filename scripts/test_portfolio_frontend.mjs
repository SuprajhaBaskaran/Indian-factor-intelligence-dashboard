import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "vite";

const server=await createServer({server:{middlewareMode:true,watch:null},optimizeDeps:{noDiscovery:true},appType:"custom"});
let count=0;
const check=async(name,fn)=>{await fn();count+=1;console.log("PASS "+name);};
try {
  const {evaluatePortfolio,currentEligibleQuote}=await server.ssrLoadModule("/src/lib/portfolioEngine.ts");
  const {validateHoldings,importHoldings}=await server.ssrLoadModule("/src/lib/portfolioInputs.ts");
  const {assessHoldingHealth}=await server.ssrLoadModule("/src/lib/holdingHealth.ts");
  const {simulationInputs,scenarios}=await server.ssrLoadModule("/src/lib/portfolioSimulation.ts");
  const {commitPortfolio,commitProposal,readPortfolio}=await server.ssrLoadModule("/src/lib/portfolioPersistence.ts");
  await check("failed account read never substitutes an empty writable portfolio",async()=>{
    const legacy=()=>assert.fail("Unexpected legacy fallback");
    await assert.rejects(readPortfolio(async()=>({data:null,error:{code:"42501"}}),"id",legacy),/could not be read/);
    await assert.rejects(readPortfolio(async()=>({data:{holdings:[],cash:0},error:null}),"id",legacy),/could not be read/);
    const state=await readPortfolio(async()=>({data:null,error:{code:"PGRST202"}}),"id",async()=>({holdings:[],cash:0}));
    await assert.rejects(commitPortfolio(async()=>assert.fail("Legacy result initiated a write"),"id",state.holdings,state.cash,state.version),/versioned/);
  });
  const run=(scenario)=>{const s=simulationInputs(scenario);return evaluatePortfolio(s.request,s.context);};
  await check("missing quote never sells or implies HOLD",()=>{
    const r=run("Missing quote"); const row=r.rows.find(x=>x.quantity>0);
    assert.equal(row.price,null);assert.equal(row.feasible,null);assert.equal(row.action,"WITHHELD");
  });
  await check("invalid and unknown positions do not produce complete valuation",()=>{
    const {request,context}=simulationInputs("Existing investor");
    const original=context.quote;
    context.quote=s=>s==="SIM-ALPHA"?{...original(s),raw_price:NaN}:original(s);
    const r=evaluatePortfolio({...request,holdings:[...request.holdings,{symbol:"UNKNOWN",quantity:1}]},context);
    assert.equal(r.total,null);assert.equal(r.rows.find(x=>x.symbol==="UNKNOWN").observedValue,null);
    assert.equal(r.valuation,"unavailable");
  });
  await check("partial valuation includes coverage and withholds weights",()=>{
    const {request,context}=simulationInputs("Missing quote");
    const r=evaluatePortfolio({...request,holdings:[...request.holdings,{symbol:"SIM-BETA",quantity:1}]},context);
    assert.equal(r.valuation,"partial");assert.equal(r.knownSubtotal,100);assert.equal(r.total,null);
    assert.ok(r.rows.every(row=>row.weight===null));
  });
  await check("recorded acquisition cost survives missing prices and P&L stays unavailable",()=>{
    const {request,context}=simulationInputs("Missing quote");
    const result=evaluatePortfolio({...request,holdings:[{symbol:"SIM-ALPHA",quantity:2,avgPrice:55}]},context);
    assert.equal(result.acquisitionCost,110);
    assert.equal(result.acquisitionSubtotal,110);
    assert.equal(result.costedHoldings,1);
    assert.equal(result.coverage.valued,0);
    assert.equal(result.unrealizedPnl,null);
    assert.equal(result.total,null);
    assert.equal(result.proposalEligible,false);
  });
  await check("whole shares, weighted costs, unknown costs, CSV row issues",()=>{
    assert.equal(validateHoldings([{symbol:"TEST",quantity:.5}]).rejected[0].reason,"INVALID_WHOLE_SHARE_QUANTITY");
    assert.equal(validateHoldings([{symbol:"TEST",quantity:2,avgPrice:30},{symbol:"TEST",quantity:1,avgPrice:60}]).holdings[0].avgPrice,40);
    assert.equal(validateHoldings([{symbol:"TEST",quantity:2,avgPrice:30},{symbol:"TEST",quantity:1}]).holdings[0].avgPrice,undefined);
    assert.equal(importHoldings(["Symbol,Quantity,Avg Price", "TEST,1,", "OTHER,1.5,", "ODD,"].join("\n")).rejected.length,2);
  });
  await check("negative cash is rejected",()=>{
    const {request,context}=simulationInputs("Existing investor");
    const result=evaluatePortfolio({...request,cash:-100},context);
    assert.equal(result.total,null);assert.ok(result.reasons.includes("INVALID_PORTFOLIO_INPUT"));
  });
  await check("RETAIN permits eligible fresh capital and existing adjustment",()=>{
    const fresh=run("Fresh capital"), old=run("Existing investor");
    assert.equal(fresh.provenance.strategyStance,"RETAIN");assert.ok(fresh.rows.some(r=>r.action==="BUY"));
    assert.ok(old.rows.some(r=>r.action==="REDUCE"));assert.ok(old.rows.some(r=>r.drift!==null));
  });
  await check("unavailable and preview targets are never executable",()=>{
    assert.equal(run("Unavailable model").proposalEligible,false);
    const {request,context}=simulationInputs("Fresh capital");
    context.strategic.status="preview";
    assert.ok(evaluatePortfolio(request,context).reasons.includes("PREVIEW_TARGETS_INELIGIBLE"));
  });
  await check("expired calendar and identity mismatch invalidate current valuation",()=>{
    const {context}=simulationInputs("Fresh capital");
    const quote=context.quote("SIM-ALPHA");
    assert.equal(currentEligibleQuote(quote,undefined,context),true);
    assert.equal(currentEligibleQuote({...quote,identity_evidence:{...quote.identity_evidence,effectiveThrough:"2025-01-20"}},undefined,context),false);
    assert.equal(currentEligibleQuote(quote,undefined,{...context,now:"2025-01-23T08:00:00+05:30"}),false);
    assert.equal(currentEligibleQuote(quote,{symbol:"SIM-ALPHA",quantity:1,isin:context.quote("SIM-BETA").isin},context),false);
  });
  await check("costs, reserve, unsettled sale proceeds and whole shares",()=>{
    const result=run("Existing investor");
    assert.ok(result.costs.buyCost>0 && result.costs.sellCost>0);
    assert.equal(result.costs.settledAfter,95000-result.costs.purchase-result.costs.buyCost-result.costs.sellCost);
    assert.ok(result.costs.unsettledNetSale>0);
    assert.ok(result.rows.every(r=>r.feasible===null || (Number.isInteger(r.feasible)&&r.feasible>=-r.quantity)));
  });
  await check("minimum size rechecked and sector caps enforced",()=>{
    assert.ok(run("Insufficient cash").rows.every(r=>!r.feasible));
    const {request,context}=simulationInputs("Fresh capital");
    const capped=evaluatePortfolio({...request,cash:10000,minimumTradeValue:490},context);
    assert.ok(capped.rows.every(r=>!r.feasible || Math.abs(r.feasible)*r.price/100>=490));
    const sector=run("Sector concentration");
    assert.equal(sector.rows[0].review,"REVIEW_CONCENTRATION");
    if (sector.postWeights) assert.ok(Object.values(sector.postWeights).reduce((a,b)=>a+b,0)<=sector.limits.sector+1e-10);
  });
  await check("priority follows weights and drift when symbols are renamed",()=>{
    const {request,context}=simulationInputs("Fresh capital");
    const before=evaluatePortfolio(request,context);
    const rename=s=>s==="SIM-ALPHA"?"SIM-ZZZ":s==="SIM-ZETA"?"SIM-AAA":s;
    const original=new Map(context.strategic.targets.map(t=>[rename(t.symbol),t.symbol]));
    const after=evaluatePortfolio(request,{...context,
      strategic:{...context.strategic,targets:context.strategic.targets.map(t=>({...t,symbol:rename(t.symbol)}))},
      quote:s=>({...context.quote(original.get(s)),symbol:s}),
      history:s=>context.history(original.get(s)),sector:s=>context.sector(original.get(s))});
    for(const r of before.rows) assert.equal(after.rows.find(x=>x.symbol===rename(r.symbol)).feasible,r.feasible);
  });
  await check("health handles data depth, missing sessions and corporate actions",()=>{
    const {context}=simulationInputs("Deterioration"); const history=context.history("SIM-ALPHA");
    const analytic=assessHoldingHealth(history,context.cutoff);
    assert.equal(analytic.status,"ELEVATED_RISK");
    assert.equal(analytic.indicators.find(i=>i.key==="volatility20").observationCount,21);
    assert.equal(assessHoldingHealth({...history,closes:history.closes.slice(-3)},context.cutoff).indicators[0].value,null);
    assert.equal(assessHoldingHealth({...history,closes:history.closes.filter((_,i)=>i!==19)},context.cutoff).indicators[0].value,null);
    assert.equal(assessHoldingHealth({...history,adjustment:"unsupported"},context.cutoff).indicators[1].value,null);
    assert.equal(assessHoldingHealth({closes:history.closes},context.cutoff).status,"INSUFFICIENT_EVIDENCE");
    assert.equal(analytic.indicators.find(i=>i.key==="relativeStrength20").value,null);
  });
  await check("holding review does not make an otherwise ineligible sale",()=>{
    const {request,context}=simulationInputs("Deterioration");context.strategic.verified=false;
    const result=evaluatePortfolio(request,context);const row=result.rows.find(x=>x.quantity);
    assert.ok(row.review.startsWith("REVIEW"));assert.equal(row.action,"WITHHELD");assert.equal(row.feasible,null);
  });
  await check("seeded randomized cash, order and holding invariants",()=>{
    let seed=12345;
    for(let i=0;i<80;i+=1){
      seed=(1664525*seed+1013904223)>>>0;
      const {request,context}=simulationInputs("Existing investor");
      const result=evaluatePortfolio({...request,cash:200+seed%100000,feeBps:seed%150},context);
      assert.ok((result.costs.settledAfter??0)>=0);
      for(const row of result.rows) assert.ok(row.feasible===null || (Number.isInteger(row.feasible)&&row.feasible>=-row.quantity));
      if(result.postWeights) assert.ok(Object.values(result.postWeights).every(w=>w<=result.limits.holding+1e-9));
    }
  });
  await check("atomic client contracts preserve version and exact proposal provenance",async()=>{
    let payload;
    const rpc=(name,args)=>{payload={name,args};return Promise.resolve({data:name==="replace_portfolio_v3"?2:"proposal-id",error:null});};
    const {request,context}=simulationInputs("Existing investor");
    assert.equal(await commitPortfolio(rpc,"portfolio",request.holdings,request.cash,1),2);
    assert.equal(payload.args.p_version,1);
    await assert.rejects(commitPortfolio(()=>Promise.resolve({data:null,error:"failed"}),"portfolio",request.holdings,request.cash,1));
    const result=evaluatePortfolio(request,{...context,simulation:false});
    assert.equal(await commitProposal(rpc,"portfolio",result,"x".repeat(64)),"proposal-id");
    assert.equal(payload.args.p_snapshot,context.snapshotId);assert.equal(payload.args.p_model_run,context.modelRunId);
    assert.equal(payload.args.p_cutoff,context.cutoff);assert.equal(payload.args.p_version,1);
    await assert.rejects(commitProposal(rpc,"portfolio",{...result,simulation:true},"key"));
  });
  await check("all demo scenarios stay labeled and isolated",()=>{
    assert.ok(scenarios.every(s=>{const r=run(s);return r.simulation&&r.rows.every(x=>x.symbol.startsWith("SIM-"));}));
    for(const scenario of scenarios){
      const r=run(scenario);
      console.log(JSON.stringify({simulation:true,scenario,valuation:r.valuation,
        eligible:r.proposalEligible,orders:r.rows.filter(row=>row.feasible).length,reviews:r.reviewCount,
        settled:r.costs.settledAfter,cost:r.costs.buyCost+r.costs.sellCost}));
    }
  });
  if (process.env.PHASE3_REAL_SNAPSHOT) await check("real isolated snapshot remains observational and withheld",async()=>{
    const data=await server.ssrLoadModule("/src/lib/data.ts");
    const product=await server.ssrLoadModule("/src/lib/product.ts");
    globalThis.fetch=async url=>{
      try { return new Response(await readFile(join(process.env.PHASE3_REAL_SNAPSHOT,String(url).replace(/^\/data\//,"")))); }
      catch { return new Response(null,{status:404}); }
    };
    await data.loadDashboardData();
    const symbol=data.getStocks()[0].symbol;
    const result=product.buildTradePlan([{symbol,quantity:1}],1000).intelligence;
    assert.equal(result.valuation,"dated_observation");assert.equal(result.proposalEligible,false);
    assert.equal(result.rows[0].health.status,"INSUFFICIENT_EVIDENCE");
    assert.equal(result.rows[0].action,"WITHHELD");
    console.log(JSON.stringify({simulation:false,symbol,valuation:result.valuation,health:result.rows[0].health.status,
      quoteDate:result.rows[0].quote.session_date,proposal:result.rows[0].action}));
  });
  console.log(`${count} portfolio regression groups passed`);
} finally { await server.close(); }
