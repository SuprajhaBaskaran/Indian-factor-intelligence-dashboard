# Phase 3 — Personalized investment intelligence

## Scope and starting point

Implementation is in `feature/investment-intelligence-v2` at starting HEAD `0691ee7b80abaa37b73f5c808558b4d3da51099b`. The working tree already contained uncommitted Phase 1, 2A and 2B work, including pipeline, artifact-contract and dashboard changes. Those changes were retained. This phase amended the existing React application and prepared a database migration for review. Main, committed market assets and deployed services were outside the write scope.

## Audit disposition

| Gap | Phase 3 disposition | Implementation evidence |
| --- | --- | --- |
| G10 | The strategic RETAIN state is separate from the eligibility of a personalized proposal. Both fresh purchases and existing-position adjustments work with eligible evidence. | `src/lib/product.ts`, `src/lib/portfolioEngine.ts`, `scripts/test_portfolio_frontend.mjs` |
| G09 | Sizing uses settled cash, whole shares, cost estimates, trade minimums and post-trade risk checks. | `src/lib/portfolioEngine.ts`, `src/pages/TradePlanPage.tsx` |
| G08 | Portfolio valuation reports verification, observation date, coverage and unpriced holdings. | `src/lib/portfolioEngine.ts`, `src/pages/FinalPortfolioPage.tsx` |
| G11 | Holding health and review have independent evidence and rules. Unsupported evidence stays unavailable, and deterioration cannot create an order. | `src/lib/holdingHealth.ts`, `src/pages/StockInspectorPage.tsx` |
| G13 | Versioned reads and atomic write contracts implemented. Live-schema compatibility, authenticated isolation and rollback remain staging gates. | `src/lib/userData.ts`, `src/lib/portfolioPersistence.ts`, `supabase/migrations/202611300001_portfolio_transactions.sql` |
| G18 | Engine, adapter, snapshot and simulation regressions added or extended. Route-level browser and authenticated database coverage remain incomplete. | `scripts/test_portfolio_frontend.mjs`, `scripts/test_snapshot_frontend.mjs` |

## Real market evidence

The isolated Phase 2B release supplies 189 symbol-only quotes and 9,072 daily observations spanning 48 observed sessions. Observed dates establish the presence of rows. Session continuity, effective instrument identity, corporate-action treatment and current freshness need their own evidence. The local Phase 2A verified calendar has no admitted session rows. The isolated release lacked the trusted target and current-session contracts needed for personalized proposals.

The real integration check used 360ONE with the observed 27 November 2026 close. It returned `dated_observation`, health `INSUFFICIENT_EVIDENCE` and proposal action `WITHHELD`. The historical scientific acceptance gate remains open.

The current-quote contract requires a positive finite price, authenticated expected session, at-use clock validity, explicit valuation permission, dated identity evidence and a valid matching Indian ISIN where specified. Ambiguous current identity blocks proposal eligibility. Personalized planning also requires explicit execution-planning permission per quote and sector coverage. A verified current session is subject to the authenticated contract's expiry.

## Inputs, valuation and health

- Holdings accept a canonical symbol, positive whole-share quantity, optional positive acquisition price and optional checksum-validated ISIN. The parser accepts text or CSV rows with row errors. Equivalent duplicates consolidate quantities and use weighted acquisition cost only when each input supplies cost. Identity conflicts are rejected. Partial import requires confirmation before replacing the draft. Values can be entered for holdings outside the admitted market universe, where evidence may remain unavailable.
- Recorded cash must be finite and nonnegative. Unknown prices and costs remain null. Valuation reports verified current, dated observation, partial or unavailable. Missing prices withhold the total and weights, while a priced subtotal and coverage can still be shown. Dated weights require aligned sessions and are explicitly descriptive. Portfolio weights divide position value by NAV, which includes recorded cash. Invested weights divide by invested value only.
- Price P&L compares a valid observation to known acquisition cost for the recorded quantity. The result reflects observed price P&L and excludes realized gains and actual trading costs.

| Indicator | Definition |
| --- | --- |
| Five-session return | Last close divided by the close five intervals earlier, minus one. Six closes. |
| Twenty-session return | Last close divided by the close twenty intervals earlier, minus one. Twenty-one closes. |
| Twenty-session volatility | Sample standard deviation of twenty consecutive fractional close-to-close returns. Daily and unannualized. |
| Deviation from moving average | Last close divided by the mean of twenty closes, minus one. |
| Twenty-session drawdown | Last close divided by the maximum close across the twenty-interval window, minus one. |
| Twenty-session relative strength | Stock price return minus price benchmark return, in percentage points, over identical verified sessions. |

Availability, observation count, dated window, source, units and reason accompany each indicator. Missing verified sessions and unsupported corporate actions withhold affected indicators. Raw windows whose continuity or adjustment lineage remains unverified may support descriptive movement only. Factor observations and issuer-specific articles respect the information cutoff and list missing coverage explicitly.

The `health-v1` classification requires verified five- and twenty-session returns and drawdown. Elevated risk applies at twenty-session return of −12% or worse, or drawdown of −18% or worse. Weakening applies at twenty-session return of −5% or worse with a negative five-session return. Healthy requires twenty-session return of at least +3% and nonnegative five-session return. Other verified combinations are stable. Missing required indicators give insufficient evidence. Reviews can report deterioration or personal concentration separately from strategic stance and proposed actions.

## Personalized methodology

The engine uses the exact finalized snapshot, model run, configuration version and cutoff. Portfolio evaluations carry the portfolio version, quote dates, date generated, policy version and reason codes. Preview, missing provenance, unavailable data, forbidden execution quotes and unresolved sectors withhold proposals. RETAIN remains a strategy stance. Existing holdings can receive independent reviews in that state.

| Preference | Per holding | Per sector | Minimum settled cash reserve |
| --- | ---: | ---: | ---: |
| Conservative | 3.5% | 20% | 15% |
| Moderate | 4.5% | 25% | 10% |
| Aggressive | 5% | 30% | 5% |

The rule version is `portfolio-v1`. Holding and sector limits apply to post-trade NAV after modeled charges. The reserve is based on starting NAV. Desired quantities are floored to whole shares after applying holding limits. The proposed delta compares that quantity with recorded shares. Feasible buys are allocated by greatest positive drift, then target weight, then symbol as a deterministic tie-break. Purchase size is reduced by remaining cash, reserve, charges and risk limits. Fresh-capital mode uses the same path with its buy-only restriction. Sales cannot exceed recorded shares. Sale charges consume settled funds and projected proceeds remain separate until settlement. A portfolio that cannot satisfy post-trade limits with the allowed orders withholds the plan.

Prices and cash are converted to integer paisa. Friction defaults to 20 basis points for fees and zero for slippage. Each order's estimated charge rounds up to one paisa, and the default ₹1,000 minimum gross trade is checked after share rounding. Gross buys, gross sales, charges, projected net change and settled cash are available separately. These are configurable planning assumptions. Broker-specific tariffs, statutory components and actual fill slippage have no validation here.

## Application and persistence

- `src/App.tsx` waits for a successful portfolio and preference read before deciding whether onboarding is needed. A failed read exposes retry. Old schemas may return a display-only legacy read with null version when the RPC itself is absent. Other failures reject the read.
- `CommandCenterPage.tsx` and `FinalPortfolioPage.tsx` use the shared valuation, review and proposal states. `StockInspectorPage.tsx` surfaces the shared evidence and distinguishes an unavailable personalized assessment.
- `TradePlanPage.tsx` uses the same engine for fresh capital and existing holdings, displays desired, proposed and feasible quantities, and rechecks proposal eligibility when exporting. Removing a recorded holding does not credit cash. Saving a proposal does not change cash or holdings. Recording fills requires explicitly saving the resulting holdings and cash.
- `read_portfolio_v3` returns a versioned portfolio. `replace_portfolio_v3` locks the owned portfolio and replaces cash and holdings together after an optimistic version check. `replace_watchlist_v3` performs a validated transactional replacement. `save_trade_plan_v3` checks ownership, version, model mapping, holdings, quote date and proposal idempotency before inserting the header and items in one transaction.
- The migration assumes compatible existing PostgreSQL/Supabase tables, UUID relationships, action/status constraints that admit personalized drafts, authenticated grants and owner RLS policies. Before applying it in an authorized test environment, inspect existing schema, duplicates that would affect unique indexes and current constraints. A trusted publisher must populate exact run-to-generation mappings. Validate transaction rollback, two concurrent writers, retries and cross-user access with two isolated authenticated users. The migration was reviewed from source only. The local Docker database engine was unavailable and no authenticated staging validation occurred.

## Fictional demonstration

Open `/?simulation=1` when running the local app. The dedicated module loads before the regular app, has fictional SIM-prefixed identities and provides no persistence or export. It covers an existing investor, fresh capital, deterioration, concentration, missing quote, unavailable model, insufficient cash and a feasible plan.

| Fictional case | Orders | Result |
| --- | ---: | --- |
| Existing investor | 6 | Includes reduction and buys, with ₹76,857.60 estimated settled cash remaining. |
| Fresh capital and feasible plan | 6 each | Buy-only outcomes, with ₹73,757.60 estimated settled cash remaining. |
| Deterioration | 6 | Independent review alongside orders driven by the target and portfolio inputs. |
| Sector concentration | 0 | Portfolio-wide constraints preclude the plan. |
| Missing quote | 0 | Valuation unavailable and proposal withheld. |
| Unavailable model | 0 | Verified fixture valuation with proposal withheld. |
| Insufficient cash | 0 | No order fits the reserve, minimum size and costs. |

## Files and next-phase handoff

The change adds the holdings validator, health engine, decision engine, RPC adapter and simulation in `src/lib`, the simulation page, the SQL migration, the portfolio regression script and this report. It updates the app entry points, data and product adapters, user-data hook, shared types, four dashboard pages, existing snapshot tests and package scripts. The protected market-asset paths and main ref showed no diff or ref movement.

A later phase needs an authorized effective-dated NSE instrument master, verified session calendar with a freshness validity window, split/dividend treatment, aligned stock and benchmark series, explicit as-of factor and issuer evidence and a trusted finalized generation-to-model mapping. A validated account schema, isolated authenticated concurrency tests and real evaluation data remain prerequisites for widening availability.

## Verification results

| Command or check | Result |
| --- | --- |
| `python -m unittest discover -s scripts -p 'test_*.py' -v` | Exit 0, all 30 regression tests. Includes copied-database direct and LangGraph replay, semantic manifest equality, and chronology and prefix invariance. |
| `../venv/Scripts/python.exe scripts/test_dashboard_contracts.py` | Exit 0, 13 of 13. |
| `node scripts/test_snapshot_frontend.mjs` | Exit 0, two groups. |
| `npm run test:portfolio` with `PHASE3_REAL_SNAPSHOT` pointing at the isolated Phase 2B release | Exit 0, 18 groups, including 80 seeded sizing cases, all eight fictional scenarios, and the real observational case. The failed account read and legacy version behavior are tested at the RPC adapter. |
| `../venv/Scripts/python.exe -m pip check` | Exit 0, no broken requirements. The unrelated global Python environment reported an OpenCV/NumPy conflict. |
| SQLite `quick_check` and `integrity_check` on the read-only isolated database | Both returned `ok`. |
| `npm run typecheck`, `npm run lint`, `npm run build` | Each exited 0. |
| `git diff --check` and protected data diff | Exit 0. Main still points to the starting commit. |
| Local browser | Loopback timed out. Full interactive route and onboarding checks remain unverified. |
| PostgreSQL and Supabase | Local Docker engine unavailable. Migration execution, authenticated reads and writes, rollback and cross-user access remain unverified. |

Suggested commit message for review is `Add evidence-gated personalized portfolio decisions`.
