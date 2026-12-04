// Build public/data/universe/largemidcap250.json from the NSE downloads.
// args: <out.json> <nse_lists dir> <app dir>
import fs from "node:fs";
const [outPath, listDir, appDir] = process.argv.slice(2);
const read = (f) => fs.readFileSync(`${listDir}/${f}.csv`, "utf8").trim().split(/\r?\n/).slice(1).map((l) => {
  const c = l.split(","); // names never contain commas in these NSE files; checked below
  if (c.length !== 5) throw new Error(`Unexpected row in ${f}: ${l}`);
  return { name: c[0].trim(), industry: c[1].trim(), symbol: c[2].trim() };
});
const lm = read("ind_niftylargemidcap250list"), m150 = read("ind_niftymidcap150list");
const tracked = new Set(JSON.parse(fs.readFileSync(`${appDir}/public/data/snapshots/56864b1c26284e0882478af579a3d1a9/stocks.json`)).map((s) => s.symbol));
const state = JSON.parse(fs.readFileSync(outPath));
const extra = lm.filter((x) => !tracked.has(x.symbol));

const monthly = {}, daily = {};
for (const r of state.monthly) (monthly[r.symbol] ??= []).push([r.month, r.close, r.volume]);
for (const r of state.daily) (daily[r.symbol] ??= []).push([r.date, r.open ?? r.close, r.high ?? r.close, r.low ?? r.close, r.close, r.volume ?? 0]);
// Current month has no month-end file yet: use the latest daily close, as the snapshot does.
for (const [sym, rows] of Object.entries(daily)) {
  const lastDay = rows.reduce((a, b) => (a[0] > b[0] ? a : b));
  const m = lastDay[0].slice(0, 7);
  if (!(monthly[sym] ??= []).some((r) => r[0] === m)) monthly[sym].push([m, lastDay[4], lastDay[5]]);
}
for (const k of Object.keys(monthly)) monthly[k].sort((a, b) => a[0].localeCompare(b[0]));
for (const k of Object.keys(daily)) daily[k].sort((a, b) => a[0].localeCompare(b[0]));

const priced = extra.filter((x) => monthly[x.symbol]?.length || daily[x.symbol]?.length);
const doc = {
  generatedAt: new Date().toISOString(),
  listsDate: "2026-12-04",
  source: "NSE index constituent lists (niftyindices.com, 4 Dec 2026); closing prices from NSE public price archives (sec_bhavdata_full and historical cm bhavcopy), month-end and the dashboard's daily sessions. Unadjusted closes.",
  members: lm.map((x) => x.symbol),
  midcap150: m150.map((x) => x.symbol),
  stocks: priced.map((x) => ({ symbol: x.symbol, name: x.name, industry: x.industry })),
  monthly: Object.fromEntries(priced.map((x) => [x.symbol, monthly[x.symbol] ?? []])),
  daily: Object.fromEntries(priced.map((x) => [x.symbol, daily[x.symbol] ?? []])),
};
fs.mkdirSync(`${appDir}/public/data/universe`, { recursive: true });
fs.writeFileSync(`${appDir}/public/data/universe/largemidcap250.json`, JSON.stringify(doc));
const unpriced = extra.filter((x) => !priced.includes(x)).map((x) => x.symbol);
console.log(JSON.stringify({ extra: extra.length, priced: priced.length, unpriced, monthlyRows: state.monthly.length, dailyRows: state.daily.length, missingMonths: state.missing_months,
  shortHistory: priced.filter((x) => (monthly[x.symbol]?.length ?? 0) < 13).map((x) => `${x.symbol}:${monthly[x.symbol]?.length ?? 0}`),
  noDaily: priced.filter((x) => !daily[x.symbol]?.length).map((x) => x.symbol),
  bytes: fs.statSync(`${appDir}/public/data/universe/largemidcap250.json`).size }, null, 1));
