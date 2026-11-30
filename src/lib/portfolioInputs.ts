export interface Holding {
  symbol: string;
  quantity: number;
  avgPrice?: number;
  isin?: string;
}

export type RiskPreference = "conservative" | "moderate" | "aggressive";

export function canonicalSymbol(value: string) {
  return value.trim().toUpperCase().replace(/-EQ$/, "");
}

export function validEquityIsin(value:string) {
  if (!/^IN[A-Z0-9]{9}[0-9]$/.test(value)) return false;
  const digits=[...value].map(c=>String(parseInt(c,36))).join("");
  return [...digits].reverse().reduce((sum,digit,i)=>{
    const n=Number(digit)*(i%2?2:1);
    return sum+Math.floor(n/10)+n%10;
  },0)%10===0;
}

export function validateHoldings(input: readonly Holding[]) {
  const rejected: { row: number; reason: string }[] = [];
  const bySymbol = new Map<string, Holding>();
  const identities = new Map<string, string>();
  input.forEach((row, index) => {
    const symbol = canonicalSymbol(row.symbol);
    const prev = bySymbol.get(symbol);
    const quantity = row.quantity + (prev?.quantity ?? 0);
    const reason = !/^[A-Z0-9][A-Z0-9&-]{0,29}$/.test(symbol) || /-(BE|SM|BZ)$/.test(symbol)
      ? "INVALID_OR_UNSUPPORTED_EQUITY_SYMBOL"
      : !Number.isSafeInteger(row.quantity) || row.quantity < 0 || !Number.isSafeInteger(quantity)
        ? "INVALID_WHOLE_SHARE_QUANTITY"
        : row.avgPrice !== undefined && (!Number.isFinite(row.avgPrice) || row.avgPrice <= 0)
          ? "INVALID_AVERAGE_COST"
          : row.isin && (!validEquityIsin(row.isin) || (prev?.isin && prev.isin !== row.isin)
              || (identities.has(row.isin) && identities.get(row.isin) !== symbol))
            ? "AMBIGUOUS_SECURITY_IDENTITY" : null;
    if (reason) { rejected.push({row: index + 1, reason}); return; }
    if (row.quantity === 0) return;
    if (row.isin) identities.set(row.isin, symbol);
    const avgPrice = !prev ? row.avgPrice : prev.avgPrice !== undefined && row.avgPrice !== undefined
      ? (prev.quantity / quantity) * prev.avgPrice + (row.quantity / quantity) * row.avgPrice : undefined;
    bySymbol.set(symbol, {symbol, quantity, avgPrice, isin: prev?.isin ?? row.isin});
  });
  return {holdings: [...bySymbol.values()].sort((a,b) => a.symbol.localeCompare(b.symbol)), rejected};
}

export function importHoldings(text: string, csv = false) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((line, i) => ({line: line.trim(), number: i + 1}))
    .filter(({line}) => line);
  const cells = (line: string) => csv
    ? line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/).map((cell) => cell.trim().replace(/^"|"$/g, ""))
    : line.includes(",") ? line.split(",").map((cell) => cell.trim()) : line.split(/\s+/);
  const header = cells(lines[0]?.line ?? "").map((cell) => cell.toLowerCase().replace(/[^a-z]/g, ""));
  const sym = header.findIndex((cell) => ["symbol","tradingsymbol","ticker","stock","scrip"].includes(cell));
  const qty = header.findIndex((cell) => ["quantity","qty","shares","netqty","holdingqty"].includes(cell));
  const isinIndex = header.indexOf("isin");
  const avg = header.findIndex((cell) => ["avgprice","averageprice","avgcost","costprice"].includes(cell));
  const hasHeader = sym >= 0 && qty >= 0;
  const body = hasHeader ? lines.slice(1) : lines;
  const malformed: {row:number;reason:string}[] = [];
  const parsed = [];
  const numbers: number[] = [];
  for (const {line, number} of body) {
    if (csv && (line.match(/"/g)?.length ?? 0) % 2 !== 0) {
      malformed.push({row:number,reason:"MALFORMED_CSV"}); continue;
    }
    const c = cells(line);
    const symbol = c[hasHeader ? sym : 0] ?? "";
    const quantity = c[hasHeader ? qty : 1];
    const price = c[hasHeader ? avg : 2];
    parsed.push({symbol, quantity: quantity ? Number(quantity.replaceAll(",", "")) : NaN,
      avgPrice: price ? Number(price.replaceAll(",", "")) : undefined,
      isin: c[hasHeader ? isinIndex : 3]?.trim().toUpperCase() || undefined});
    numbers.push(number);
  }
  const result = validateHoldings(parsed);
  return {holdings: result.holdings, rejected: [...malformed, ...result.rejected.map((row) => ({
    ...row, row: numbers[row.row - 1],
  }))].sort((a,b) => a.row - b.row)};
}
