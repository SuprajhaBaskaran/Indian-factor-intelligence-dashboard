# Final demo runbook

## Windows preparation

Use the feature branch and PowerShell. The verified toolchain is Node 24.13.0, npm 11.6.2 and Python 3.11.5. CI uses Node 24 and the pipeline uses Python 3.11. Run these commands from the checkout.

```powershell
git branch --show-current
node --version
npm --version
py -3.11 --version
npm ci
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pip check
```

For a backend-enabled demonstration, configure only an authorized staging Supabase URL and public anon or publishable key using the existing `.env.example` as reference. The app reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. The values are browser-visible. Keep service-role credentials out of Vite and out of the repository. A backend-enabled account needs the verified base schema, compatible Phase 3 and 4 migrations, owner policies and an authorized fixture account. Browser integration used intercepted responses, so real staging setup remains a prerequisite.

## Real observations

Phase 6 used a retained local snapshot under `../phase6/site/data`. Select its parent public directory in PowerShell and launch Vite over loopback.

```powershell
$env:DASHBOARD_PUBLIC_DIR = (Resolve-Path ../phase6/site).Path
npm run dev -- --host 127.0.0.1 --port 5174 --strictPort
```

For a fresh isolated reproduction, use an authorized retained SQLite copy. The repo database can be copied for engineering reproduction and may provide narrower real coverage. Keep every output outside the checkout.

```powershell
$demoRoot = Join-Path (Resolve-Path ..).Path 'dashboard-demo'
New-Item -ItemType Directory -Force $demoRoot | Out-Null
Copy-Item -LiteralPath .\data_input\processed_financial_data.sqlite -Destination (Join-Path $demoRoot 'frozen.sqlite')
$env:PIPELINE_INPUT_DB = Join-Path $demoRoot 'frozen.sqlite'
$env:PIPELINE_OUTPUT_DIR = Join-Path $demoRoot 'run'
$env:PIPELINE_AS_OF = '2026-11-30T08:00:00+05:30'
$env:PIPELINE_NO_NEWS = '1'
$env:OMP_NUM_THREADS = '1'
$env:OPENBLAS_NUM_THREADS = '1'
.\.venv\Scripts\python.exe scripts/run_pipeline.py
if ($LASTEXITCODE -ne 0) { throw 'Isolated generation failed' }
.\.venv\Scripts\python.exe scripts/snapshot_publication.py --staging (Join-Path $env:PIPELINE_OUTPUT_DIR 'public/data') --baseline public/data --public-root (Join-Path $demoRoot 'site/data') --database $env:PIPELINE_INPUT_DB --code-revision (git rev-parse HEAD)
if ($LASTEXITCODE -ne 0) { throw 'Isolated publication failed' }
$env:DASHBOARD_PUBLIC_DIR = Join-Path $demoRoot 'site'
npm run dev -- --host 127.0.0.1 --port 5174 --strictPort
```

The Phase 6 run substituted the authorized Phase 2B isolated database and set the existing optional `PIPELINE_TRADING_CALENDAR`, `PIPELINE_VERIFIED_REGIME_FEATURES`, and `PIPELINE_VERIFIED_OUTCOMES` paths to the retained Phase 2A input files. Those files are empty of qualified evidence. `PIPELINE_NEWS_SNAPSHOT` can point to an authorized frozen archive for a separately configured replay. This run explicitly disabled news and the graph produces a deterministic explanation placeholder. Keep source-specific cutoffs consistent with the copied data. A changed cutoff or input may legitimately change coverage and generation identifiers.

1. **Home.** Sign in with an authorized staging account. Check the visible source cutoff and selected generation on Trust. The Phase 6 direct generation is `8ed23457a4544f77ab585fa50ee10a5b`.
2. **Market.** Inspect observed market and sector context. Sector monthly buckets have an unverified exact observation day.
3. **Research.** Open Regime Analysis, Allocation Diagnostics, then Factor Analysis. Use preliminary or research language. Factor basket requests start when the factor section opens.
4. **Stocks.** Open `/stock?symbol=360ONE`. Show daily OHLCV observations separately from historical monthly close-only data. Quote dates and missing identity prevent verified executable use. The comparison panel withholds a ranked real replacement.
5. **Portfolio and My Plan.** Show recorded holdings and quote coverage with the execution state withheld. Use a staging-only test holding. Financial orders and actual fills are outside the demo.
6. **Notifications.** Refresh in-app monitoring. The observed fixture received account and security data-unavailable notices. Background delivery is outside this workflow.
7. **Trust.** Show zero common verified outer periods and the separately labeled original baseline. Explain that forecasts, warning efficacy and replacement effectiveness lack qualified outcomes.

For baseline fallback, stop Vite, run `Remove-Item Env:DASHBOARD_PUBLIC_DIR -ErrorAction SilentlyContinue`, then restart. Use a fresh page load and verify the baseline label. An invalid selected generation must display a load error. For a walkthrough without staging authentication, run the offline browser fixture below and explain its intercepted account and backend responses. Real snapshot files remain real in that fixture.

## Fictional simulation

With ordinary Vite startup, open `http://127.0.0.1:5174/?simulation=1`. It loads its own entry module and requires no backend configuration.

1. Confirm the fictional banner and SIM-prefixed securities. View **Existing investor** for the recorded fixture holdings, then **Fresh capital** and **Feasible plan** to see whole-share feasibility and estimated charges.
2. Use **Deterioration**, then **Compare**. With the full fictional list, equal scores can produce no suitable alternative. Check the fictional exit-target option and select SIM-BETA for an eligible modeled switch.
3. Use **Sector concentration**, **Missing quote**, and **Unavailable model** to demonstrate blocking and withheld quantities.
4. In **Deterioration**, use **Refresh monitoring** twice and check that the count does not grow. Acknowledge an alert. Change to **Existing investor** and refresh to resolve the deterioration condition. Return to **Deterioration**, refresh, and view recurrence.
5. Exit simulation. It never sends market artifact requests or account requests in the browser integration test.

## Reproducible browser test

The test serves the **built** app and selected files through Playwright route interception. It provides a fictional session and RPC responses for real-data route tests, and no account for simulation. This test does not contact any Supabase instance. Playwright was installed outside the repository.

```powershell
npm install --prefix ../phase6/browser --no-save --no-package-lock playwright-core@1.65.1
$env:VITE_SUPABASE_URL = 'https://phase6-fixture.invalid'
$env:VITE_SUPABASE_ANON_KEY = 'isolated-test-placeholder'
npm run build -- --outDir ../phase6/build-demo --mode phase6-test
node scripts/test_release_browser.mjs ../phase6/browser/node_modules/playwright-core/index.mjs ../phase6/build-demo ../phase6/site/data 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
Remove-Item Env:VITE_SUPABASE_URL,Env:VITE_SUPABASE_ANON_KEY -ErrorAction SilentlyContinue
```

Run the fixture build from the repository without a `DASHBOARD_PUBLIC_DIR` override so the harness can exercise baseline files as well. Use a fresh build output. Chromium launch needed the approved unsandboxed shell in the Codex Windows environment. If that launch is unavailable, use the front-end test scripts and the isolated report as evidence. Describe the unexecuted browser interactions as unverified.
