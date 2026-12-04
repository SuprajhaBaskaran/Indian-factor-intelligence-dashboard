// Monthly model update: run after each month end, once the new snapshot is published.
//
//   npm run model:monthly -- <Nifty 500 data folder>        (or set NIFTY500_BUNDLE)
//   npm run model:monthly -- <folder> --no-fetch            (skip downloading prices)
//
// 1. Tops up prices for the Nifty 500 stocks outside the snapshot from NSE's
//    public daily price files: new month-ends and any new daily sessions only.
// 2. Rebuilds the Nifty 500 and Nifty 200 picks on the snapshot the dashboard
//    serves (scripts/build_nifty500_model.py).
// 3. Checks the result. If anything is wrong the previous files are put back,
//    so the site keeps the last good picks.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const app = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const args = process.argv.slice(2);
const noFetch = args.includes("--no-fetch");
const bundle = args.find((a) => !a.startsWith("--")) ?? process.env.NIFTY500_BUNDLE;
const universe = path.join(app, "public/data/universe");
const files = ["nifty500_extension.json", "nifty500_model.json", "nifty200_model.json"].map((f) => path.join(universe, f));
const python = process.platform === "win32" ? "python" : "python3";

function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}
function run(cmd, cmdArgs, label) {
  console.log(`\n▸ ${label}`);
  const r = spawnSync(cmd, cmdArgs, { cwd: app, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${label} failed (exit ${r.status})`);
  return r.stdout;
}
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

if (!bundle || !fs.existsSync(path.join(bundle, "nifty500_membership_pit.csv")))
  fail("Give the Nifty 500 data folder (the one with nifty500_membership_pit.csv):\n  npm run model:monthly -- <folder>");

const snapshotId = readJson(path.join(app, "public/data/snapshot-pointer.json")).generation_id;
const snap = path.join(app, "public/data/snapshots", snapshotId);
const allocations = readJson(path.join(snap, "factor_allocations.json")).filter((a) => a.applied_factor_weights);
const snapMonth = allocations.at(-1)?.month;
const before = { n500: readJson(files[1]), n200: readJson(files[2]) };
console.log(`Snapshot ${snapshotId} · latest model month ${snapMonth} (${allocations.at(-1)?.regime_label})`);
console.log(`Current picks: ${before.n200.modelMonth} · Nifty 200 ${before.n200.targets.length}, Nifty 500 ${before.n500.targets.length}`);

const backup = fs.mkdtempSync(path.join(os.tmpdir(), "model-update-"));
for (const f of files) fs.copyFileSync(f, path.join(backup, path.basename(f)));
const restore = () => { for (const f of files) fs.copyFileSync(path.join(backup, path.basename(f)), f); };

try {
  // ── 1. Prices for the stocks outside the snapshot ────────────────────────
  if (!noFetch) {
    const ext = readJson(files[0]);
    const symbols = ext.stocks.map((s) => s.symbol);
    const have = new Set(Object.values(ext.monthly).flatMap((rows) => rows.map((r) => r[0])));
    const lastMonth = [...have].sort().at(-1);
    const sessions = [...new Set(readJson(path.join(snap, "stock_prices_daily.json")).map((r) => r.date))].sort();
    const haveSessions = new Set(Object.values(ext.daily).flatMap((rows) => rows.map((r) => r[0])));
    // Existing prices, as a fetch file: months before the newest are done; the newest is fetched again.
    const seed = {
      monthly: Object.entries(ext.monthly).flatMap(([symbol, rows]) => rows.map(([month, close, volume]) => ({ month, symbol, close, volume }))),
      daily: Object.entries(ext.daily).flatMap(([symbol, rows]) => rows.map(([date, open, high, low, close, volume]) => ({ date, symbol, open, high, low, close, volume }))),
      missing_months: [], done_months: [...have].filter((m) => m < lastMonth), done_sessions: [...haveSessions],
    };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "n500-prices-"));
    const old = path.join(tmp, "existing.json"), fresh = path.join(tmp, "update.json");
    fs.writeFileSync(old, JSON.stringify({ monthly: seed.monthly, daily: seed.daily }));
    fs.writeFileSync(fresh, JSON.stringify({ ...seed, monthly: [], daily: [] }));
    fs.writeFileSync(path.join(tmp, "symbols.json"), JSON.stringify(symbols));
    fs.writeFileSync(path.join(tmp, "sessions.json"), JSON.stringify(sessions));
    const newSessions = sessions.filter((s) => !haveSessions.has(s)).length;
    console.log(`\nPrices: ${symbols.length} stocks, refreshing from ${lastMonth} plus ${newSessions} new daily session(s).`);
    run(python, ["scripts/fetch_nifty500_prices.py", fresh, path.join(tmp, "symbols.json"), path.join(tmp, "sessions.json")], "Downloading NSE price files");
    const listDir = path.join(app, "data_input/nse_index_lists");
    console.log(run("node", ["scripts/build_nifty500_extension.mjs", listDir, old, fresh], "Rebuilding the price file").trim().split("\n").slice(0, 4).join("\n"));
  }

  // ── 2. Rebuild the picks ─────────────────────────────────────────────────
  run(python, ["scripts/build_nifty500_model.py", path.resolve(bundle)], "Rebuilding Nifty 500 and Nifty 200 picks (a few minutes)");

  // ── 3. Check before keeping it ───────────────────────────────────────────
  const n500 = readJson(files[1]), n200 = readJson(files[2]);
  const problems = [];
  for (const [name, doc] of [["Nifty 500", n500], ["Nifty 200", n200]]) {
    const total = doc.targets.reduce((s, t) => s + t.target_weight, 0);
    if (doc.modelMonth !== snapMonth) problems.push(`${name} picks are for ${doc.modelMonth}, the snapshot is at ${snapMonth}`);
    if (doc.targets.length < 20 || doc.targets.length > 60) problems.push(`${name} has ${doc.targets.length} picks (expected 20-60)`);
    if (total < 0.9 || total > 1.0001) problems.push(`${name} weights add up to ${(total * 100).toFixed(1)}%`);
    if (doc.targets.some((t) => t.target_weight > 0.0501)) problems.push(`${name} has a stock above 5%`);
  }
  const priced = new Set([...readJson(path.join(snap, "stocks.json")).map((s) => s.symbol), ...readJson(files[0]).stocks.map((s) => s.symbol)]);
  const unpriced = n500.targets.map((t) => t.symbol).filter((s) => !priced.has(s));
  if (unpriced.length) problems.push(`No price for ${unpriced.join(", ")}`);
  if (problems.length) throw new Error(problems.join("\n  "));

  // ── Summary ──────────────────────────────────────────────────────────────
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  const diff = (a, b) => { const x = new Set(a.targets.map((t) => t.symbol)), y = new Set(b.targets.map((t) => t.symbol));
    return { added: [...y].filter((s) => !x.has(s)), dropped: [...x].filter((s) => !y.has(s)) }; };
  const regime = n200.regime ?? "unknown";
  const mix = /Bull|Recovery/.test(regime) ? "Momentum" : /Bear|High Volatility/.test(regime) ? "Low Volatility" : "half Momentum, half Low Volatility";
  console.log(`\n✓ Picks for ${n200.modelMonth} · regime ${regime} → ${mix}`);
  for (const [name, a, b] of [["Nifty 200", before.n200, n200], ["Nifty 500", before.n500, n500]]) {
    const d = diff(a, b);
    console.log(`  ${name}: ${b.targets.length} picks · ${d.added.length} new, ${d.dropped.length} dropped`);
    if (d.added.length) console.log(`    new:     ${d.added.join(", ")}`);
    if (d.dropped.length) console.log(`    dropped: ${d.dropped.join(", ")}`);
  }
  const bt = n500.backtest;
  console.log(`  Backtest a year: Nifty 200 dynamic ${pct(bt.nifty200Model.cagr)} vs fixed ${pct(bt.nifty200Static.cagr)} · Nifty 500 dynamic ${pct(bt.nifty500Model.cagr)} vs fixed ${pct(bt.nifty500Static.cagr)}`);
  console.log(`\nNext: commit public/data/universe/ and push to main; Vercel publishes it.`);
} catch (error) {
  restore();
  fail(`${error.message}\n  The previous picks and prices were kept unchanged.`);
}
