import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {resolve, extname, sep} from "node:path";
import {pathToFileURL} from "node:url";

const [modulePath, buildFolder, snapshotFolder, executablePath] = process.argv.slice(2);
if (!modulePath || !buildFolder || !snapshotFolder || !executablePath) throw Error("Supply Playwright module, build, snapshot data and Chromium executable paths.");
const {chromium}=await import(pathToFileURL(resolve(modulePath)));
const build=resolve(buildFolder), data=resolve(snapshotFolder);
const host="http://localhost:4176";
const audit=process.env.INVESTOR_PRODUCT_AUDIT_SCREENSHOTS;
const previewServer=audit?await (await import("vite")).preview({
  build:{outDir:build},preview:{host:"localhost",port:4176,strictPort:true},
}):null;
if(audit) await mkdir(audit,{recursive:true});
const evidence=process.env.INVESTOR_FIXTURE_SCREENSHOTS;
if(evidence) await mkdir(evidence,{recursive:true});
const screenshot=async(page,name)=>{if(evidence) await page.screenshot({path:resolve(evidence,name+".png"),fullPage:true});};
const fixture="https://phase6-fixture.invalid";
const account="00000000-0000-4000-8000-000000000001";
const types={".html":"text/html",".js":"text/javascript",".css":"text/css",".json":"application/json",".svg":"image/svg+xml"};
const browser=await chromium.launch({executablePath,headless:true,args:["--disable-background-networking","--disable-component-update"]});
try {
  async function context(viewport, authenticated=false, failAccount=false, mode="verified") {
    const c=await browser.newContext({viewport});
    const errors=[], problems=[], backend=[], requested=[];
    if(authenticated) await c.addInitScript(({id,failAccount,mode})=>{
      const user={id,aud:"authenticated",email:"phase6@example.invalid",user_metadata:{name:"Fixture"}};
      const session={access_token:"fixture-access-token",refresh_token:"fixture-refresh-token",
        expires_at:Math.floor(Date.now()/1000)+7200,expires_in:7200,token_type:"bearer",user};
      localStorage.setItem("sb-phase6-fixture-auth-token",JSON.stringify(session));
      if(!failAccount&&mode!=="onboarding") localStorage.setItem("ifi-user-experience:"+id,JSON.stringify({hasInvestments:true,freshMoneyAmount:0,riskPreference:"moderate"}));
    },{id:account,failAccount,mode});
    let inbox={revision:0,rows:[]};
    let monitorSettings={enabled:false};
    await c.route("**/*",async route=>{
      const url=new URL(route.request().url());
      const key=url.pathname;
      requested.push(key);
      if(url.origin===fixture){
        backend.push(key);
        let payload;
        if(key.endsWith("/user_roles")) payload={role:mode==="audit-admin"?"admin":"user"};
        else if(key.endsWith("/portfolios")) payload=[{id:account}];
        else if(key.endsWith("/read_portfolio_v3")) {
          if(failAccount) return route.fulfill({status:503,json:{code:"FIXTURE_UNAVAILABLE",message:"Fixture failure"}});
          payload=(mode==="audit-investor" || mode==="audit-admin")?{version:1,cash:1000,holdings:[
            {symbol:"RELIANCE",quantity:2,avgPrice:1300},{symbol:"TCS",quantity:1,avgPrice:2500},
            {symbol:"INFY",quantity:3,avgPrice:1100},
          ]}:mode==="onboarding"?{version:0,cash:0,holdings:[]}:
            {version:1,cash:1000,holdings:[{symbol:"360ONE",quantity:1,avgPrice:900},{symbol:"UNKNOWN-FIXTURE",quantity:2,avgPrice:1100}]};
        } else if(key.endsWith("/monitor_settings_v9")){
          const input=route.request().postDataJSON()??{};
          if(typeof input.p_enabled==="boolean") monitorSettings={enabled:input.p_enabled};
          payload=monitorSettings;
        } else if(key.endsWith("/notification_inbox_v4")) {
          if(mode==="inbox-failure") return route.fulfill({status:503,json:{code:"FIXTURE_UNAVAILABLE",message:"Private diagnostic fixture"}});
          payload=inbox;
        }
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
      if(mode.startsWith("audit-")) return route.continue();
      if(key==="/favicon.ico") return route.fulfill({status:204,body:""});
      const corrected=mode!=="baseline"&&key.startsWith("/data/");
      if(mode==="corrupt"&&key.endsWith("/stocks.json")) return route.fulfill({json:[]});
      const folder=corrected?data:mode==="baseline"&&key.startsWith("/data/")?resolve("public"):build;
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
  await fill.page.getByText("₹3,100",{exact:true}).waitFor();
  await fill.page.getByText("Known market subtotal",{exact:true}).waitFor();
  assert.equal(await fill.page.getByText(/Full Execute|No restrictions on new buys/).count(),0);
  await screenshot(fill.page,"INVESTOR_HOME_FIXTURE");
  assert.ok(!fill.requested.some(key=>key.endsWith("/factor_baskets.json")));
  const meaningful = await fill.page.evaluate(()=>Math.round(performance.now()));
  await fill.page.getByRole("button",{name:"Market",exact:true}).click();
  await fill.page.getByText(/Sector/i).first().waitFor();
  await fill.page.getByRole("button",{name:"Research",exact:true}).click();
  await fill.page.getByText("Model explanation",{exact:true}).waitFor();
  assert.equal(await fill.page.getByRole("button",{name:"Model Integrity",exact:true}).count(),0);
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
  await fill.page.getByText(/A personal proposal requires verified prices/).waitFor();
  await screenshot(fill.page,"INVESTOR_PLAN_FIXTURE");
  await fill.page.getByRole("button",{name:"Portfolio",exact:true}).click();
  await fill.page.getByText("360ONE",{exact:true}).first().waitFor();
  await fill.page.getByText("₹3,100",{exact:true}).waitFor();
  await fill.page.getByText(/1\/2 holdings valued/).waitFor();
  await screenshot(fill.page,"INVESTOR_PORTFOLIO_FIXTURE");
  await fill.page.getByRole("button",{name:/Notifications, /}).click();
  await fill.page.getByText(/DATA STALE/).first().waitFor();
  const opt=fill.page.getByRole("checkbox",{name:/Allow scheduled evaluations/});
  await opt.click();
  await opt.and(fill.page.locator("input:checked:not(:disabled)")).waitFor();
  await opt.click();
  await opt.and(fill.page.locator("input:not(:checked):not(:disabled)")).waitFor();
  assert.equal(await fill.page.getByText("SIM-ALPHA",{exact:true}).count(),0);
  assert.deepEqual(fill.errors,[]);
  assert.deepEqual(fill.problems,[]);
  await fill.c.close();
  console.log("PASS corrected real snapshot desktop navigation, data observations, deferred factors, Trust coverage and data notifications with intercepted test account");
  console.log(JSON.stringify({browserInterceptedFirstMeaningfulMs:meaningful,n:1}));

  const invalid=await context({width:820,height:900},true,false,"corrupt");
  await invalid.open("/trust");
  await invalid.page.getByText(/selected market snapshot could not be verified/).waitFor();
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
  const failedInbox=await context({width:1280,height:900},true,false,"inbox-failure");
  await failedInbox.open("/notifications");
  await failedInbox.page.getByRole("alert").filter({hasText:"Notifications could not be loaded or refreshed"}).waitFor();
  assert.equal(await failedInbox.page.getByText("No alerts match the selected filters.").count(),0);
  assert.equal(await failedInbox.page.getByText("Private diagnostic fixture").count(),0);
  await failedInbox.c.close();

  const onboarding=await context({width:1280,height:900},true,false,"onboarding");
  await onboarding.open("/");
  await onboarding.page.getByRole("button",{name:/I already hold stocks/}).click();
  await onboarding.page.getByRole("button",{name:/Continue to Home/}).click();
  await onboarding.page.getByRole("button",{name:"My Plan",exact:true}).click();
  await onboarding.page.getByRole("button",{name:/CSV import/}).click();
  await onboarding.page.locator('input[type="file"]').setInputFiles({name:"fictional-portfolio.csv",mimeType:"text/csv",
    buffer:Buffer.from("symbol,quantity,avg_price\n360ONE,1,900\n360ONE,2,1200\n")});
  await onboarding.page.getByText("1 holdings imported. Review and save separately.").waitFor();
  assert.ok(!onboarding.backend.some(path=>path.endsWith("/replace_portfolio_v3")));
  assert.deepEqual(onboarding.errors,[]);
  assert.deepEqual(onboarding.problems,[]);
  await onboarding.c.close();
  console.log("PASS inbox failure and intercepted onboarding with draft-only duplicate CSV import");

  if (audit) {
    const inventory={};
    const capture=async(page,name)=>{
      const main=page.getByRole("main");
      inventory[name]=await main.evaluate(element=>{
        const label=node=>node.getAttribute("aria-label")||node.getAttribute("placeholder")
          ||node.labels?.[0]?.firstChild?.textContent?.trim()
          ||(node.tagName!=="SELECT"&&node.textContent?.trim())||null;
        return {
          headings:[...element.querySelectorAll("h1,h2,h3,h4")].map(label),
          controls:[...element.querySelectorAll("button,input,select,summary")].map(node=>({
            type:node.getAttribute("type")||node.tagName.toLowerCase(),label:label(node),
            disabled:node.matches(":disabled"),options:node.options?.length,
          })),
          tableHeaders:[...element.querySelectorAll("table")].map(table=>[...table.querySelectorAll("th")].map(label)),
          canvases:element.querySelectorAll("canvas").length,
          figureElements:element.querySelectorAll("svg").length,
        };
      });
      await page.screenshot({path:resolve(audit,name+".png"),fullPage:true});
    };
    const {page,c,errors,problems,open}=await context({width:1440,height:950},true,false,"audit-investor");
    const nav=page.getByRole("navigation");
    await open("/");
    await page.getByText("₹8,400",{exact:true}).first().waitFor();
    await capture(page,"01-home");
    for (const [label,file] of [["Market","02-market"],["Portfolio","03-portfolio"],["My Plan","04-my-plan"],
      ["Stocks","05-stocks"],["Notifications","06-notifications"],["Trust","07-trust"],["Research","08-research"]]) {
      const control=label==="Notifications"?page.getByRole("button",{name:/^Notifications, /}):
        nav.getByRole("button",{name:label,exact:true});
      await control.click();
      if(label==="Portfolio"){
        await page.getByText("₹9,792",{exact:true}).first().waitFor();
        await page.getByText("+₹392",{exact:true}).first().waitFor();
        await page.getByText("Sector concentration",{exact:true}).waitFor();
        await page.getByText("35.27%",{exact:true}).waitFor();
      }
      if(label==="Stocks"){
        const search=page.getByRole("combobox",{name:/Search stocks/});
        await search.fill("NAM-INDIA");
        await search.press("Enter");
        await page.getByRole("heading",{name:"NAMINDIA",exact:true}).waitFor();
        await page.getByText("Price history is not available for NAMINDIA",{exact:false}).waitFor();
        await search.fill("INE467B01029");
        await search.press("Enter");
        await page.getByRole("heading",{name:"TCS",exact:true}).waitFor();
        await page.getByText("Observed closing prices",{exact:true}).waitFor();
        await page.getByText("Average of the last 20 recorded closes",{exact:true}).waitFor();
        await page.getByLabel("Comparison candidate").selectOption("RELIANCE");
        await page.getByRole("button",{name:"Compare",exact:true}).click();
        await page.getByText("Dated price comparison",{exact:true}).waitFor();
        await page.getByText("₹1,382.60",{exact:true}).waitFor();
      }
      if(label==="Notifications"){
        const category=page.getByLabel("Category",{exact:true});
        await category.selectOption("DATA_STALE");
        await page.getByText("DATA STALE",{exact:false}).first().waitFor();
        await page.getByRole("button",{name:"Acknowledge",exact:true}).first().click();
        await page.getByText(/Acknowledged/).first().waitFor();
        await category.selectOption("");
        await page.getByLabel("Severity",{exact:true}).selectOption("critical");
        await page.getByText("No alerts match the selected filters.",{exact:true}).waitFor();
        await page.getByLabel("Severity",{exact:true}).selectOption("");
      }
      if(label==="Trust"){
        await page.getByText("Evaluation details",{exact:true}).click();
        assert.equal(await page.locator("details[open]").count(),1);
      }
      await capture(page,file);
    }
    await open("/admin-status");
    await page.waitForURL(host+"/");
    assert.equal(await page.getByRole("button",{name:"Admin Status",exact:true}).count(),0);
    assert.deepEqual(errors,[]);
    assert.deepEqual(problems,[]);
    await c.close();
    const admin=await context({width:1440,height:950},true,false,"audit-admin");
    await admin.open("/admin-status");
    await admin.page.getByRole("heading",{name:"Admin Status",exact:true}).waitFor();
    await admin.page.getByText("Human approval status unavailable",{exact:true}).waitFor();
    await capture(admin.page,"09-admin");
    await admin.page.getByRole("navigation").getByRole("button",{name:"Research",exact:true}).click();
    for(const [label,heading,file] of [
      ["Research overview","Model explanation","overview"],
      ["Regime Analysis","Regime Dashboard","regime"],
      ["Factor Analysis","Factor Dashboard","factors"],
      ["Allocation Diagnostics","Allocation Dashboard","allocation"],
      ["News & Narrative","Financial News Intelligence","news"],
      ["Backtest Diagnostics","No backtest data available.","backtest"],
      ["Model Integrity","Model Integrity","integrity"],
      ["Model Report","LangGraph Model Report","model-report"],
      ["Universe Audit","Nifty 500 Expansion Audit","universe"],
      ["Signal History","Stock Signal Chart","signals"],
      ["Simulation","Historical Simulation Replay","simulation"],
    ]){
      await admin.page.getByRole("button",{name:label,exact:true}).first().click();
      await admin.page.getByText(heading,{exact:true}).first().waitFor();
      if(file==="factors") await admin.page.getByText("Loading factor basket history…").waitFor({state:"hidden"});
      if(file==="universe") await admin.page.getByText("189/494",{exact:true}).waitFor();
      if(file==="regime"){
        const download=admin.page.waitForEvent("download");
        await admin.page.getByRole("button",{name:"Export CSV",exact:true}).click();
        assert.match((await download).suggestedFilename(),/\.csv$/);
      }
      if(file==="signals"){
        await admin.page.getByPlaceholder("Search symbol...").fill("TCS");
        await admin.page.getByRole("combobox").first().selectOption("TCS");
        await admin.page.getByRole("button",{name:"1Y",exact:true}).click();
        await admin.page.getByText(/TCS — Price & Signals/).first().waitFor();
      }
      if(file==="simulation"){
        const slider=admin.page.getByRole("slider");
        await admin.page.getByRole("button",{name:"Reset",exact:true}).click();
        assert.equal(await slider.inputValue(),"0");
        await admin.page.getByRole("button",{name:"Next",exact:true}).click();
        assert.equal(await slider.inputValue(),"1");
        await admin.page.getByRole("button",{name:"Full Range",exact:true}).click();
        assert.equal(await slider.inputValue(),await slider.getAttribute("max"));
      }
      await capture(admin.page,"research-"+file);
    }
    await writeFile(resolve(audit,"route-inventory.json"),JSON.stringify(inventory,null,2));
    assert.deepEqual(admin.errors,[]);
    assert.deepEqual(admin.problems,[]);
    await admin.c.close();
    console.log("PASS real HTTP snapshot, three-stock indicative portfolio, discovery, comparison and 20 screenshots (intercepted authentication/account only)");
  }
} finally {
  await browser.close();
  await previewServer?.close();
}
