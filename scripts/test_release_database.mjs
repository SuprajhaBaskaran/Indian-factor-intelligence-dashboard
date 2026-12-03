import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";

if (!process.argv[2]) throw Error("Supply the isolated PGlite module path.");
const {PGlite}=await import(pathToFileURL(resolve(process.argv[2])));
const db=new PGlite();
const a="00000000-0000-4000-8000-000000000001";
const b="00000000-0000-4000-8000-000000000002";
const pa="00000000-0000-4000-8000-000000000011";
const pb="00000000-0000-4000-8000-000000000012";
const model="00000000-0000-4000-8000-000000000021";
const snapshot="a".repeat(32);
const cutoff="2025-01-21T18:00:00+05:30";
const generated="2025-01-22T08:00:00+05:30";
const holdings=JSON.stringify([{symbol:"SIM-ALPHA",quantity:2,avg_price:80}]);
const setUser=async id=>{await db.exec("RESET ROLE");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec("SET ROLE authenticated");};
const portfolio=id=>db.query("select public.read_portfolio_v3($1) AS value",[id]);
const replace=(id,version,cash,rows)=>db.query("select public.replace_portfolio_v3($1,$2,$3,$4) AS value",[id,version,cash,rows]);
const write=(id,revision,rows,version=null,port=null)=>db.query("select public.write_notification_inbox_v4($1,$2,$3,$4,$5) AS value",[id,revision,JSON.stringify(rows),version,port]);
const inbox=id=>db.query("select public.notification_inbox_v4($1) AS value",[id]);
const proposal=(key,symbol="SIM-ALPHA")=>db.query("select public.save_trade_plan_v3($1,1,$2,$3,$4,$5,'fixture-v1',$6,$7) AS value",
  [pa,key,snapshot,model,cutoff,generated,JSON.stringify([{symbol,current_quantity:symbol==="SIM-ALPHA"?2:0,target_quantity:3,
    executable_quantity:1,action:symbol==="SIM-ALPHA"?"ADD":"BUY",reason:"Fictional fixture",quote_date:"2025-01-21"}])]);
const value=result=>result.rows[0].value;

try {
  await db.exec(`
    create role authenticated; create role anon;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as 'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    grant usage on schema auth to authenticated, anon;
    create table public.portfolios(id uuid primary key,user_id uuid not null references auth.users(id));
    create table public.portfolio_holdings(portfolio_id uuid not null references public.portfolios(id),symbol text,quantity bigint,avg_price numeric);
    create table public.watchlists(id uuid primary key,user_id uuid not null references auth.users(id));
    create table public.watchlist_items(watchlist_id uuid not null references public.watchlists(id),symbol text);
    create table public.cash_balances(portfolio_id uuid not null references public.portfolios(id),amount numeric);
    create table public.model_runs(id uuid primary key,signal_date date);
    create table public.trade_plans(id uuid default gen_random_uuid() primary key,user_id uuid not null references auth.users(id),
      model_run_id uuid references public.model_runs(id),action text,status text,signal_date date);
    create table public.trade_plan_items(trade_plan_id uuid references public.trade_plans(id),symbol text check(symbol<>'SIM-REJECT'),
      current_quantity bigint,target_quantity bigint,executable_quantity bigint,action text,reason text);
    grant select, insert, update, delete on all tables in schema public to authenticated;
    alter table public.portfolios enable row level security;
    create policy owner_v3 on public.portfolios to authenticated using (user_id=auth.uid()) with check(user_id=auth.uid());
    alter table public.portfolio_holdings enable row level security;
    create policy owner_v3 on public.portfolio_holdings to authenticated using
      (exists (select from public.portfolios p where p.id=portfolio_id and p.user_id=auth.uid()));
    alter table public.cash_balances enable row level security;
    create policy owner_v3 on public.cash_balances to authenticated using
      (exists (select from public.portfolios p where p.id=portfolio_id and p.user_id=auth.uid()));
    alter table public.trade_plans enable row level security;
    create policy owner_v3 on public.trade_plans to authenticated using (user_id=auth.uid());
    alter table public.trade_plan_items enable row level security;
    create policy owner_v3 on public.trade_plan_items to authenticated using
      (exists (select from public.trade_plans p where p.id=trade_plan_id and p.user_id=auth.uid()));
    alter table public.watchlists enable row level security;
    create policy owner_v3 on public.watchlists to authenticated using (user_id=auth.uid());
    alter table public.watchlist_items enable row level security;
    create policy owner_v3 on public.watchlist_items to authenticated using
      (exists (select from public.watchlists w where w.id=watchlist_id and w.user_id=auth.uid()));
  `);
  for(const file of ["202611300001_portfolio_transactions.sql","202611300002_notification_inbox.sql"]){
    await db.exec(await readFile("supabase/migrations/"+file,"utf8"));
  }
  await db.query("insert into auth.users values($1),($2)",[a,b]);
  await db.query("insert into public.portfolios values($1,$2),($3,$4)",[pa,a,pb,b]);
  await db.query("insert into public.watchlists values($1,$2),($3,$4)",[pa,a,pb,b]);
  await db.query("insert into public.model_runs values($1,'2025-01-21',$2,'fixture-v1',$3)",[model,snapshot,cutoff]);
  await setUser(a);
  assert.equal(value(await replace(pa,0,500,holdings)),1);
  await assert.rejects(replace(pa,1,999,JSON.stringify([{symbol:"SIM-BETA",quantity:1},{symbol:"SIM-BETA",quantity:1}])));
  await assert.rejects(replace(pa,0,100,holdings));
  const saved=value(await portfolio(pa));
  assert.equal(saved.cash,500);
  assert.equal(saved.holdings[0].symbol,"SIM-ALPHA");
  assert.equal(saved.version,1);
  await db.query("select public.replace_watchlist_v3($1,ARRAY['SIM-ALPHA','SIM-ALPHA'])",[pa]);
  assert.equal(Number((await db.query("select count(*) from public.watchlist_items")).rows[0].count),1);
  await assert.rejects(db.query("select public.replace_watchlist_v3($1,ARRAY['SIM-ALPHA'])",[pb]));
  console.log("PASS PostgreSQL fictional schema portfolio/watchlist transactions, rollback and stale versions");

  const first=value(await proposal("b".repeat(64)));
  assert.ok(first);
  assert.equal(value(await proposal("b".repeat(64))),first);
  await assert.rejects(proposal("c".repeat(64),"SIM-REJECT"));
  assert.equal(Number((await db.query("select count(*) from public.trade_plans")).rows[0].count),1);
  assert.equal(Number((await db.query("select count(*) from public.trade_plan_items")).rows[0].count),1);
  assert.deepEqual(value(await portfolio(pa)),saved);
  console.log("PASS PostgreSQL fictional proposal idempotency, item failure rollback and no holdings mutation");

  const event={id:"fixture event",key:"key",snapshotId:snapshot,cutoff,category:"DATA_UNAVAILABLE",subject:"portfolio",
    detail:"Fixture",observedAt:cutoff,generatedAt:generated,rule:"fixture-v1",severity:"review",status:"active",evaluation:{},
    simulation:false,readAt:null,acknowledgedAt:null,deliveredAt:null,endedAt:null};
  assert.equal(value(await write(a,0,[event],1,pa)),1);
  await assert.rejects(write(a,0,[event],1,pa));
  assert.equal(value(await write(a,1,[{...event,readAt:generated,acknowledgedAt:generated}])),2);
  await assert.rejects(write(a,2,[]));
  await assert.rejects(write(a,2,[{...event,snapshotId:"changed"}]));
  await assert.rejects(db.query("select * from public.notification_inbox_v4_state"));
  await setUser(b);
  assert.equal(value(await inbox(a)),null);
  await assert.rejects(write(a,2,[event]));
  await assert.rejects(portfolio(pa));
  await assert.rejects(replace(pa,1,100,holdings));
  await db.exec("RESET ROLE; SET ROLE anon");
  await assert.rejects(inbox(a));
  await assert.rejects(portfolio(pa));
  console.log("PASS PostgreSQL fictional owner, notification acknowledgement, version, immutable history and anonymous denial");
} finally {await db.close();}
