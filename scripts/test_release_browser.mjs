import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {resolve, extname, sep} from "node:path";
import {pathToFileURL} from "node:url";

const [modulePath, buildFolder, snapshotFolder, executablePath] = process.argv.slice(2);
if (!modulePath || !buildFolder || !snapshotFolder || !executablePath) throw Error("Supply Playwright module, build, snapshot data and Chromium executable paths.");
const {chromium}=await import(pathToFileURL(resolve(modulePath)));
const build=resolve(buildFolder), data=resolve(snapshotFolder);
const host="http://localhost:4176";
const fixture="https://phase6-fixture.invalid";
const account="00000000-0000-4000-8000-000000000001";
const types={".html":"text/html",".js":"text/javascript",".css":"text/css",".json":"application/json",".svg":"image/svg+xml"};
const browser=await chromium.launch({executablePath,headless:true,args:["--disable-background-networking","--disable-component-update"]});
try {
  async function context(viewport, authenticated=false, failAccount=false, mode="verified") {
    const c=await browser.newContext({viewport});
    const errors=[], problems=[], backend=[], requested=[];
    if(authenticated) await c.addInitScript(({id,failAccount})=>{
      const user={id,aud:"authenticated",email:"phase6@example.invalid",user_metadata:{name:"Fixture"}};
      const session={access_token:"fixture-access-token",refresh_token:"fixture-refresh-token",
        expires_at:Math.floor(Date.now()/1000)+7200,expires_in:7200,token_type:"bearer",user};
      localStorage.setItem("sb-phase6-fixture-auth-token",JSON.stringify(session));
      if(!failAccount) localStorage.setItem("ifi-user-experience:"+id,JSON.stringify({hasInvestments:true,freshMoneyAmount:0,riskPreference:"moderate"}));
    },{id:account,failAccount});
    let inbox={revision:0,rows:[]};
    await c.route("**/*",async route=>{
      const url=new URL(route.request().url());
      const key=url.pathname;
      requested.push(key);
      if(url.origin===fixture){
        backend.push(key);
        let payload;
        if(key.endsWith("/user_roles")) payload={role:"user"};
        else if(key.endsWith("/portfolios")) payload=[{id:account}];
        else if(key.endsWith("/read_portfolio_v3")) {
          if(failAccount) return route.fulfill({status:503,json:{code:"FIXTURE_UNAVAILABLE",message:"Fixture failure"}});
          payload={version:1,cash:1000,holdings:[{symbol:"360ONE",quantity:1,avgPrice:900}]};
        } else if(key.endsWith("/notification_inbox_v4")) payload=inbox;
        else if(key.endsWith("/write_notification_inbox_v4")){
          const body=route.request().postDataJSON();
          inbox={revision:inbox.revision+1,rows:body.p_rows};
          payload=inbox.revision;
        } else if(key.endsWith("/user")) payload={id:account,aud:"authenticated",email:"phase6@example.invalid",user_metadata:{name:"Fixture"}};
        else if(key.startsWith("/rest/v1/")) payload=[];
        else {problems.push(key);return route.abort();}
        return route.fulfill({json:payload});
      }
      if(url.origin!==host){problems.push(url.origin);return route.abort();}
      if(key==="/favicon.ico") return route.fulfill({status:204,body:""});
      const corrected=mode!=="baseline"&&key.startsWith("/data/");
      if(mode==="corrupt"&&key.endsWith("/stocks.json")) return route.fulfill({json:[]});
      const folder=corrected?data:build;
      const file=resolve(folder,"."+ (corrected?key.slice(5):extname(key)?key:"/index.html"));
      if(!file.startsWith(folder+sep)) return route.abort();
      try {return await route.fulfill({body:await readFile(file),contentType:types[extname(file)]??"application/octet-stream"});}
      catch {
        if(!/snapshot-pointer|langgraph_run_report|eod_refresh_status|fundamental_coverage_audit/.test(key)) problems.push(key);
        return route.fulfill({status:404,body:""});
      }
    });
    const page=await c.newPage();
    page.on("pageerror",e=>errors.push(e.message));
    page.on("console",entry=>{if(entry.type()==="error") errors.push(entry.text());});
    const open=path=>page.goto(host+path,{waitUntil:"domcontentloaded"});
    return {c,page,errors,problems,backend,requested,open};
  }
  const demo=await context({width:390,height:844});
  await demo.open("/?simulation=1");
  await demo.page.getByRole("heading",{name:/fictional portfolio/}).waitFor();
  const scenario=demo.page.getByLabel("Scenario");
  for(const name of ["Existing investor","Fresh capital","Sector concentration","Missing quote","Unavailable model","Feasible plan"]) {
    await scenario.selectOption(name);
    await demo.page.getByRole("columnheader",{name:"Feasible change"}).waitFor();
  }
  assert.ok(await demo.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),"Simulation mobile overflow");
  await scenario.selectOption("Deterioration");
  await demo.page.getByRole("button",{name:"Compare",exact:true}).click();
  await demo.page.getByText("No suitable alternative identified.",{exact:false}).waitFor();
  await demo.page.getByRole("checkbox",{name:/fictional finalized/}).check();
  await demo.page.getByLabel("Comparison candidate").selectOption("SIM-BETA");
  await demo.page.getByRole("button",{name:"Compare",exact:true}).click();
  await demo.page.getByText(/Eligible modeled switch/).waitFor();
  const refresh=demo.page.getByRole("button",{name:"Refresh monitoring"});
  await refresh.click();
  const first=await demo.page.getByText(/matching alerts/).textContent();
  await refresh.click();
  assert.equal(await demo.page.getByText(/matching alerts/).textContent(),first);
  await demo.page.getByRole("button",{name:"Acknowledge",exact:true}).first().click();
  await demo.page.getByText(/Acknowledged/).first().waitFor();
  await scenario.selectOption("Existing investor");
  await refresh.click();
  await demo.page.getByText(/resolved/).first().waitFor();
  await scenario.selectOption("Deterioration");
  await refresh.click();
  assert.ok(await demo.page.getByText(/HOLDING DETERIORATION/).count()>=2);
  assert.deepEqual(demo.backend,[]);
  assert.ok(demo.requested.every(key=>!key.startsWith("/data/")));
  assert.deepEqual(demo.errors,[]);
  assert.deepEqual(demo.problems,[]);
  await demo.c.close();
  console.log("PASS mobile fictional scenario, comparison, switch, inbox deduplication, acknowledgement, resolution and recurrence");

  const fill=await context({width:1365,height:900},true);
  await fill.open("/");
  await fill.page.getByText(/Source cutoff/).waitFor();
  assert.ok(!fill.requested.some(key=>key.endsWith("/factor_baskets.json")));
  const meaningful = await fill.page.evaluate(()=>Math.round(performance.now()));
  await fill.page.getByRole("button",{name:"Market",exact:true}).click();
  await fill.page.getByText(/Sector/i).first().waitFor();
  await fill.page.getByRole("button",{name:"Research",exact:true}).click();
  await fill.page.getByRole("button",{name:"Regime Analysis",exact:true}).click();
  await fill.page.getByRole("button",{name:"Allocation Diagnostics",exact:true}).click();
  await fill.page.getByRole("button",{name:"Factor Analysis",exact:true}).click();
  await fill.page.getByRole("heading",{name:"Factor Dashboard"}).waitFor();
  await fill.page.getByText("Loading factor basket history…").waitFor({state:"hidden"});
  assert.equal(fill.requested.filter(key=>key.endsWith("/factor_baskets.json")).length,1);
  await fill.open("/stock?symbol=360ONE");
  await fill.page.getByText(/Observed daily OHLCV/).first().waitFor();
  await fill.page.getByText(/Compare alternatives for 360ONE/).waitFor();
  await fill.page.getByRole("button",{name:"Trust",exact:true}).click();
  await fill.page.getByText("0 common verified outer periods").waitFor();
  await fill.page.getByText("Original published research baseline").waitFor();
  await fill.page.getByRole("button",{name:"My Plan",exact:true}).click();
  await fill.page.getByText(/Verified stock execution unavailable/).waitFor();
  await fill.page.getByRole("button",{name:"Portfolio",exact:true}).click();
  await fill.page.getByText("360ONE",{exact:true}).first().waitFor();
  await fill.page.getByRole("button",{name:/Notifications, /}).click();
  await fill.page.getByText(/DATA UNAVAILABLE/).first().waitFor();
  assert.equal(await fill.page.getByText("SIM-ALPHA",{exact:true}).count(),0);
  assert.deepEqual(fill.errors,[]);
  assert.deepEqual(fill.problems,[]);
  await fill.c.close();
  console.log("PASS corrected real snapshot desktop navigation, data observations, deferred factors, Trust coverage and data notifications with intercepted test account");
  console.log(JSON.stringify({browserInterceptedFirstMeaningfulMs:meaningful,n:1}));

  const invalid=await context({width:820,height:900},true,false,"corrupt");
  await invalid.open("/trust");
  await invalid.page.getByText(/checksum mismatch: stocks/).waitFor();
  await invalid.c.close();
  const failed=await context({width:820,height:900},true,true);
  await failed.open("/");
  await failed.page.getByRole("button",{name:"Retry account load"}).waitFor();
  assert.deepEqual(failed.problems,[]);
  await failed.c.close();
  console.log("PASS tablet fixture snapshot corruption and failed account load do not fall through");

  const baseline=await context({width:1000,height:800},true,false,"baseline");
  await baseline.open("/trust");
  await baseline.page.getByText(/Published historical baseline/).waitFor();
  await baseline.page.getByText("Original published research baseline").waitFor();
  assert.equal(await baseline.page.getByText(/0 common verified outer periods/).count(),0);
  await baseline.c.close();
  console.log("PASS baseline-only startup is visibly labeled and cannot display corrected coverage");
} finally {
  await browser.close();
}
