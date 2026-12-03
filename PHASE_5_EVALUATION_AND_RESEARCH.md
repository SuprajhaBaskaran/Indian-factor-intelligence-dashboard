# Phase 5 — Real-data evaluation and research

## Starting state and scope

Branch `feature/investment-intelligence-v2` and main started at `0691ee7b80abaa37b73f5c808558b4d3da51099b`. The feature checkout already contained uncommitted engineering and evaluation work from Phases 1–4. Phase 5 preserves those changes. All generated measurements and experimental reports were written outside the repository and production snapshot paths.

Readiness before Phase 5 was 189 symbol-only quotes, 48 observed sessions and zero verified outer periods. Those execution and scientific gates remain open. Phase 5 independently verifies the selected file digests and establishes a narrower real operating scope for as-retrieved raw observations and descriptive model state diagnostics.

## Evidence inventory and acquisition boundary

The local check covered `work/phase2a/inputs`, the isolated direct/LangGraph snapshot archives, SQLite evidence, existing ingestion/publication code and dashboard sources. The short acquisition investigation then checked exchange metadata and source routes. No newly qualified financial rows were admitted. The Phase 2A verified session file has no sessions. The isolated generation was `66ba5212cf8e4d01acdac77c61cb1432`, cutoff 30 November 2026 at 08:00 IST.

| Source needed | Available evidence | Blocked component |
| --- | --- | --- |
| Effective-dated equity security-master rows and symbol/ISIN change history | 189 symbol-only quotes. NSE lists current equity securities and change files. A present-day file alone does not establish identity across the observation window. | Verified current valuation, adjusted comparisons, ranking, execution |
| Verified exchange-session calendar, including special sessions and closures | 48 observed dates. The team-provided verified session fixture is empty. | Verified coverage and forward-session horizons |
| Per-security corporate-action coverage across 23 September–27 November 2026 | Raw OHLCV and no identity-linked certified action completeness | Adjusted returns, health decisions and comparable future outcomes |
| Same-session benchmark and return definition | Published monthly Nifty 200 series; no matched daily benchmark lineage admitted | Relative strength and matched short-window portfolio metrics |
| Point-in-time factor inputs, sector/industry and finalized eligibility | Historical basket scores, descriptive sector metadata, no independently authenticated current factor/target contract | Stock replacement ranking and execution |
| Verified point-in-time constituents, strategy returns and outcomes | No common outer period | Corrected strategy performance, comparative forecasts and ablations |

Exchange references identify source routes. They do not provide dated coverage inside this run. [NSE securities and change files](https://betanseapi.nseindia.com/static/market-data/securities-available-for-trading) · [NSE cash-market archives](https://betanseapi.nseindia.com/resources/historical-reports-capital-market-daily-monthly-archives) · [NSE index data subscription](https://www.nseindia.com/static/nse-indices/index-data-subscription).

## Independent tracks and actual coverage

| Track | Result |
| --- | --- |
| A. Descriptive regime | 155 artifact months, 72 warm-up exclusions, 83 scored descriptive outputs. Of these, 82 are unverified research and one is a preview. Occupancy counts are Bear/Stress 24, Bull/Expansion 3, High Volatility/Risk-Off 5, Recovery 23, Sideways/Neutral 28. |
| B. Strategy | 0 common verified outer periods. All corrected return, risk, turnover and benchmark-relative statistics unavailable. The original published baseline remains separately labeled. |
| C. Forecast | The artifact is a numerical optimizer T+1 sleeve expected return. It has 0 paired verified sleeve outcomes, leaving forecast errors, directions and comparison to simple forecasts unavailable. |
| D. Health and notifications | 9,072 as-of admissible raw price rows, 189 symbols, 48 observed dates. All 189 have depth for 6, 20 and 21 closes. There are 8,127, 5,481 and 5,292 retrospectively countable raw windows of those lengths, respectively. Zero verified health classifications and zero eligible forward warning opportunities. |
| E. Replacement | Zero verified ranked real alternatives and zero aligned frozen subsequent pairs. Neither net effectiveness nor peer or benchmark advantage is available. |
| F. Constraints | Zero verified current valuation or execution-permitted quotes in this release. Engineering evidence includes Phase 3 seeded sizing and Phase 4 fictional switch tests. |
| G. Reliability | Immutable artifact checks, deterministic evaluation reports, direct/LangGraph semantic replay and frontend contract tests. Authenticated staging and browser validation remain open. |

Research claim registry contains ten claims across the seven tracks. The scope of the supported reliability claim is local replay and input validation. Five claims require longitudinal evaluation, with engineering-only partial support for regimes, portfolio constraints, health and construction.

Across the 189 latest symbol windows, the mean raw changes were −0.65% over five observed intervals and +7.80% over twenty observed intervals. The mean twenty-interval endpoint-to-peak drawdown was −4.30% and the mean unannualized close-to-close volatility estimate was 1.99% per observed interval. These are descriptive sample averages across symbol histories. The JSON includes their extrema and sample dispersion. The missing session, identity and action lineage precludes adjusted returns and health classification.

## Evaluation definitions

The Python CLI reads an immutable local pointer, authenticates the selected manifest against the pointer digest and checks artifact generation, SHA-256 and byte size. An optional independently verified ledger can supply `evaluation_as_of`, separate arrays for strategy, forecast, notifications and replacement, explicit `strategy_expected_periods`, and predeclared `ablation_variants` using the same strategy rows. The optional source file hash is recorded. The CLI exclusively creates a new output outside the code repository. The supplied ledger is an authorized research intake and still requires independent upstream identity, source and completeness verification.

Each row retains signal ID, entity or universe, partition and evidence mode, cutoff, generation time, execution/observation start, horizon, end, availability, provenance, snapshot, configuration, return definition and adjustment basis. The outer ledger preserves pending, rejected and excluded training or inner observations. Chronology requires cutoff at or before generation, then a later outcome start and end. Outcome publication cannot precede the horizon close. A supplied feature clock must be at or before cutoff. An as-of gate excludes future availability; duplicate IDs are rejected. Fictional records enter only explicitly fictional evaluator fixtures.

### Regime diagnostics

Adjacent-month transitions exclude gaps. State run duration is an observed contiguous month count, including edge-truncated runs. Posterior entropy is −Σ p log p in nats. The machine-readable report includes posterior series, occupancy, durations, transition probabilities, membership and entropy summaries, and same-month published Nifty 200 return and volatility where supplied. The preview is excluded from the return/volatility join. These describe the published sample, with no calibrated future direction or causal interpretation. ANOVA and significance are withheld with zero verified forward outcomes. No feature proxies were inserted.

### Strategy and forecasts

Strategy and benchmark rows use identical expected period IDs, contiguous execution boundaries, and a consistent adjustment and return definition. Costs are per-period fractions deducted across comparable variants. The net path uses compounded growth and peak-to-trough drawdown. Monthly annualization uses 12 periods and a zero risk-free rate in the evaluator. It requires at least 12 complete periods, also at least one year for other frequencies. CAGR uses geometric annualization, volatility uses sample standard deviation, Sharpe uses annualized mean divided by annualized volatility, Sortino uses RMS downside relative to zero, and Calmar is CAGR divided by drawdown magnitude. Baseline assumptions such as the earlier 6.5% risk-free rate are retained solely in the originally published baseline. Confidence intervals are withheld. Use time-block resampling on a sufficiently long matched sample before making inference.

Forecast bias is prediction minus realized return, MAE averages absolute errors and RMSE is the square root of mean squared error. Direction is negative, zero or positive, with precision/recall by class and balanced accuracy across supported actual classes. The zero forecast is evaluated on identical rows. Trailing mean comparisons require values frozen before cutoff across that same sample. Heuristic transition and membership outputs are separate from the sleeve regression task.

### Notifications and replacements

Phase 4 triggers remain descriptive. The follow-up hypothesis for deterioration uses the first verified adjusted close at least 10% below trigger close within the next 20 eligible sessions. The intake requires a predeclared population including non-alerts and nonoverlapping security windows. Match each alert identity once, retain rejected overlapping windows in the reason ledger, and report true and false positives/negatives, precision, recall, F1, false alarm rate and alert frequency. Generation and confirmed delivery leads use separate day distributions. Positive lead indicates advance timing, zero is contemporaneous and negative indicates later delivery. Missing delivery produces no delivery lead. Other alert categories retain their descriptive trigger protocol and have no verified future efficacy outcomes in this run.

Freeze the original holding, eligible candidate set, configuration, selected candidate and chronology before comparing. The continuation baseline is the original holding. Compare the candidate's after-cost return, calculated as `(1−switch_cost)×(1+candidate_return)−1`, with that holding. Keep withheld and worse outcomes and verify eligibility at the hypothetical execution time before admission. Peer and broad benchmarks require independently frozen aligned outcomes. Candidate performance is unavailable with zero verified pairs.

### Ablation and sensitivity protocol

Hold inputs, eligible periods, costs and selection protocol fixed. Future matched variants include static equal allocation, regime-only allocation, regime plus one eligible overlay, and ensembles with a single sleeve removed. Repeat the same evidence-removal protocol for health and replacement reviews. Suggested restricted axes for preregistration are three/five mixture components, 60/84 monthly training observations, monthly/quarterly rebalancing, 10/20/40 basis-point cost, plus or minus 20% relative health and alert thresholds, and 15%/25%/35% volatility weight with the remainder evenly split across the three other ranking inputs. Run one axis at a time. Select only inside training/inner validation or report every preregistered setting without optimizing the final holdout. No real financial or health-stability sensitivities were computed without eligible evidence.

## Local performance and G17

Measured on Windows 10.0.26200, Node 24.13.0, Intel i5-1335U, with 30 measured repetitions per operation. The first local loader request took 883.5 ms. The launcher excluded Vite SSR module initialization and did not flush the OS file cache. These numbers represent Node/local files.

| Operation | Median ms | p95 ms |
| --- | ---: | ---: |
| Warm-process dashboard data loader | 426.9 | 625.4 |
| In-memory synchronous SHA-256 of all manifest artifacts | 30.4 | 37.4 |
| Real 10-position portfolio evaluation | 4.7 | 11.9 |
| Real 189-name comparison screen | 74.6 | 84.0 |
| Real 10-position alert generation and transitions | 6.1 | 8.5 |

The loader requested 38 distinct URLs including pointer and manifest. The complete manifest lists 34,221,767 artifact bytes. The dashboard uses one eager `Promise.all` for much of its data. Phase 5 adds the chronological-coverage fetch only when opening Trust. It keeps major loader restructuring for a separately measured Phase 6. Browser latency was unavailable.

## Frontend and research differentiation

Performance and Trust displays the selected snapshot and cutoff, descriptive regime output counts, checksum-verified strategy coverage, forecast coverage and explicit alert, replacement and ablation blockers. The original published figures appear in a separate historical table. This screen does not load the isolated experimental report or fictional observations into the production artifact set.

See the accompanying research differentiation document for the evidence-backed literature and product comparison. It identifies overlapping capabilities and marks unverified competitor cells. The current contribution is local engineering and explainability. Empirical performance claims remain open.

## Phase 6 readiness and manual verification

- Ready for review of route-scoped data loading using the G17 request inventory and browser network timings once available.
- In a local or disposable environment, open Trust on baseline-only, verified zero-coverage, and intentionally rejected coverage snapshots. Confirm the published table remains separately labeled, preview counts are distinct, and unavailable results render as text.
- Recheck existing authenticated Portfolio and notification flows with two staging accounts, including optimistic version conflicts, RLS, rollback, account switches, no production migration changes, and no credentials in outputs.
- Keep scientific gates open until effective-dated security and constituent records, verified complete sessions, action-aware adjusted series, aligned benchmarks, frozen forecast and replacement candidates, non-alert opportunities and audited delivery timestamps are available.
- Freeze permitted data, fixed settings and comparison periods before the first prospective run. The machine-readable registry defines claim-specific criteria.

## Reproduction and files

From the feature checkout, use `../venv/Scripts/python.exe scripts/run_research_evaluation.py ../phase2b/direct-verified-release ../phase5/new_evaluation.json` and `node scripts/benchmark_research_evaluation.mjs ../phase2b/direct-verified-release ../phase5/new_timings.json`. Evaluator output includes the coverage, regime, forecast, warning, replacement, strategy and ablation sections in a single file.

Phase 5 adds `scripts/research_evaluation.py`, `scripts/run_research_evaluation.py`, `scripts/test_research_evaluation.py`, `scripts/benchmark_research_evaluation.mjs`, `research/claim_registry.json`, `research/RESEARCH_DIFFERENTIATION.md` and this report. It updates `src/lib/data.ts`, `src/pages/PerformanceTrustPage.tsx` and `scripts/test_snapshot_frontend.mjs`. This is seven additions and three updates attributable to Phase 5. The aggregate working-tree diff also contains the preserved earlier work.

## Validation results

All successful commands below returned exit code 0 in the feature checkout. The real-data test variable pointed to the locally isolated direct verified release.

| Command | Result |
| --- | --- |
| `../venv/Scripts/python.exe -m unittest discover -s scripts -p 'test_*.py' -v` | All 30 pre-existing regressions in 114.349 seconds. Includes direct and LangGraph replay, 14 quantitative artifact comparisons, semantic manifest parity and prefix invariance. |
| `../venv/Scripts/python.exe scripts/test_pipeline_replay.py -v` | Isolated replay integration passed in 116.799 seconds. One timed run covers both entry points, database copy, contract checks and semantic comparison. |
| `../venv/Scripts/python.exe scripts/test_research_evaluation.py -v` | Six evaluator tests with independently calculated fictional expectations. |
| `../venv/Scripts/python.exe scripts/test_dashboard_contracts.py` | All 13 contracts. |
| `node scripts/test_snapshot_frontend.mjs` | Three groups including on-demand Trust readiness, correct snapshot selection and checksum rejection. |
| `npm run test:portfolio` | All 18 groups including 80 seeded sizing cases and the real-data restriction case. |
| `npm run test:monitoring` | All seven groups, including real zero ranking and only two data-unavailable notices. |
| `../venv/Scripts/python.exe -m pip check` | No broken requirements. |
| SQLite `quick_check` and `integrity_check` via read-only isolated connection | Both `ok`. |
| `npm run typecheck`, `npm run lint`, `npm run build` | Passed. |
| Isolated evaluation CLI, two runs | Identical report SHA-256 `45fe9d4168c0b5b1cf17531ce201b332b75a8a175ea75f0e93aff89d65050185`. |
| `git -c core.safecrlf=false diff --check` and `git diff --exit-code -- data_input public/data` | Passed. Protected SQLite SHA-256 `45fa0e9115a204f4b6982566ab084ffb63084ae33d740721e81f3ee398c3235c`. |
| Local browser and authenticated staging | Loopback Trust-page navigation timed out. Authorized staging was unavailable, so interactive rendering, authenticated persistence and database security remain unverified. |

Suggested commit message is `Add point-in-time research evaluation and coverage reporting`. Main, committed SQLite, public production artifacts and deployed services were protected. No production workflows, account data changes, migration applications, commits, pushes, merges or deployments occurred.
