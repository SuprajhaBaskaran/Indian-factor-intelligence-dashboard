import { useState } from "react";
import { Card, Table } from "@/components/UI";
import { formatPercent, getDailyStockPrices, getLatestAllocation, getLatestDecision, getLatestRegime, getPortfolioTargets, getStocks } from "@/lib/data";
import { portfolioRules } from "@/lib/portfolioEngine";
import { explainInvestorModel, formatCurrency } from "@/lib/product";

const excludedDates = new Set(["2026-10-02", "2026-10-20", "2026-11-10", "2026-11-24"]);
const holdings = [
  {symbol:"RELIANCE", quantity:2, cost:1300},
  {symbol:"TCS", quantity:1, cost:2500},
  {symbol:"INFY", quantity:3, cost:1100},
];
const first = "2026-10-29", last = "2026-11-27", month = "2026-10";
const fee = 0.002, minimum = 1000;
const limits = portfolioRules.moderate;
const benchmark = 0.09979470326843032; // Published acquisition-audit endpoint aggregate.
const money = (n:number) => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(n);

function pilot() {
  const targets = getPortfolioTargets(month);
  const stocks = getStocks();
  const histories = holdings.map(holding => ({
    ...holding, history:getDailyStockPrices(holding.symbol)
      .filter(row => row.session_date >= first && row.session_date <= last && !excludedDates.has(row.session_date) && row.close > 0 && Number.isFinite(row.close))
      .sort((a,b)=>a.session_date.localeCompare(b.session_date)),
  }));
  const common = [...new Set(histories[0].history.map(r=>r.session_date))]
    .filter(day=>histories.every(stock=>stock.history.filter(row=>row.session_date===day).length===1));
  if(common.length<3 || common[0]!==first || common.at(-1)!==last) return [];
  return histories.map(stock=>{
    const prices=common.map(day=>stock.history.find(row=>row.session_date===day)!.close);
    const close=prices.at(-1)!;
    const priceChange=close/prices[0]-1;
    const changes=prices.slice(1).map((price,i)=>price/prices[i]-1);
    const mean=changes.reduce((sum,x)=>sum+x,0)/changes.length;
    const volatility=Math.sqrt(changes.reduce((sum,x)=>sum+(x-mean)**2,0)/(changes.length-1));
    let peak=prices[0], drawdown=0;
    for(const price of prices){peak=Math.max(peak,price);drawdown=Math.min(drawdown,price/peak-1);}
    return {
      symbol:stock.symbol,quantity:stock.quantity,close,priceChange,volatility,drawdown,
      average:prices.reduce((sum,x)=>sum+x,0)/prices.length,count:prices.length,low:Math.min(...prices),high:Math.max(...prices),
      value:close*stock.quantity,acquisition:stock.cost*stock.quantity,
      sector:stocks.find(x=>x.symbol===stock.symbol)?.sector??"Unknown",
      target:targets.find(x=>x.symbol===stock.symbol),
    };
  });
}

type Pilot = ReturnType<typeof pilot>;

function illustrativePlan(stocks:Pilot, cash:number) {
  const nav=stocks.reduce((sum,stock)=>sum+stock.value,cash);
  const friction=(gross:number)=>Math.ceil(gross*fee*100)/100;
  const reserve=nav*limits.reserve;
  let settled=cash;
  const minimumTolerance=0.01;
  const trades=stocks.map(stock=>{
    const target=Math.min(stock.target?.target_weight??0,limits.holding);
    const desired=Math.floor(nav*target/stock.close);
    const gross=(stock.quantity-desired)*stock.close;
    const sell=gross>=minimum && settled-friction(gross)>=reserve ? stock.quantity-desired : 0;
    if(sell) settled-=friction(gross);
    return {stock,desired,quantity:stock.quantity-sell,sell,buy:0,cost:sell?friction(gross):0};
  });
  for(const row of trades){
    const maximum=Math.min(Math.max(0,row.desired-row.quantity),Math.max(0,Math.floor((settled-reserve)/row.stock.close)));
    const gross=maximum*row.stock.close;
    if(gross>=minimum && settled-gross-friction(gross)>=reserve) {
      row.cost+=friction(gross);row.buy=maximum;row.quantity+=maximum;settled-=gross+friction(gross);
    }
  }
  const totalCost=trades.reduce((sum,row)=>sum+row.cost,0);
  const proceeds=trades.reduce((sum,row)=>sum+row.sell*row.stock.close,0);
  const remaining=settled+proceeds;
  const postNav=nav-totalCost;
  const sectors=new Map<string,number>();
  for(const row of trades) sectors.set(row.stock.sector,(sectors.get(row.stock.sector)??0)+row.quantity*row.stock.close/postNav);
  const feasible=settled+minimumTolerance>=reserve && trades.every(row=>row.quantity*row.stock.close/postNav<=limits.holding)
    && [...sectors.values()].every(weight=>weight<=limits.sector);
  return {trades,totalCost,remaining,settled,proceeds,postNav,sectors,feasible};
}

function Analytics({stocks,compare=false}:{stocks:Pilot;compare?:boolean}) {
  const [peer,setPeer]=useState("INFY");
  const sample=compare?stocks.filter(x=>x.symbol==="TCS" || x.symbol===peer):stocks;
  return <Card title={compare?"Compare TCS with a pilot stock":"Three-stock exploratory analysis"}
    subtitle={first+" to "+last+" · "+stocks[0].count+" common retained observations · raw, unadjusted closes"}>
    {compare&&<label className="mb-3 block text-sm">Comparison stock <select className="ml-2 rounded border p-2" value={peer} onChange={e=>setPeer(e.target.value)}><option>INFY</option><option>RELIANCE</option></select></label>}
    <Table columns={[
      {key:"symbol",label:"Stock"}, {key:"close",label:"Dated close · range"}, {key:"average",label:"Mean close"},
      {key:"change",label:"Raw move · vs Nifty 200"}, {key:"volatility",label:"Volatility per observed interval"}, {key:"drawdown",label:"Max raw drawdown"},
      {key:"factor",label:"October model factor"},
    ]} data={sample.map(x=>({symbol:x.symbol,close:money(x.close)+" · "+formatCurrency(x.low)+"–"+formatCurrency(x.high),
      average:money(x.average),change:formatPercent(x.priceChange,2)+" · "+((x.priceChange-benchmark)*100).toFixed(2)+" pp",
      volatility:formatPercent(x.volatility,2),drawdown:formatPercent(x.drawdown,2),factor:x.target?.factor_sources.join(", ")||"No October selection"}))}/>
    <p className="mt-3 text-sm text-slate-600">Nifty 200 price-index movement of +9.98% uses the same endpoints from the official acquisition cross-check. Excluded holiday records and the missing Muhurat row leave gaps, so volatility is per observed interval. INFY went ex-dividend by ₹26 on 3 November. Raw moves and drawdowns include that effect.</p>
    {compare&&<p className="mt-2 text-sm text-slate-700">{peer==="INFY"?"INFY and TCS share Information Technology exposure.":"RELIANCE and TCS are in different sectors."} Selling one TCS share and buying one {peer} share at these dates would cost {money((stocks.find(x=>x.symbol==="TCS")!.close+stocks.find(x=>x.symbol===peer)!.close)*fee)} at 0.20% per side, before tax. This is a comparison of historical observations.</p>}
  </Card>;
}

export function HistoricalPlan({stocks}:{stocks:Pilot}) {
  const [cash,setCash]=useState(120000);
  const plan=illustrativePlan(stocks,cash);
  return <Card title="Historical model-based plan" subtitle="Illustrative allocation scenario · October 2026 research targets · 27 November 2026 observed prices">
    <label className="block text-sm font-medium">Fictional settled cash for this scenario
      <input aria-label="Fictional settled cash" className="ml-2 rounded border p-2" type="number" min={0} max={10000000} value={cash}
        onChange={event=>setCash(Math.max(0,Math.min(10000000,Number(event.target.value)||0)))}/>
    </label>
    <p className="my-3 text-sm text-slate-600">Only three pilot securities are included. No October target means zero weight in this scenario. The scenario uses moderate limits, a 10% cash reserve, a ₹1,000 order minimum and estimated fees of 0.20% per side. Sales remain unsettled during buy sizing.</p>
    {plan.feasible ? <>
      <Table columns={[{key:"symbol",label:"Stock"},{key:"target",label:"October target"},{key:"action",label:"Hypothetical action"},{key:"amount",label:"Resulting shares"},{key:"weight",label:"Resulting weight"},{key:"fee",label:"Estimated cost"},{key:"reason",label:"Reason"}]}
        data={plan.trades.map(({stock,quantity,buy,sell,cost})=>({symbol:stock.symbol,target:formatPercent(stock.target?.target_weight??0,2),
        action:buy?"Add "+buy:sell?(quantity?"Reduce ":"Sell ")+sell:"Hold",amount:quantity,weight:formatPercent(quantity*stock.close/plan.postNav,2),fee:money(cost),reason:stock.target?"October Low Volatility sleeve assigns a positive target. Size uses whole shares and settled cash.":"No October model weight in the pilot. The scenario reduces the position to zero."}))}/>
      <p className="mt-3 text-sm font-medium">Estimated total cost {money(plan.totalCost)} · Settled cash left {money(plan.settled)} · Cash after sale settlement {money(plan.remaining)}</p>
      <p className="mt-1 text-sm">{[...plan.sectors].map(([sector,weight])=>sector+" "+formatPercent(weight,2)).join(" · ")}</p>
    </> : <p role="status" className="mt-2 text-sm">These inputs cannot meet the moderate limits after minimum orders and fees. Try the preloaded scenario cash amount.</p>}
    <p className="mt-2 text-sm text-slate-600">The October weights were research outputs. This scenario cannot place orders, change holdings or establish historical strategy performance.</p>
  </Card>;
}

export function HistoricalPanel({view}:{view:"research"|"stocks"|"portfolio"|"planning"}) {
  const stocks=pilot();
  if(!stocks.length) return null;
  return view==="planning"?<HistoricalPlan stocks={stocks}/>:<Analytics stocks={stocks} compare={view==="stocks"}/>;
}

function historicalConditions() {
  const stocks=pilot();
  const nav=stocks.reduce((sum,row)=>sum+row.value,1000);
  const tech=stocks.filter(row=>row.sector==="Information Technology").reduce((sum,row)=>sum+row.value/nav,0);
  return [
    ...stocks.filter(row=>row.value/nav>limits.holding).map(row=>({id:row.symbol+"-weight",category:"Concentration",title:row.symbol+" holding concentration",detail:formatPercent(row.value/nav,2)+" of portfolio · moderate limit "+formatPercent(limits.holding,2)})),
    ...tech>limits.sector?[{id:"tech-weight",category:"Concentration",title:"Information Technology concentration",detail:formatPercent(tech,2)+" of portfolio · moderate limit "+formatPercent(limits.sector,2)}]:[],
    ...stocks.filter(row=>row.target && Math.abs(row.value/nav-row.target.target_weight)>0.02).map(row=>({
      id:row.symbol+"-allocation",category:"Allocation",title:row.symbol+" differs from the illustrative target",
      detail:formatPercent(row.value/nav,2)+" observed weight versus "+formatPercent(row.target!.target_weight,2)+" October research weight · threshold 2 percentage points",
    })),
    ...stocks.filter(row=>row.drawdown<=-0.05).map(row=>({id:row.symbol+"-drawdown",category:"Historical risk",title:row.symbol+" raw price drawdown",detail:formatPercent(row.drawdown,2)+" over the observed window · threshold 5%"})),
    ...stocks.filter(row=>row.volatility>=0.025).map(row=>({id:row.symbol+"-volatility",category:"Historical risk",title:row.symbol+" raw price volatility",detail:formatPercent(row.volatility,2)+" per observed interval · threshold 2.5%"})),
  ];
}
  
export function HistoricalNotices({acknowledged,onAcknowledge}:{acknowledged:string[];onAcknowledge:(id:string)=>void}) {
  const [category,setCategory]=useState("All");
  const items=historicalConditions();
  const [evaluated,setEvaluated]=useState(false);
  return <div className="space-y-4">
    <Card title="Historical research notifications" subtitle="Descriptive conditions in the fictional portfolio. Raw-price conditions include corporate actions and missing sessions.">
      <label className="mr-3 text-sm">Category <select className="rounded border p-2" value={category} onChange={e=>setCategory(e.target.value)}><option>All</option><option>Concentration</option><option>Historical risk</option><option>Allocation</option></select></label>
      <button className="rounded border px-3 py-2" onClick={()=>setEvaluated(true)}>Refresh historical conditions</button>
      <p className="mt-3 text-sm">{items.filter(item=>!acknowledged.includes(item.id)).length} unread · {items.length} historical notices{evaluated?" · checked without duplicates":""}</p>
    </Card>
    {items.filter(item=>category==="All"||item.category===category).map(item=><Card key={item.id} title={item.title} subtitle={item.detail}>
      {acknowledged.includes(item.id)?<span className="text-sm">Acknowledged</span>:
        <button className="rounded border px-2 py-1 text-sm" onClick={()=>onAcknowledge(item.id)}>Acknowledge</button>}
    </Card>)}
  </div>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function historicalNoticeCount(acknowledged:string[]) {
  return historicalConditions().filter(item=>!acknowledged.includes(item.id)).length;
}

export function HistoricalAccount({home,onStock,onPlan}:{home:boolean;onStock:(symbol:string)=>void;onPlan:()=>void}) {
  const stocks=pilot();
  if(!stocks.length) return <p role="status">The historical portfolio needs the approved three-stock snapshot.</p>;
  const invested=stocks.reduce((sum,row)=>sum+row.acquisition,0);
  const securities=stocks.reduce((sum,row)=>sum+row.value,0);
  const nav=securities+1000;
  const pnl=securities-invested;
  const sectors=new Map<string,number>();
  for(const row of stocks) sectors.set(row.sector,(sectors.get(row.sector)??0)+row.value/nav);
  const sectorRows=[...sectors].sort((a,b)=>b[1]-a[1]);
  const allocation=getLatestAllocation(), regime=getLatestRegime();
  return <div className="space-y-5">
    <h2 className="text-xl font-bold">{home?"Home":"Portfolio"}</h2>
    {home&&<Card title="Market regime and factor allocation" subtitle={(allocation?.month??regime?.month??"Retained model")+" research snapshot"}>
      <p className="text-sm">{explainInvestorModel(regime?.regime_label,allocation,getLatestDecision()?.decision,"dated observation")}</p>
    </Card>}
    <Card title={home?"Fictional portfolio at a glance":"Historical portfolio valuation"} subtitle="27 November 2026 · 3/3 holdings valued">
      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[[ "Acquisition cost",money(invested)],["Holdings market value",money(securities)],["Recorded cash",money(1000)],
          ["Total including cash",money(nav)],["Unrealized P&L",money(pnl)],["Unrealized return",formatPercent(pnl/invested,2)]].map(([label,value])=>
          <div key={label} className="rounded border bg-slate-50 p-3"><dt className="text-sm text-slate-600">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
      </dl>
      {home&&<button type="button" className="mt-3 rounded border px-3 py-2 text-sm" onClick={onPlan}>Open historical plan</button>}
    </Card>
    {!home&&<Card title="Holdings">
      <Table columns={[{key:"stock",label:"Stock"},{key:"quantity",label:"Shares"},{key:"cost",label:"Acquisition cost"},
        {key:"close",label:"Observed close"},{key:"value",label:"Market value"},{key:"pnl",label:"Unrealized P&L"},{key:"weight",label:"Weight"}]}
        data={stocks.map(x=>({stock:<button className="text-blue-800 underline" onClick={()=>onStock(x.symbol)}>{x.symbol}</button>,
        quantity:x.quantity,cost:money(x.acquisition),close:money(x.close),value:money(x.value),pnl:money(x.value-x.acquisition),weight:formatPercent(x.value/nav,2)}))}/>
    </Card>}
    <Card title="Sector concentration" subtitle="Weights include recorded cash">
      <div className="space-y-1 text-sm">{sectorRows.map(([sector,weight])=><p key={sector}>{sector} <strong>{formatPercent(weight,2)}</strong>
        {weight>limits.sector?" · above the moderate 25% research threshold":""}</p>)}</div>
    </Card>
    {!home&&<Analytics stocks={stocks}/>}
  </div>;
}
