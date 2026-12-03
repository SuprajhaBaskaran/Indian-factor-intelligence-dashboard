import { useEffect, useState } from "react";
import { Card, Table } from "@/components/UI";
import { LineChart } from "@/components/Charts";
import { formatPercent } from "@/lib/data";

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
  return {months,tracks,costImpact:validTurnover?withoutSleeveFee-1-tracks[0].total:null,
    regimes:[...regimes].map(([label,group])=>({label,count:group.dynamic.length,dynamic:mean(group.dynamic),fixed:mean(group.fixed)}))};
}

export function PublishedExperiment() {
  const [archive,setArchive]=useState<Archive|null>(null);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const abort=new AbortController();
    fetch("/research-baseline/monthly-returns.json",{signal:abort.signal})
      .then(response=>{if(!response.ok) throw Error("Archive fetch failed"); return response.json() as Promise<Archive>;})
      .then(data=>{evaluate(data.rows);if(!abort.signal.aborted) setArchive(data);})
      .catch(()=>{if(!abort.signal.aborted) setFailed(true);});
    return ()=>abort.abort();
  },[]);
  if(!archive) return <p role="status" className="text-sm">{failed?"The archived return series could not be read.":"Loading archived monthly returns…"}</p>;
  const {months,tracks,regimes,costImpact}=evaluate(archive.rows);
  const [dynamic,staticTrack,market,equal]=tracks;
  const p=(value:number)=>formatPercent(value,2);
  const ratio=(value:number|null)=>value?.toFixed(2)??"—";
  return <div className="space-y-5">
    <Card title="Original published research baseline" subtitle={months[0]+" to "+months.at(-1)+" · "+months.length+" common monthly returns"}>
      <p className="text-sm text-slate-700">Did dynamic allocation improve performance? In this historical experiment it {dynamic.cagr>=staticTrack.cagr?"matched or exceeded":"trailed"} the static four-factor allocation on CAGR and {((dynamic.sharpe??0)>=(staticTrack.sharpe??0))?"matched or exceeded":"trailed"} it on Sharpe. It {dynamic.cagr>=market.cagr?"exceeded":"trailed"} the Nifty 200 price index on CAGR and {dynamic.cagr>=equal.cagr?"exceeded":"trailed"} the universe equal-weight comparator.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <div><p className="text-xs text-slate-600">Dynamic CAGR</p><strong>{p(dynamic.cagr)}</strong></div>
        <div><p className="text-xs text-slate-600">Static CAGR</p><strong>{p(staticTrack.cagr)}</strong></div>
        <div><p className="text-xs text-slate-600">Nifty 200 CAGR</p><strong>{p(market.cagr)}</strong></div>
      </div>
    </Card>
    <Card title="Growth of 100" subtitle="Compounded from the same archived months for all four series">
      <LineChart data={tracks.map(x=>({label:x.label,values:x.curve}))} xLabels={["Start",...months]} yFormat={v=>v.toFixed(0)}/>
    </Card>
    <Card title="Monthly strategy comparison">
      <Table columns={[{key:"strategy",label:"Strategy"},{key:"total",label:"Cumulative"},{key:"cagr",label:"CAGR"},{key:"vol",label:"Ann. volatility"},
        {key:"sharpe",label:"Sharpe"},{key:"sortino",label:"Sortino"},{key:"drawdown",label:"Max drawdown"},{key:"turnover",label:"Avg. monthly turnover"},{key:"relative",label:"CAGR vs index"}]}
        data={tracks.map(x=>({strategy:x.label,total:p(x.total),cagr:p(x.cagr),vol:p(x.vol),sharpe:ratio(x.sharpe),
          sortino:ratio(x.sortino),drawdown:p(x.drawdown),turnover:x.turnover===null?"Not recorded":p(x.turnover),relative:((x.cagr-market.cagr)*100).toFixed(2)+" pp"}))}/>
    </Card>
    {regimes.length>0&&<Card title="Archived market regime diagnostics" subtitle="Matched months grouped by the archived regime label">
      <Table columns={[{key:"regime",label:"Regime"},{key:"count",label:"Months"},{key:"dynamic",label:"Dynamic mean monthly return"},{key:"fixed",label:"Static mean monthly return"}]}
        data={regimes.map(row=>({regime:row.label,count:row.count,dynamic:p(row.dynamic),fixed:p(row.fixed)}))}/>
    </Card>}
    <Card title="Method and scope">
      <p className="text-sm text-slate-600">Dynamic uses monthly regime-dependent factor weights. Static keeps four 25% sleeves. Universe equal weight is the archived mean stock return and the Nifty 200 comparator is price-only. The dynamic series already deducts 10 bps per traded side at the sleeve level. Comparator implementation costs and universe turnover are not fully modelled, so these are not fully cost-matched results.</p>
      <p className="mt-2 text-sm text-slate-600">Returns compound monthly. Risk-adjusted metrics use a constant 6.5% annual risk-free assumption converted to monthly. Volatility uses sample deviation, Sortino uses downside deviation against the same monthly hurdle, and drawdown is measured on the compounded monthly path. February 2014 is the archive's benchmark initialization. November 2026 is excluded from this completed-month comparison.</p>
      {costImpact!==null&&<p className="mt-2 text-sm text-slate-600">Adding the modelled dynamic sleeve fees back to each archived month increases compounded return by {(costImpact*100).toFixed(2)} percentage points. This isolates only the archived fee assumption.</p>}
      <p className="mt-2 text-sm text-slate-600">Source {archive.source}. The original experiment includes incomplete point-in-time and execution evidence. The selected corrected experiment has no matched verified periods, so these figures do not establish out-of-sample, predictive or live investment performance.</p>
    </Card>
  </div>;
}
