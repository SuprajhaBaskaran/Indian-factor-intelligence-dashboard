import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const root=resolve(".vercel/output/static");
const config=JSON.parse(await readFile(".vercel/output/config.json","utf8"));
const deployment=JSON.parse(await readFile("vercel.json","utf8"));
assert.equal(config.version,3);
assert.deepEqual(config.routes,deployment.routes);
const type={".json":"application/json",".html":"text/html",".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml"};
const sha=body=>createHash("sha256").update(body).digest("hex");
async function file(path){
  const absolute=resolve(root,"."+path);
  if(!absolute.startsWith(root+sep)) return null;
  try{if((await stat(absolute)).isFile()) return {absolute,bytes:await readFile(absolute)};}catch(error){if(error.code!=="ENOENT")throw error;}
  return null;
}
const server=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,"http://localhost").pathname;
    const rules=config.routes;
    let match=null;
    for(const rule of rules){
      if(rule.handle==="filesystem"){match=await file(path);if(match)break;continue;}
      if(!new RegExp(rule.src).test(path)) continue;
      if(rule.status){res.writeHead(rule.status).end();return;}
      if(rule.dest){match=await file(rule.dest);break;}
    }
    if(!match){res.writeHead(404).end();return;}
    res.writeHead(200,{"Content-Type":type[extname(match.absolute)]??"application/octet-stream"}).end(match.bytes);
  }catch{res.writeHead(500).end();}
});
await new Promise((done,reject)=>server.once("error",reject).listen(0,"127.0.0.1",done));
try{
  const base="http://127.0.0.1:"+server.address().port;
  const json=async path=>{
    const res=await fetch(base+path);
    assert.equal(res.status,200,path);
    assert.match(res.headers.get("content-type"),/^application\/json/);
    return Buffer.from(await res.arrayBuffer());
  };
  const pointerBytes=await json("/data/snapshot-pointer.json");
  assert.equal(sha(pointerBytes),process.env.DASHBOARD_RELEASE_POINTER_SHA256);
  const pointer=JSON.parse(pointerBytes);
  const prefix="/data/snapshots/"+pointer.generation_id+"/";
  const manifestBytes=await json(prefix+"manifest.json");
  assert.equal(sha(manifestBytes),pointer.manifest_sha256);
  const manifest=JSON.parse(manifestBytes);
  assert.equal(manifest.generation_id,pointer.generation_id);
  const entries=Object.entries(manifest.artifacts);
  assert.equal(entries.length,42);
  for(const [name,meta] of entries){
    const body=await json(prefix+name+".json");
    assert.equal(body.length,meta.size,name);
    assert.equal(sha(body),meta.sha256,name);
    if(name==="stock_prices_daily"||name==="valuation_quotes") console.log(name,JSON.parse(body).length);
  }
  const archive=JSON.parse(await json("/research-baseline/monthly-returns.json"));
  assert.equal(archive.sha256,process.env.DASHBOARD_RELEASE_ARCHIVE_SHA256);
  assert.equal(archive.rows.length,616);
  for(const path of ["/","/portfolio","/stock?symbol=TCS","/research","/trust"]){
    const response=await fetch(base+path);
    assert.equal(response.status,200,path);
    assert.match(response.headers.get("content-type"),/^text\/html/);
    assert.match(await response.text(),/id="root"/);
  }
  for(const path of [prefix+"missing.json","/research-baseline/missing.json","/assets/missing.js"]) {
    assert.equal((await fetch(base+path)).status,404,path);
  }
  const [browserModule,browserExecutable]=process.argv.slice(2);
  if(browserModule && browserExecutable){
    const {chromium}=await import(pathToFileURL(resolve(browserModule)).href);
    const browser=await chromium.launch({executablePath:browserExecutable,headless:true,args:["--disable-background-networking"]});
    try{
      const page=await browser.newPage();
      const external=[];
      await page.route("**/*",route=>{
        if(new URL(route.request().url()).origin===base) return route.continue();
        external.push(new URL(route.request().url()).origin);
        return route.abort();
      });
      for(const path of ["/portfolio","/stock?symbol=TCS","/research","/trust","/admin-status"]){
        await page.goto(base+path);
        await page.getByText(/Supabase is not configured/).waitFor();
        assert.equal(await page.getByText(/Historical Research Mode|UNKNOWN-FIXTURE/).count(),0);
      }
      assert.deepEqual(external,[]);
      console.log("PASS production build fails closed in Edge without Supabase and makes no external account requests.");
    }finally{await browser.close();}
  }
  console.log("PASS local HTTP execution of release routes, 42 artifact hashes, archive and missing-file 404s.");
}finally{await new Promise(done=>server.close(done));}
