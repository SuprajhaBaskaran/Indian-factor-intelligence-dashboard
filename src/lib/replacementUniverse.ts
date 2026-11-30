import { getNifty500DataAudit, getStocks } from "./data";
import type { ReplacementSecurity } from "./replacement";

export function replacementUniverse():ReplacementSecurity[] {
  const known=new Map<string,ReplacementSecurity>(getStocks().map(stock=>[stock.symbol,{symbol:stock.symbol}]));
  for (const row of getNifty500DataAudit()?.rows??[]) {
    const existing=known.get(row.symbol);
    known.set(row.symbol,{symbol:row.symbol,discoveryOnly:!existing,industry:row.industry||undefined});
  }
  return [...known.values()].sort((a,b)=>a.symbol.localeCompare(b.symbol));
}
