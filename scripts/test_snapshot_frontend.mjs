import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "vite";

globalThis.crypto ??= webcrypto;
const server = await createServer({
  server: { middlewareMode: true, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: "custom",
});
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const generation = "a".repeat(32);

try {
  const data = await server.ssrLoadModule("/src/lib/data.ts");
  const product = await server.ssrLoadModule("/src/lib/product.ts");
  const artifacts = new Map();
  const legacyNames = [
    "regime_predictions", "factor_baskets", "factor_returns", "factor_diagnostics", "factor_allocations",
    "allocation_decisions", "portfolio_targets", "rebalance_trades", "stock_signal_events", "stock_prices",
    "backtest_portfolio", "backtest_summary", "market_index", "macro_monthly", "news_features",
    "news_features_daily", "news_articles_raw", "sector_index", "stocks", "data_inventory",
  ];
  for (const name of legacyNames) {
    const contents = JSON.parse(await readFile(`public/data/${name}.json`, "utf8"));
    if (name === "allocation_decisions") contents.at(-1).decision = "REBALANCE";
    artifacts.set(name, JSON.stringify(contents));
  }
  const holding = [{ symbol: "UNKNOWN-FIXTURE", quantity: 2 }];
  globalThis.fetch = async (url) => {
    const name = String(url).split("/").at(-1).replace(".json", "");
    return artifacts.has(name) ? new Response(artifacts.get(name)) : new Response(null, { status: 404 });
  };
  await data.loadDashboardData();
  assert.equal(data.getSnapshotStatus(), null);
  assert.equal(await data.loadEvaluationCoverage(), null);
  assert.equal(product.getLatestPrice(holding[0].symbol), null);
  assert.equal(data.getObservedQuote(holding[0].symbol).availability, "unknown_symbol");
  const row = product.buildTradePlan(holding, 1000).rows.find((item) => item.symbol === holding[0].symbol);
  assert.equal(row.latestPrice, null);
  assert.equal(row.currentValue, null);
  assert.equal(row.finalTradeQuantity, 0);
  assert.equal(row.action, "WITHHELD");
  assert.equal(product.buildCashDeploymentPlan(100_000).rows.length, 0);
  console.log("PASS legacy fallback and missing quotes with REBALANCE");

  artifacts.set("stock_prices_daily", JSON.stringify([
    {symbol: "TEST", session_date: "2026-11-27", open: 99, high: 105, low: 95, close: 101, volume: 10},
  ]));
  artifacts.set("stock_prices", JSON.stringify([{symbol: "TEST", month: "2026-11", close: 100,
    open: null, high: null, low: null, adjusted_close: null}]));
  artifacts.set("backtest_chronological_coverage", JSON.stringify({common_outer_periods:0,reason:"Fixture"}));
  const manifest = JSON.stringify({schema_version: 1, generation_id: generation, readiness: {},
    artifacts: Object.fromEntries([...artifacts].map(([name, body]) =>
      [name, {generation_id: generation, size: Buffer.byteLength(body), sha256: sha(body)}]))});
  const pointer = JSON.stringify({schema_version: 1, generation_id: generation, manifest_sha256: sha(manifest)});
  let corrupt = false;
  let missing = false;
  let missingPointer = false;
  let missingManifest = false;
  let pointerRequests = 0;
  let basketRequests = 0;
  let corruptCoverage = false;
  let coverageReads = 0;
  globalThis.fetch = async (url) => {
    const path = String(url);
    if (path.endsWith("snapshot-pointer.json")) {
      pointerRequests += 1;
      return missingPointer ? new Response(null,{status:404}) : new Response(pointer);
    }
    assert.ok(path.startsWith(`/data/snapshots/${generation}/`));
    if (path.endsWith("manifest.json")) return missingManifest ? new Response(null,{status:404}) : new Response(manifest);
    const name = path.split("/").at(-1).replace(".json", "");
    if (name === "backtest_chronological_coverage") {
      coverageReads += 1;
      if (corruptCoverage) return new Response('{"common_outer_periods":4}');
    }
    if (name === "factor_baskets") basketRequests += 1;
    if (missing && name === "stocks") return new Response(null,{status:404});
    return new Response(corrupt && name === "stocks" ? "[]" : artifacts.get(name));
  };
  await Promise.all([data.loadDashboardData(),data.loadDashboardData()]);
  assert.equal(pointerRequests,1);
  assert.equal(basketRequests,0);
  await Promise.all([data.loadFactorBasketHistory(),data.loadFactorBasketHistory()]);
  assert.equal(basketRequests,1);
  console.log("PASS startup and lazy factor basket requests deduplicate within the selected generation");
  assert.equal(data.getDailyStockPrices("TEST")[0].open, 99);
  assert.equal(data.getStockPrices("TEST")[0].open, null);
  assert.equal(data.getObservedQuote("TEST").availability, "missing_price");
  assert.equal(coverageReads,0);
  assert.equal((await data.loadEvaluationCoverage()).common_outer_periods,0);
  corruptCoverage = true;
  await assert.rejects(data.loadEvaluationCoverage(), /failed snapshot verification/);
  console.log("PASS Trust coverage loads on demand and verifies its selected snapshot");
  corrupt = true;
  await assert.rejects(data.loadDashboardData(), /checksum mismatch: stocks/);
  assert.equal(data.getSnapshotStatus().manifest.generation_id, generation);
  console.log("PASS single-generation loading, chart data separation, and checksum failure");
  corrupt = false;
  missing = true;
  await assert.rejects(data.loadDashboardData(),/Failed to load stocks.json/);
  missing = false;
  missingManifest = true;
  await assert.rejects(data.loadDashboardData(),/Snapshot manifest unavailable/);
  missingManifest = false;
  missingPointer = true;
  await assert.rejects(data.loadDashboardData(),/Previously verified snapshot pointer is unavailable/);
  assert.equal(data.getSnapshotStatus().manifest.generation_id,generation);
  missingPointer = false;
  await data.loadDashboardData();
  assert.equal(data.getDailyStockPrices("TEST")[0].open,99);
  console.log("PASS missing required data and unavailable generation fail closed with retry");
} finally {
  await server.close();
}
