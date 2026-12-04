// Build public/data/universe/nifty500_extension.json: closing prices for the
// Nifty 500 stocks outside the model's Nifty 200 universe, collected by
// scripts/fetch_nifty500_prices.py from NSE's public price archives.
// usage: node scripts/build_nifty500_extension.mjs <lists dir> <fetch output.json>...
import fs from "node:fs";
import path from "node:path";

const [listDir, ...outputs] = process.argv.slice(2);
const appDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const read = (f) => fs.readFileSync(`${listDir}/${f}.csv`, "utf8").trim().split(/\r?\n/).slice(1).map((l) => {
  const c = l.split(",");
  if (c.length !== 5) throw new Error(`Unexpected row in ${f}: ${l}`);
  return { name: c[0].trim(), industry: c[1].trim(), symbol: c[2].trim(), series: c[3].trim() };
});
const n500 = read("ind_nifty500list"), lm = read("ind_niftylargemidcap250list"), m150 = read("ind_niftymidcap150list");
const lmSet = new Set(lm.map((x) => x.symbol));
const snapshotId = JSON.parse(fs.readFileSync(`${appDir}/public/data/snapshot-pointer.json`)).generation_id;
const tracked = new Set(JSON.parse(fs.readFileSync(`${appDir}/public/data/snapshots/${snapshotId}/stocks.json`)).map((s) => s.symbol));
// Date of the index lists: the newest list file's modification date.
const listsDate = ["ind_nifty500list", "ind_niftylargemidcap250list", "ind_niftymidcap150list"]
  .map((f) => fs.statSync(`${listDir}/${f}.csv`).mtime).sort((a, b) => b - a)[0].toISOString().slice(0, 10);
const extra = [...new Map([...n500, ...lm].filter((x) => !tracked.has(x.symbol)).map((x) => [x.symbol, x])).values()];

const monthly = {}, daily = {};
for (const file of outputs) {
  const state = JSON.parse(fs.readFileSync(file));
  for (const r of state.monthly) (monthly[r.symbol] ??= new Map()).set(r.month, [r.month, r.close, r.volume]);
  for (const r of state.daily) (daily[r.symbol] ??= new Map()).set(r.date, [r.date, r.open ?? r.close, r.high ?? r.close, r.low ?? r.close, r.close, r.volume ?? 0]);
}
const sorted = (m) => [...(m?.values() ?? [])].sort((a, b) => a[0].localeCompare(b[0]));
// Current month has no month-end file yet: use the latest daily close, as the snapshot does.
for (const [sym, rows] of Object.entries(daily)) {
  const last = sorted(rows).at(-1);
  (monthly[sym] ??= new Map());
  if (!monthly[sym].has(last[0].slice(0, 7))) monthly[sym].set(last[0].slice(0, 7), [last[0].slice(0, 7), last[4], last[5]]);
}

const priced = extra.filter((x) => monthly[x.symbol]?.size || daily[x.symbol]?.size);
const doc = {
  generatedAt: new Date().toISOString(),
  listsDate,
  source: `NSE index constituent lists (niftyindices.com, ${listsDate}); closing prices from NSE public price archives (sec_bhavdata_full and historical cm bhavcopy), month-end and the dashboard's daily sessions. Unadjusted closes.`,
  members: lm.map((x) => x.symbol),
  midcap150: m150.map((x) => x.symbol),
  nifty500: n500.map((x) => x.symbol),
  stocks: priced.map((x) => ({ symbol: x.symbol, name: x.name, industry: x.industry, lm250: lmSet.has(x.symbol) })),
  monthly: Object.fromEntries(priced.map((x) => [x.symbol, sorted(monthly[x.symbol])])),
  daily: Object.fromEntries(priced.map((x) => [x.symbol, sorted(daily[x.symbol])])),
};
fs.mkdirSync(`${appDir}/public/data/universe`, { recursive: true });
const target = `${appDir}/public/data/universe/nifty500_extension.json`;
fs.writeFileSync(target, JSON.stringify(doc));
console.log(JSON.stringify({
  extra: extra.length, priced: priced.length, lm250: priced.filter((x) => lmSet.has(x.symbol)).length,
  unpriced: extra.filter((x) => !priced.includes(x)).map((x) => `${x.symbol}(${x.series})`),
  shortHistory: priced.filter((x) => (monthly[x.symbol]?.size ?? 0) < 13).map((x) => `${x.symbol}:${monthly[x.symbol]?.size ?? 0}`),
  noDaily: priced.filter((x) => !daily[x.symbol]?.size).map((x) => x.symbol),
  bytes: fs.statSync(target).size,
}, null, 1));
