import { useEffect, useState, type ReactNode } from "react";
import { LineChart } from "@/components/Charts";
import { formatPercent } from "@/lib/data";
import { Change, Panel, Segmented } from "@/components/Pro";

const strategies = [
  ["Dynamic Regime Factor Allocation","Dynamic allocation"],
  ["Static 25/25/25/25","Static four factors"],
  ["Nifty 200 Buy & Hold","Nifty 200 price index"],
  ["Universe Equal-Weight","Universe equal weight"],
] as const;
const annualRiskFree=0.065;
const monthlyRiskFree=(1+annualRiskFree)**(1/12)-1;
type Row={month:string;strategy_name:string;monthly_return:number;turnover:number;regime_label?:string};
type Archive={ source:string; rows:Row[] };

function evaluate(rows:Row[]) {
  const byStrategy=strategies.map(([name])=>{
    const entries=rows.filter(row=>row.strategy_name===name);
    const index=new Map(entries.map(row=>[row.month,row]));
    if(index.size!==entries.length) throw Error("Duplicate archive period");
    return index;
  });
  const months=[...byStrategy[0].keys()].filter(month=>month>="2014-03" && month<="2026-10" &&
    byStrategy.every(index=>{
      const r=index.get(month)?.monthly_return;
      return typeof r==="number" && Number.isFinite(r) && r>-1;
    })).sort();
  const ordinal=(month:string)=>Number(month.slice(0,4))*12+Number(month.slice(-2));
  if(months.length!==152 || months.some((m,i)=>i>0&&ordinal(m)!==ordinal(months[i-1])+1)) throw Error("Archive period mismatch");
  const tracks=strategies.map(([name,label],i)=>{
    const entries=months.map(month=>byStrategy[i].get(month)!);
    const series=entries.map(row=>row.monthly_return);
    const mean=series.reduce((sum,x)=>sum+x,0)/series.length;
    const sd=Math.sqrt(series.reduce((sum,x)=>sum+(x-mean)**2,0)/(series.length-1));
    const downside=Math.sqrt(series.reduce((sum,x)=>sum+Math.min(0,x-monthlyRiskFree)**2,0)/series.length);
    const curve=[100];
    let peak=100,drawdown=0;
    for(const x of series){
      const value=curve.at(-1)!*(1+x);
      curve.push(value);
      peak=Math.max(peak,value);
      drawdown=Math.min(drawdown,value/peak-1);
    }
    const growth=curve.at(-1)!/100;
    return {name,label,curve,total:growth-1,cagr:growth**(12/series.length)-1,vol:sd*Math.sqrt(12),
      sharpe:sd?(mean-monthlyRiskFree)/sd*Math.sqrt(12):null,sortino:downside?(mean-monthlyRiskFree)/downside*Math.sqrt(12):null,
      drawdown,turnover:i===0?entries.reduce((sum,x)=>sum+x.turnover,0)/entries.length:i===1||i===2?0:null};
  });
  const regimes=new Map<string,{dynamic:number[];fixed:number[]}>();
  let withoutSleeveFee=1;
  let validTurnover=true;
  for(const month of months){
    const entry=byStrategy[0].get(month)!;
    if(!Number.isFinite(entry.turnover)||entry.turnover<0) validTurnover=false;
    withoutSleeveFee*=1+entry.monthly_return+entry.turnover*.001;
    if(!entry.regime_label || entry.regime_label==="Unscored") continue;
    const group=regimes.get(entry.regime_label)??{dynamic:[],fixed:[]};
    group.dynamic.push(entry.monthly_return);
    group.fixed.push(byStrategy[1].get(month)!.monthly_return);
    regimes.set(entry.regime_label,group);
  }
  const mean=(values:number[])=>values.reduce((sum,value)=>sum+value,0)/values.length;
  const years=[...new Set(months.map(m=>m.slice(0,4)))].map(year=>{
    const inYear=months.filter(m=>m.startsWith(year));
    return {year,months:inYear.length,returns:byStrategy.map(index=>inYear.reduce((g,m)=>g*(1+index.get(m)!.monthly_return),1)-1)};
  });
  return {months,tracks,years,costImpact:validTurnover?withoutSleeveFee-1-tracks[0].total:null,
    regimes:[...regimes].map(([label,group])=>({label,count:group.dynamic.length,dynamic:mean(group.dynamic),fixed:mean(group.fixed)}))};
}

const COLORS=["#2563eb","#8b5cf6","#0f172a","#94a3b8"];
const monthLabel=(m:string)=>new Date(m+"-01T00:00:00").toLocaleDateString("en-IN",{month:"short",year:"numeric"});

function Kpi({label,value,detail,tone}:{label:string;value:string;detail?:ReactNode;tone?:"gain"|"loss"}) {
  return <div className="surface-card p-4">
    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
    <p className={`mt-1.5 text-2xl font-semibold tabular-nums ${tone==="gain"?"text-gain":tone==="loss"?"text-loss":"text-slate-900"}`}>{value}</p>
    {detail&&<p className="mt-1 text-xs text-slate-500">{detail}</p>}
  </div>;
}

export function PublishedExperiment() {
  const [archive,setArchive]=useState<Archive|null>(null);
  const [failed,setFailed]=useState(false);
  const [scale,setScale]=useState<"Growth"|"Drawdown">("Growth");
  useEffect(()=>{
    const abort=new AbortController();
    fetch("/research-baseline/monthly-returns.json",{signal:abort.signal})
      .then(response=>{if(!response.ok) throw Error("Archive fetch failed"); return response.json() as Promise<Archive>;})
      .then(data=>{evaluate(data.rows);if(!abort.signal.aborted) setArchive(data);})
      .catch(()=>{if(!abort.signal.aborted) setFailed(true);});
    return ()=>abort.abort();
  },[]);
  if(!archive) return failed
    ? <p role="status" className="surface-card p-5 text-sm text-slate-600">The archived return series could not be read.</p>
    : <div role="status" aria-label="Loading archived monthly returns" className="grid gap-4 sm:grid-cols-4">{[0,1,2,3].map(i=><div key={i} className="h-24 animate-pulse rounded-lg bg-slate-100"/>)}</div>;
  const {months,tracks,regimes,years}=evaluate(archive.rows);
  const [dynamic,staticTrack,market]=tracks;
  const p=(value:number)=>formatPercent(value,2);
  const ratio=(value:number|null)=>value?.toFixed(2)??"—";
  const edge=dynamic.cagr-market.cagr;
  const best=(pick:(t:typeof tracks[number])=>number|null,low=false)=>{
    const vals=tracks.map(pick).filter((v):v is number=>v!==null);
    return low?Math.min(...vals):Math.max(...vals);
  };
  const drawdowns=tracks.map(t=>{let peak=t.curve[0];return t.curve.map(v=>{peak=Math.max(peak,v);return (v/peak-1)*100;});});
  const maxRegime=Math.max(...regimes.flatMap(r=>[Math.abs(r.dynamic),Math.abs(r.fixed)]),0.0001);
  const cols:{key:string;label:string;get:(t:typeof tracks[number])=>number|null;fmt:(v:number|null)=>string;low?:boolean}[]=[
    {key:"total",label:"Total return",get:t=>t.total,fmt:v=>v===null?"—":p(v)},
    {key:"cagr",label:"CAGR",get:t=>t.cagr,fmt:v=>v===null?"—":p(v)},
    {key:"vol",label:"Volatility",get:t=>t.vol,fmt:v=>v===null?"—":p(v),low:true},
    {key:"sharpe",label:"Sharpe",get:t=>t.sharpe,fmt:ratio},
    {key:"sortino",label:"Sortino",get:t=>t.sortino,fmt:ratio},
    {key:"dd",label:"Max drawdown",get:t=>t.drawdown,fmt:v=>v===null?"—":p(v)},
  ];

  return <div className="space-y-5">
    <section aria-label="Original published research baseline" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi label="Strategy CAGR" value={p(dynamic.cagr)} tone={dynamic.cagr>=0?"gain":"loss"}
        detail={<><Change value={edge} /> a year vs Nifty 200 ({p(market.cagr)})</>} />
      <Kpi label="₹100 grew to" value={"₹"+dynamic.curve.at(-1)!.toFixed(0)} detail={`Nifty 200: ₹${market.curve.at(-1)!.toFixed(0)} · ${(months.length/12).toFixed(1)} years`} />
      <Kpi label="Sharpe ratio" value={ratio(dynamic.sharpe)} detail={`Static four-factor: ${ratio(staticTrack.sharpe)} · Nifty 200: ${ratio(market.sharpe)}`} />
      <Kpi label="Worst fall (max drawdown)" value={p(dynamic.drawdown)} tone="loss" detail={`Nifty 200: ${p(market.drawdown)}`} />
    </section>

    <Panel title={scale==="Growth"?"Growth of ₹100":"Drawdown from peak"}
      subtitle={`Monthly backtest · ${monthLabel(months[0])} to ${monthLabel(months.at(-1)!)} · ${months.length} months, same months for every strategy`}
      right={<Segmented label="Chart view" value={scale} options={["Growth","Drawdown"] as const} onChange={setScale} />}>
      {scale==="Growth"
        ? <LineChart data={tracks.map(x=>({label:x.label,values:x.curve}))} colors={COLORS} xLabels={["Start",...months]} yFormat={v=>"₹"+v.toFixed(0)}/>
        : <LineChart data={tracks.map((x,i)=>({label:x.label,values:drawdowns[i]}))} colors={COLORS} xLabels={["Start",...months]} yFormat={v=>v.toFixed(0)+"%"}/>}
    </Panel>

    <Panel title="Strategy scorecard" subtitle="Best value in each column is highlighted" flush>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead><tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] uppercase tracking-wide text-slate-500">
            <th className="px-5 py-2.5 text-left font-semibold">Strategy</th>
            {cols.map(c=><th key={c.key} className="px-4 py-2.5 text-right font-semibold">{c.label}</th>)}
            <th className="px-5 py-2.5 text-right font-semibold">vs Nifty 200</th>
          </tr></thead>
          <tbody>{tracks.map((t,i)=><tr key={t.name} className={`border-b border-slate-100 last:border-0 ${i===0?"bg-brand-50/40":""}`}>
            <td className="px-5 py-3"><span className="flex items-center gap-2 font-semibold text-slate-900"><span className="h-2.5 w-2.5 rounded-full" style={{background:COLORS[i]}}/>{t.label}{i===0&&<span className="pill pill-brand">Model</span>}</span></td>
            {cols.map(c=>{const v=c.get(t);const top=v!==null&&v===best(c.get,c.low);
              return <td key={c.key} className={`px-4 py-3 text-right tabular-nums ${top?"font-semibold text-gain":"text-slate-700"}`}>{c.fmt(v)}</td>;})}
            <td className="px-5 py-3 text-right">{i===2?<span className="text-xs text-slate-400">Benchmark</span>:<Change value={t.cagr-market.cagr} chip />}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </Panel>

    <div className="grid gap-5 xl:grid-cols-2">
      <Panel title="Calendar-year returns" subtitle="Model strategy vs Nifty 200, by year" flush>
        <div className="max-h-[420px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white"><tr className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-500">
              <th className="px-5 py-2.5 text-left font-semibold">Year</th><th className="px-4 py-2.5 text-right font-semibold">Model</th>
              <th className="px-4 py-2.5 text-right font-semibold">Nifty 200</th><th className="px-5 py-2.5 text-right font-semibold">Difference</th>
            </tr></thead>
            <tbody>{[...years].reverse().map(y=><tr key={y.year} className="border-b border-slate-100 last:border-0">
              <td className="px-5 py-2.5 font-medium text-slate-800">{y.year}{y.months<12&&<span className="ml-1.5 text-xs text-slate-400">{y.months} mo</span>}</td>
              <td className="px-4 py-2.5 text-right"><Change value={y.returns[0]} /></td>
              <td className="px-4 py-2.5 text-right"><Change value={y.returns[2]} /></td>
              <td className="px-5 py-2.5 text-right"><Change value={y.returns[0]-y.returns[2]} chip /></td>
            </tr>)}</tbody>
          </table>
        </div>
      </Panel>
      {regimes.length>0&&<Panel title="Returns by market regime" subtitle="Average monthly return of the model vs a fixed 25% split across the four factors">
        <div className="space-y-4">{regimes.map(r=><div key={r.label}>
          <div className="mb-1.5 flex items-baseline justify-between text-sm"><span className="font-semibold text-slate-800">{r.label}</span><span className="text-xs text-slate-500">{r.count} months</span></div>
          {[["Model",r.dynamic,COLORS[0]],["Fixed split",r.fixed,COLORS[1]]].map(([name,v,c])=><div key={name as string} className="mb-1 flex items-center gap-3 text-xs">
            <span className="w-16 shrink-0 text-slate-500">{name}</span>
            <div className="h-2 flex-1 rounded-full bg-slate-100"><div className="h-2 rounded-full" style={{width:`${Math.abs(v as number)/maxRegime*100}%`,background:(v as number)<0?"#dc2626":c as string}}/></div>
            <Change value={v as number} className="w-14 text-right" />
          </div>)}
        </div>)}</div>
      </Panel>}
    </div>

    <p className="text-xs leading-5 text-slate-500">
      Historical backtest of archived monthly returns ({archive.source.split(" · ")[0]}). Model returns include 10 bps per traded side; Nifty 200 is the price index. Past results do not guarantee future returns.
    </p>
  </div>;
}
