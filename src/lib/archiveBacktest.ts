import { useEffect, useState } from "react";

const strategies = [
  ["Dynamic Regime Factor Allocation","Dynamic allocation"],
  ["Static 25/25/25/25","Static four factors"],
  ["Nifty 200 Buy & Hold","Nifty 200 price index"],
  ["Universe Equal-Weight","Universe equal weight"],
] as const;
const annualRiskFree=0.065;
const monthlyRiskFree=(1+annualRiskFree)**(1/12)-1;
export type Row={month:string;strategy_name:string;monthly_return:number;turnover:number;regime_label?:string};
export type Archive={ source:string; rows:Row[] };

export function evaluate(rows:Row[]) {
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


export type ArchiveResult = ReturnType<typeof evaluate>;

/** Loads and checks the archived monthly strategy returns once per page. */
export function useArchive(): { archive: Archive | null; result: ArchiveResult | null; failed: boolean } {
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
  return { archive, result: archive ? evaluate(archive.rows) : null, failed };
}
