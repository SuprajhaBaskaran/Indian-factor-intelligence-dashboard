import {getStockPrices} from "./data";

const ordinal=(month:string)=>Number(month.slice(0,4))*12+Number(month.slice(5,7));

export function monthlyPriceResearch(symbol:string,end?:string) {
  const history=getStockPrices(symbol).filter(row=>/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month)
    && row.close!==null && Number.isFinite(row.close) && row.close>0)
    .sort((a,b)=>a.month.localeCompare(b.month));
  const rows=(end?history.filter(row=>row.month<=end):history).slice(-13);
  if(rows.length!==13 || (end && rows.at(-1)?.month!==end) ||
    rows.some((row,index)=>index>0 && ordinal(row.month)!==ordinal(rows[index-1].month)+1)) return null;
  const closes=rows.map(row=>row.close!);
  const returns=closes.slice(1).map((close,index)=>close/closes[index]-1);
  const mean=returns.reduce((sum,x)=>sum+x,0)/returns.length;
  const volatility=Math.sqrt(returns.reduce((sum,x)=>sum+(x-mean)**2,0)/(returns.length-1));
  let peak=closes[0],drawdown=0;
  for(const close of closes){peak=Math.max(peak,close);drawdown=Math.min(drawdown,close/peak-1);}
  return {start:rows[0].month,end:rows.at(-1)!.month,change:closes.at(-1)!/closes[0]-1,
    momentum:closes.at(-1)!/closes.at(-4)!-1,volatility,drawdown};
}
