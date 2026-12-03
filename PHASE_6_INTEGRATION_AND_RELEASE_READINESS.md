# Phase 6 — Integration and release readiness

## Starting state and release gates

The feature checkout started on `feature/investment-intelligence-v2` at `0691ee7b80abaa37b73f5c808558b4d3da51099b`. The local main ref matched that commit. The shallow checkout has no local checkpoint commits ahead of main. The starting status listed 75 modified or untracked entries, preserving the uncommitted Phase 1–5 changes.

Local engineering verification covers an isolated corrected snapshot, browser rendering with a fixture account, and both SQL migrations against a fictional PostgreSQL schema. An actual Vercel preview, authenticated Supabase staging, simultaneous database sessions and scientific outcomes remain open gates. Nothing was pushed, committed, deployed or published to production.

## Integration findings and corrections

- **Snapshot downgrade and retry.** A 404 or SPA HTML pointer after a valid generation previously looked like a baseline. The warmed app now rejects that downgrade. Required missing, corrupt and unavailable generation requests fail closed. The prior verified in-memory generation remains available for inspection while the application presents retry, and an explicit baseline startup still works on a fresh load.
- **Eager startup.** Startup now coalesces overlapping dashboard reads and defers the 10,001,718-byte factor basket to Factor Analysis. Deferred requests are coalesced, SHA-256 and byte-size checked, and dropped if the selected generation changes. Trust readiness remains route-scoped. The Research button now reaches the already active research route.
- **Account transition.** Account routing and monitoring readiness are keyed to the user whose onboarding check succeeded. A failed account read displays retry and cannot start an empty onboarding flow. No production session was used to check this behavior.
- **Isolated startup and branch separation.** Vite can serve a scratch public directory with `DASHBOARD_PUBLIC_DIR`. The preview branch workflow is read-only and runs browser-independent checks. Daily refresh remains main-only, with Node 24 explicit for its build.
- **Legacy duplicate surfaces.** `UserProduct.tsx` and the legacy function in `MarketViewPage.tsx` are inactive under `App.tsx`. The former contains a separate arithmetic portfolio view and an unwired old inbox. Preserve both as inactive code and keep the shared engines as the active path. Moving a legacy component into navigation requires a new safety review.
- **Persistence risk boundary.** The repository has two incremental SQL migrations and no authoritative deployed base-schema bootstrap. The real table types, grants, RLS, uniqueness of default records, and trusted model-run import require staged inspection. Phase 4 writes are client-generated, owner scoped and revisioned. They are not a trusted market-wide archival feed.

## Final audit disposition

Status labels apply to the full stated scope of each original finding. Browser evidence below uses a real isolated data snapshot with intercepted account endpoints or a separately labeled simulation.

| Gap | Original defect and implemented correction | Source reference | Automated and interactive evidence | Limitation and status |
| --- | --- | --- | --- | --- |
| G01 | Full-sample fitting and future backfill replaced by causal walk-forward features, scaling and missing-input handling. | `scripts/regime_model.py:157` | Prefix mutation, leading missing data and replay tests. Regime screen renders. | Engineering causal contract verified. **Implemented and verified**. |
| G02 | Retroactive naming replaced by training-only semantic mapping with the correct volatility role. | `scripts/regime_model.py:157`, `scripts/run_pipeline.py` regime output | Role, prefix and historical replay tests. Browser opens regime research. | Economic predictive meaning stays open. **Implemented and verified**. |
| G03 | Already aligned components are retained in stable coordinates. | `scripts/regime_model.py:117` | Swap, three-cycle, refit and parity tests. | Internal probability invariant. **Implemented and verified**. |
| G04 | Separation uses eligible forward returns and withholds insufficient groups. | `scripts/run_pipeline.py` regime separation, `scripts/run_research_evaluation.py` | Timing and separation coverage, selected Trust. | Zero verified forward outcomes. **Blocked by external data**. |
| G05 | Completed-session cutoff, next-session execution, nested timing and separate previews. | `scripts/chronology.py`, `scripts/ensemble_optimizer.py`, `scripts/run_pipeline.py` | Finalization and future-mutation regressions, previews in Research. | Strict vintages and executed outer comparisons remain incomplete. **Implemented, partially verified**. |
| G06 | Incomplete path preserved with rejection reasons and unavailable continuous metrics. | `scripts/historical_outcomes.py:100` | Missing, adjusted and matched-period tests. Trust shows zero coverage. | Verified historical constituents/quotes/actions missing. **Blocked by external data**. |
| G07 | Monthly close-only and actual daily OHLCV separated; executable raw quote checked independently. | `scripts/run_pipeline.py`, `src/lib/data.ts`, `src/pages/StockInspectorPage.tsx` | Chart contract and actual browser daily observations. | Dated daily rows do not prove current eligibility. **Implemented and verified**. |
| G08 | Missing/unknown prices withhold complete weights and orders. | `src/lib/portfolioEngine.ts:57` | Portfolio unknown and partial cases, real browser execution withheld, simulation missing quote. | Real executable quote set remains zero. **Implemented and verified** for fail-closed behavior. |
| G09 | Fractional holdings, symbol-first allocation and omitted fees replaced by canonical input, prioritized whole shares, reserve and charges. | `src/lib/portfolioInputs.ts`, `src/lib/portfolioEngine.ts:57` | 80 seeded cases and modeled browser switch. | Real tariffs and fills unvalidated. **Implemented, partially verified**. |
| G10 | Strategic RETAIN separated from personal status. | `src/lib/product.ts:179`, `src/lib/portfolioEngine.ts:57` | Fresh-capital, hold/reduce and withheld tests and browser scenarios. | Qualified real targets unavailable. **Implemented, partially verified**. |
| G11 | No stock specificity replaced by eligibility-gated health metrics and evidence. | `src/lib/holdingHealth.ts`, `src/lib/notifications.ts:19` | Deterioration and missing-history fixtures, real observations not promoted. | Unverified session, identities, adjustments and aligned benchmark. **Blocked by external data**. |
| G12 | Mixed publications replaced by checksummed immutable generation and atomic pointer. | `scripts/snapshot_publication.py:159`, `src/lib/data.ts` | Atomic interruption/concurrency tests, actual isolated direct/graph parity, corrupt-browser fallback rejected. | Actual main/Vercel workflow not run. **Implemented, partially verified**. |
| G13 | Non-atomic writes and latest-model binding replaced by versioned atomic RPCs and exact provenance. | `src/lib/portfolioPersistence.ts:7`, `supabase/migrations/202611300001_portfolio_transactions.sql:23`, `src/App.tsx` | PostgreSQL fixture rollback, stale version, anonymous/cross-user checks. Browser failed-account fixture. | Actual base schema, multi-session and staging auth unverified. **Implemented, partially verified**. |
| G14 | Ambiguous ticker matches separated from verified issuer relevance. | `scripts/news_relevance.py`, `scripts/test_data_integrity.py` | Ambiguous issuer, sector and cutoff tests. | The deterministic release disabled news. **Implemented, partially verified**. |
| G15 | Replaced absent inbox with owner/versioned lifecycle and in-app generation. | `src/lib/notifications.ts:19`, `src/lib/useMonitoring.ts`, `supabase/migrations/202611300002_notification_inbox.sql:12` | Actual browser dedup/read-state acknowledgement/recurrence fixture and PostgreSQL ownership checks. | No unattended scheduler or verified actual delivery history. **Implemented, partially verified**. |
| G16 | Discovery distinct from replacement eligibility and shared execution constraints. | `src/lib/replacement.ts:13`, `src/components/ReplacementPanel.tsx` | Browser fictional compare/tie/switch, real regression zero rankings. | No aligned verified executable candidates. **Blocked by external data**. |
| G17 | Defers basket history and coalesces startup requests. | `src/lib/data.ts:193`, `src/pages/FactorPage.tsx` | Browser actual request assertion and 30 local repeats. | Other large artifacts remain eagerly loaded. **Implemented, partially verified**. |
| G18 | Added frontend, browser, evaluator and fixture database coverage. | `scripts/test_snapshot_frontend.mjs`, `scripts/test_release_browser.mjs`, `scripts/test_release_database.mjs` | Five snapshot groups, port/monitor groups, four browser groups, three DB groups. | Production-like hosted preview and authenticated staging missing. **Implemented, partially verified**. |

## Verified snapshot and real-data readiness

Phase 6 replay used a copy of the authorized Phase 2B database and explicit cutoff 30 November 2026 08:00 IST. No live refresh was invoked. Direct and LangGraph independently generated isolated releases. The direct generation is `8ed23457a4544f77ab585fa50ee10a5b`, graph generation `6ed9b3083e9147a4a3a4c3bd56806f23`, model configuration `phase1-causal-v2`, and data version `d1509341fd06de0c184e0525cabbc76f5775d5aeb020ea46baa191dbc7d2d351`. The direct manifest SHA-256 is `ffe5a2a6b36c767aa3dae30a09d85f878bc52ac678d64d0bb68183a4fb76ebe3`. Both manifests and all declared artifacts were read and checksum-validated. Forty semantic artifacts matched. The isolated frontend browser asserted visible source cutoff and exactly zero corrected common periods in Trust.

| Component | Supported and actual coverage | Withheld and required input |
| --- | --- | --- |
| Current quotes | 189 dated symbol-only observations, latest 27 November 2026 | Verified identity and freshness need an effective-dated instrument master and verified session clock |
| Daily stock history | 9,072 OHLCV rows, 48 observed dates | Complete/adjusted series need calendar and corporate-action lineage |
| Sector analytics | 1,937 historical context buckets | Current verified sector timeliness and exact observation dates |
| Regime research | 155 records including warm-up, 83 scored descriptive records, one preview | Point-in-time feature vintages and matched verification for forward inference |
| Factor scoring | 71,134 research basket rows | Historical eligibility and strict point-in-time source lineage |
| Strategic allocation | 154 research decision records, previews visible separately | Verified finalized model/target/snapshot mapping |
| Portfolio valuation | Dated observations and coverage with unknowns explicit | Zero verified current quotes; identity and session verification |
| Holding health | Descriptive raw observations | Zero verified classifications without sessions, identity and adjustments |
| Portfolio risk | Verified arithmetic guards and descriptive dated exposure where covered | Current risk and execution require verified valuation and sectors |
| Stock comparison | Research explanations and coverage filtering | Zero ranked real alternatives; aligned adjusted evidence and identity |
| Notifications | Actual data-unavailable conditions, in-app evaluation | Zero verified forward opportunities or authenticated delivery history |
| Trade proposals | Fictional eligible sizing and real withheld explanation | Zero real executable targets/quotes; finalized models and evidence |
| Forecast evaluation | Known numerical T+1 optimizer forecast contract | Zero verified realized sleeve pairs |
| Historical factor evaluation | Historical published baseline displayed separately | Zero common verified outer periods |
| Historical stock evaluation | Historical research context only | Zero verified execution paths; constituents, actions and execution series |

The authorized source directory still contains no verified calendar sessions, regime feature records or verified holding-period outcomes. No newly qualified instrument identity evidence was available. The 189 observations remain symbol-only.

## Browser and staging results

Headless Edge with Playwright Core 1.65.1 succeeded using a controlled offline interceptor. The first sandbox launch failed in Edge's Windows process setup. The approved host launch supplied assets and the selected snapshot from local files, and mock auth and account RPC responses from the test. Four browser groups passed.

1. Mobile simulation at 390 px. Visibly fictional data, scenario selectors, feasible modeled switch, no-suitable-alternative case, duplicate suppression, acknowledgement, recovery and recurrence. No data or backend requests.
2. Desktop corrected mode at 1365 px. Home, Market/sector context, Research regime/allocation/factor sections, Stock Inspector OHLCV, Trust, My Plan, Portfolio and Notifications. No unexpected request or console error in this journey and no fictional symbols. Factor history was requested once after opening its section.
3. Tablet failure paths at 820 px. Corrupt snapshot displayed checksum failure, and failed account read displayed Retry account load.
4. Baseline-only startup. Historical baseline was labeled and zero verified corrected periods did not appear as an inferred fallback value.

An administrator using a real authorized account, registration and sign-out persistence, editable forms with actual Supabase, and full responsive or assistive-technology testing remain unverified. The runbook separates the working offline test fixture from actual staged account journeys.

### Authenticated staging checklist

- Provision a separate authorized staging project from a reviewed schema export and two designated test users. Use staging URL and public key in the preview environment only. Verify owner policies and permissions before applying either migration.
- Register/sign in, complete onboarding, reload an existing saved account and switch between test users. Inject a failed load and an interrupted request. Verify no synthesized empty state or cross-user visibility.
- Import CSV with duplicates, invalid and unknown holdings. Verify quantity and weighted cost, risk preference changes, record editing, deletion without phantom cash, and preservation after sign-out/in.
- Generate the expected ineligible real assessment. Where supported by isolated verified fixtures, save a proposal, repeat idempotently and confirm the portfolio has not changed. Check exact snapshot/model and stale version behavior.
- Persist a watchlist. Generate, read and acknowledge inbox entries. Reopen after sign-out. Compare unread counts, version, ownership and immutable evidence.
- Use two concurrent authenticated database sessions and deliberately fail holdings or proposal insertion. Verify rollback, one winning optimistic update, denial of all cross-user reads/writes/acknowledgements and anonymous denial. Capture actual server responses without credentials or private portfolio fields.

### Migration test scope

Docker's local Linux engine was unavailable. The disposable PGlite PostgreSQL engine applied both real migration files to a fictional base schema and owner policy fixture. Three test groups passed, covering atomic replacement, intentional uniqueness failure rollback, stale versions, watchlist normalization, proposal idempotency and item rollback, no recorded holdings mutation, immutable notification history, acknowledgement, two user roles and anonymous denial. The engine test uses serialized sessions. Genuine concurrency, Supabase API RLS behavior, owner policy compatibility and existing production-shaped constraints remain unverified.

## G17 measurements and notification delivery

Same Phase 5 local file methodology and dataset, 30 repeats. Distinct startup request URLs decreased from 38 to 37. The removed startup transfer is the 10,001,718-byte factor basket. Loader median moved from 426.9 to 324.5 ms and p95 from 625.4 to 461.9 ms. Single-process first reads differed with unknown OS file cache. The browser first meaningful marker was collected once per verification and used route interception. Treat it as a smoke-test observation. There is no comparable cold or warm browser latency distribution. Broader data deferral remains a separate optimization.

Monitoring runs in-app after account and selected snapshot readiness, and on manual monitoring refresh. A page reload or reselected snapshot reruns the evaluation. The event lifecycle and read timestamps do not authenticate background delivery. An unattended job requires a trusted authenticated worker, staged owner and version checks, retry and idempotency validation, delivery audit, and an explicitly approved rollout. No scheduler was activated.

## Workflow, security and controlled deployment

The production EOD workflow requires main, serializes runs, stages a copied database, validates refresh scope and snapshot, and publishes the data and pointer in one Git commit. It checks that fetched main still matches the source revision and uses a non-force push. This keeps stale retry or racing writers from replacing a newer remote main. Existing configured schedule/dispatch and the actual Vercel project were reviewed by source or left unverified where remote settings are required. The new feature checks have content-read permission, omit publication steps and request no secrets. The current Vercel file defines SPA routing and still requires verification of static artifact resolution, production branch and preview environment settings in the actual project.

Dependency review identified a direct development-tool concern in Vite and a transitive runtime advisory for `ws`. Phase 6 pins `ws` to the patched compatible 8.21.0 through the existing dependency graph. A clean install and repeat runtime audit found zero advisories. The full audit still reports 21 packages, including 13 high-severity development-tool findings, six moderate and two low. Keep Vite bound to loopback. Review the remaining build and development-tool findings before production. [WebSocket advisory](https://github.com/advisories/GHSA-96hv-2xvq-fx4p).

### Preview procedure for later approval

1. Review the scoped staging inventory and approve an explicit commit/push of the feature branch. Keep main unchanged. Open a draft pull request and require passing read-only checks.
2. In the intended Vercel project, confirm production branch main, create a branch Preview with deployment protection where available, use the feature ref and Vite preset, Node 24, `npm ci`, `npm run build`, and `dist`. Set only authorized staging public Supabase configuration under Preview. Ensure production secrets and any service key are absent.
3. To test the corrected data on a preview, stage an approved immutable snapshot separately for the preview build. The public directory must include `data/snapshot-pointer.json` and its matching generation. Verify hashes and scoped data permissions and host limits first. Desktop-local paths and scratch datasets are not suitable remote build inputs. A branch preview without this input is baseline-only.
4. Inspect Preview deployment origin, route deep links, static JSON and headers, browser errors, actual startup timings and both demo modes. Run the authenticated staging checklist and record the exact preview commit and generation. Do not promote.
5. Production acceptance requires a separate decision after staging migration/rollback, concurrency and cross-user checks pass, security audit findings are triaged, browser QA and artifact serving are verified, and an owner approves deployment and rollback.

### Rollback

Preserve the previous Vercel deployment and immutable generation, database backup and last known good source ref. If a preview fails, stop promotion and repoint the preview to a known-good deployment or rebuild the reviewed prior revision. For a production incident, use the approved rollback for the previous deployment; verify data pointer and manifest independently. If a data-only rollback is needed, publish the previous verified pointer and compatible database through a reviewed, new non-force Git change. Do not delete immutable history. Treat SQL rollback separately. Use a tested forward repair or stage restore from a verified backup only after reviewing account writes since that backup. [Vercel deployment environments](https://vercel.com/docs/deployments/environments) · [Vercel rollback guidance](https://vercel.com/docs/rollback).

### Staging inventory and proposed PR

- Stage reviewed source, tests, lockfile, documentation, two migration candidates, the requested workflow files and `vite.config.mjs` by explicit path after reviewing the prior-phase working tree. Include `research/claim_registry.json` and `research/RESEARCH_DIFFERENTIATION.md`. Vite auto-selects the `.mjs` file in this checkout. The parallel `.ts` configuration remains untouched.
- Exclude untouched committed market artifacts and the production database from staging. Exclude all credentials, `.env` overrides, local databases, generated public directories, npm folders, browser profiles, mock runtime storage, scratch logs and machine-local measurements. The app's `.env.example` contains placeholders.
- Further review applies to approvals for main refresh configuration, live RLS and base table compatibility, dev advisory remediation and hosted preview data.
- Proposed PR title **Integrate evidence-gated dashboard and prepare a controlled preview**. Description **Summarizes corrected snapshot, decision and evaluation paths; records automated, headless and fixture PostgreSQL evidence; separates real observation and fictional simulation; lists staging, data and scientific gates before deployment.**

Phase 6 added `.github/workflows/preview-checks.yml`, `scripts/test_release_browser.mjs`, `scripts/test_release_database.mjs`, `FINAL_DEMO_RUNBOOK.md`, and this report. It updated `.github/workflows/daily-eod-refresh.yml`, `package.json`, `package-lock.json`, `vite.config.mjs`, `scripts/test_snapshot_frontend.mjs`, `src/App.tsx`, `src/components/Layout.tsx`, `src/lib/data.ts`, and `src/pages/FactorPage.tsx`. Other aggregate changes predate Phase 6. The Git-path inventory scan found no known private-key or token marker, unexpected database, log, environment override or binary among 84 candidate paths. This was a local pattern scan, with no remote scanning or staging operation.

## Regression commands and results

Run paths are relative to the feature checkout. For real fixture tests set `PHASE3_REAL_SNAPSHOT` to the resolved `../phase6/site/data` path. Both replay commands are documented in the runbook and use a frozen isolated database and output directory.

| Command or check | Exit code and result |
| --- | --- |
| `../venv/Scripts/python.exe -m unittest discover -s scripts -p 'test_*.py' -v` | 0. 36 passed in 65.707 seconds, including six evaluator tests, prefix invariance and the copied-database dual-replay test. |
| `../venv/Scripts/python.exe scripts/test_dashboard_contracts.py` | 0. 13 of 13. |
| `../venv/Scripts/python.exe -m pip check` | 0. No broken requirements. |
| `node scripts/test_snapshot_frontend.mjs` | 0. Five groups. |
| `npm run test:portfolio` and `npm run test:monitoring` | 0 each. 18 and seven groups, including regenerated real observational mode. |
| `scripts/test_release_browser.mjs`, exact invocation in the runbook | 0. Four host Edge groups after clean install. A single 554 ms intercepted first-meaningful reading is a smoke marker only. |
| `node scripts/test_release_database.mjs ../phase6/postgres/node_modules/@electric-sql/pglite/dist/index.js` | 0. Three PostgreSQL fixture groups. This dependency lived outside the checkout. |
| `npm run typecheck`, `npm run lint`, `npm run build` | 0 each. |
| Vite CLI loopback startup with `DASHBOARD_PUBLIC_DIR` | 0. HTTP 200 for the shell and corrected snapshot pointer at the selected generation. The subprocess was stopped after the check. |
| `npm ci --no-audit` | 0 after stopping an old test Vite process that held the Windows esbuild binary. |
| `npm audit --omit=dev --json --package-lock-only` | 0 after the targeted ws update. |
| `npm audit --json --package-lock-only` | 1. 21 remaining findings in the development dependency graph. |
| `sqlite3` read-only `quick_check` and `integrity_check` | 0, both `ok`. |
| `scripts/run_pipeline.py`, `scripts/run_langgraph_pipeline.py`, snapshot publication and semantic manifest comparison | 0, both generations independently validated; 40 matching semantic artifacts. |
| `git -c core.safecrlf=false diff --check`; `git diff --exit-code -- data_input public/data` | 0 each. Protected baseline SQLite SHA-256 remains `45fa0e9115a204f4b6982566ab084ffb63084ae33d740721e81f3ee398c3235c`. |
| Real staging and GitHub-to-Vercel deployment | Not executed. Requires authorization, staging schema and credentials, and approved preview settings. |

## Engineering and scientific assessment

The offline demo is reviewable with real isolated artifacts and an intercepted account, and fictional simulation is separately runnable without a backend. Hosted preview, authorized staging, migration compatibility and concurrent writer acceptance are pending. The scientific gate remains open with zero verified outer periods, forecast matches, forward-warning opportunities and real replacement ranks. The Phase 6 diff did not modify main, committed market assets, the production SQLite file or any deployed service.
