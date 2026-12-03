import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtemp} from "node:fs/promises";
import {createServer} from "node:net";
import {once} from "node:events";
import {resolve,join} from "node:path";
import {pathToFileURL} from "node:url";
import {setTimeout} from "node:timers/promises";

export async function startPostgresFixture(clientPath,binPath,scratchPath) {
  const {default:{Client}}=await import(pathToFileURL(resolve(clientPath)));
  const dir=await mkdtemp(join(resolve(scratchPath),"postgres-fixture-"));
  const bin=name=>join(resolve(binPath),name+(process.platform==="win32"?".exe":""));
  const socket=createServer();
  socket.listen(0,"127.0.0.1");
  await once(socket,"listening");
  const port=socket.address().port;
  await new Promise(done=>socket.close(done));
  const exec=(name,args)=>execFileSync(bin(name),args,{stdio:name==="pg_ctl"?"ignore":"pipe",windowsHide:true,timeout:45000});
  exec("initdb",["-D",dir,"-U","fixture_root","-A","trust","--no-locale","-E","UTF8"]);
  const clients=[];
  try {
    exec("pg_ctl",["-D",dir,"-l",join(dir,"server.log"),"-o",`-h 127.0.0.1 -p ${port}`,"-w","start"]);
    for(let i=0;i<3;i++){
      const c=new Client({host:"127.0.0.1",port,user:"fixture_root",database:"postgres",connectionTimeoutMillis:5000});
      await c.connect();
      clients.push(c);
    }
  } catch (error) {
    await Promise.allSettled(clients.map(c=>c.end()));
    try {exec("pg_ctl",["-D",dir,"-w","-m","fast","stop"]);} catch { /* Startup failure logged privately. */ }
    throw error;
  }
  const [control,a,b]=clients;
  return {query:(...args)=>control.query(...args),exec:sql=>control.query(sql),sessions:[a,b],
    close:async()=>{await Promise.allSettled(clients.map(c=>c.end()));exec("pg_ctl",["-D",dir,"-w","-m","fast","stop"]);}};
}

export async function runConcurrentChecks(control,{a:owner,b:other,pa,pb,snapshot,holdings,event}) {
  const [a,b]=control.sessions;
  const role=async(c,user,as="authenticated")=>{
    await c.query("RESET ROLE");
    await c.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
    await c.query(as==="authenticated"?"SET ROLE authenticated":"SET ROLE service_role");
  };
  const value=r=>r.rows[0].value;
  const concurrent=async(winner,loser,first,second)=>{
    const {rows:[winnerPid]}=await winner.query("select pg_backend_pid() as pid");
    const {rows:[loserPid]}=await loser.query("select pg_backend_pid() as pid");
    assert.notEqual(winnerPid.pid,loserPid.pid);
    await winner.query("BEGIN");
    let pending;
    try {
      const initial=await first(winner);
      pending=second(loser).then(result=>({result}),error=>({error}));
      let locked=false;
      for(let count=0;count<80;count++){
        const found=await control.query("select $1::int = any(pg_blocking_pids($2)) AS value",[winnerPid.pid,loserPid.pid]);
        if(value(found)){locked=true;break;}
        await setTimeout(25);
      }
      assert.ok(locked,"Expected a lock between independent connections");
      await winner.query("COMMIT");
      return {initial,...await pending};
    } catch (error) {
      await winner.query("ROLLBACK");
      if(pending) await pending;
      throw error;
    }
  };
  const replace=c=>c.query("select public.replace_portfolio_v3($1,1,600,$2) as value",[pa,holdings]);
  await role(a,owner);await role(b,owner);
  const updated=await concurrent(a,b,replace,replace);
  assert.equal(Number(value(updated.initial)),2);
  assert.match(updated.error?.message,/version conflict/);
  await role(b,other);
  await assert.rejects(b.query("select public.read_portfolio_v3($1)",[pa]));
  await assert.rejects(b.query("select public.replace_portfolio_v3($1,2,1,$2)",[pa,holdings]));
  assert.equal((await b.query("select public.notification_inbox_v4($1) AS value",[owner])).rows[0].value,null);
  assert.ok(value(await b.query("select public.read_portfolio_v3($1) AS value",[pb])));
  console.log("PASS concurrent PostgreSQL portfolio updates reject stale versions and cross-user access");

  const run="00000000-0000-4000-8000-000000000041";
  const retry="00000000-0000-4000-8000-000000000042";
  await role(a,"","service");await role(b,"","service");
  const begin=(c,id)=>c.query("select public.monitor_begin_v9($1,$2,'current') as value",[id,snapshot]);
  const won=await concurrent(a,b,c=>begin(c,run),c=>begin(c,retry));
  assert.equal(Number(value(won.initial)),1);
  assert.equal(Number(value(won.result)),-1);
  await control.exec("RESET ROLE");
  await control.query("update public.monitor_runs_v9 set started_at=now()-interval '11 minutes' where id=$1",[run]);
  assert.equal(Number(value(await begin(b,retry))),1);
  assert.equal(value(await control.query("select status AS value from public.monitor_runs_v9 where id=$1",[run])),"interrupted");
  console.log("PASS concurrent PostgreSQL lease exclusivity and abandoned lease recovery");

  const state=async()=>value(await control.query("select rows AS value from public.notification_inbox_v4_state where user_id=$1",[owner]));
  const rev=async()=>Number(value(await control.query("select revision AS value from public.notification_inbox_v4_state where user_id=$1",[owner])));
  const worker=(c,version,revision,rows)=>c.query("select public.monitor_commit_v9($1,$2,$3,$4,$5,$6) AS value",
    [retry,owner,pa,version,revision,JSON.stringify(rows)]);
  const browser=(c,revision,rows,version=null)=>c.query("select public.write_notification_inbox_v4($1,$2,$3,$4,$5) AS value",
    [owner,revision,JSON.stringify(rows),version,version===null?null:pa]);
  await role(a,owner);
  const before=await state(), revision=await rev();
  const newEvent={...event,id:"multi-session fixture",portfolioVersion:2,generatedAt:new Date().toISOString()};
  const duplicated=[...before,newEvent];
  const browserFirst=await concurrent(a,b,c=>browser(c,revision,duplicated,2),c=>worker(c,2,revision,duplicated));
  assert.equal(Number(value(browserFirst.initial)),revision+1);
  assert.equal(value(browserFirst.result),false);
  const current=await state(), nextRev=await rev();
  const read=current.map(alert=>alert.id===newEvent.id?{...alert,acknowledgedAt:new Date().toISOString()}:alert);
  const ack=await concurrent(a,b,c=>browser(c,nextRev,read),c=>worker(c,2,nextRev,current));
  assert.equal(value(ack.result),false);
  assert.ok((await state()).find(row=>row.id===newEvent.id)?.acknowledgedAt);
  const currentRev=await rev();
  const latest=await state();
  const change=await concurrent(a,b,c=>c.query("select public.replace_portfolio_v3($1,2,700,$2)",[pa,holdings]),
    c=>worker(c,2,currentRev,latest));
  assert.equal(value(change.result),false);
  await assert.rejects(worker(b,3,currentRev,[...latest,{...newEvent,id:"wrong generation",portfolioVersion:3,snapshotId:"0".repeat(32)}]));
  assert.deepEqual(await state(),latest);
  assert.equal(value(await worker(b,3,currentRev,latest)),true);
  assert.equal(value(await worker(b,3,currentRev,latest)),false);
  assert.equal(Number(value(await control.query("select count(*) AS value from public.monitor_receipts_v9 where run_id=$1",[retry]))),1);
  assert.equal((await state()).filter(row=>row.id===newEvent.id).length,1);
  console.log("PASS concurrent browser/worker deduplication, acknowledgement race, version conflict, rollback and retry receipt");
}
