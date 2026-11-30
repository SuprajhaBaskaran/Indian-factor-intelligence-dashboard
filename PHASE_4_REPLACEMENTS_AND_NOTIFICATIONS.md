# Phase 4 — Stock replacements and early-warning notifications

## Starting state and audit disposition

Work started on `feature/investment-intelligence-v2` at `0691ee7b80abaa37b73f5c808558b4d3da51099b`. The working tree already held uncommitted Phase 1 through Phase 3 changes, including the pipeline, snapshots, frontend and Phase 3 migration. Those changes were retained. Main stayed at the starting commit. The protected SQLite SHA-256 remains `45fa0e9115a204f4b6982566ab084ffb63084ae33d740721e81f3ee398c3235c`.

- **G16** is addressed in the research engine, active stock and portfolio routes, and eligibility-gated reuse of Phase 3 switch sizing. Real rankings and actionable switches remain restricted by evidence.
- **G15** has an in-app inbox, deterministic account evaluation, revisioned history, unread count, filtering, read and acknowledgement. Real account persistence still depends on applying and verifying the migration in authorized staging.
- **G11** uses the Phase 3 verified-health results for monitoring. **G18** gains seven automated test groups. Authenticated UI, database isolation and concurrent-write verification remain open.
- The original audit at lines 102 and 106 assigns unsafe missing-price sizing to **G08** and strategic RETAIN suppressing personal decisions to **G10**. The labels in the Phase 3 repository report were corrected.

## Replacement research

The entry points are explicit comparison, verified deterioration, verified concentration and an eligible finalized target discrepancy exceeding two percentage points of overweight. The universe adapter preserves Nifty 500-only names as discovery entries and keeps the existing modeled stock metadata as a separate input. The comparison checks positive dated quote observations on both sides, compatible identity, equivalent dated windows and every session in each window, matching observation quality and adjustment semantics. Unsupported adjustments, missing quotes or inadequate core features withhold a rank. An industry or broad-sector match is a classification relationship and carries no assertion of direct competition.

| Eligibility | Evidence |
| --- | --- |
| Discovery only | Broader universe metadata. Issuer and coverage evidence may link to research. |
| Observational | Comparable raw observations may be displayed with dates and limitations. Composite ranking is withheld. |
| Research | Equivalent verified observations with checksum-valid distinct security identifiers. Results allow comparison and ranking. |
| Executable | Phase 3 returns a feasible sale and purchase for the exact pair and portfolio version under independent verified finalized targets. |
| Withheld | Required evidence or a review basis is missing. Candidate reason codes specify the failure. |

`replacement-v1` equally weights fractional five-session return, twenty-session return, drawdown and daily twenty-session realized volatility. Improvement is candidate minus holding for returns and drawdown, and holding minus candidate for volatility. Normalize each difference by 0.05, 0.10, 0.10 and 0.02 respectively, clip to [−1, +1], and take the mean. Four comparable verified features are mandatory for ranking. Relative performance is displayed when comparable and stays out of the score. Comparable factor scores can be displayed when dates and sources match. Missing indicators, factor levels, liquidity and covariance are explicit. Ranking sorts descending by score, with symbol ordering for presentation of ties. The top score must be strictly positive and unique to identify a candidate for investigation. The score describes observed evidence and carries no estimated return or probability.

Every pair supplies the holding, candidate, metrics, strengths, weaknesses, unavailable evidence, reason codes, relationship, quote date, snapshot cutoff, model metadata and policy version. The UI exposes matched issuer articles and a side-by-side comparison. The controlled switch path requires an explicit zero finalized target for the source and a positive finalized target for the candidate. It rejects extra orders and requires both a complete exit and a feasible candidate purchase. The Phase 3 output supplies risk caps, quantities, post-holding and post-sector weights, required cash and fees. Proceeds remain unsettled. Verified portfolio covariance, independent factor impact and research-only hypothetical quantities are unavailable in this milestone.

## Monitoring rules

`monitor-v1` consumes the same selected snapshot, the account portfolio version, saved watchlist, verified holding information, selected state changes and replacement evidence. An immutable snapshot ID and valid as-of cutoff are mandatory. A quote/session failure can be monitored even when financial conditions cannot be evaluated.

| Category | Trigger and severity |
| --- | --- |
| HOLDING_DETERIORATION | Verified health is weakening or elevated using Phase 3 thresholds. Review or warning. A verified recovery with twenty-session return above −3% and drawdown above −14% clears it. |
| ELEVATED_VOLATILITY | Verified unannualized daily volatility reaches 3.5%. Review, with clearing below 2.8%. |
| RELATIVE_UNDERPERFORMANCE | Verified aligned price benchmark comparison reaches −6 percentage points. Review, with clearing above −4 points. |
| DRAWDOWN_REVIEW | Verified drawdown reaches −18%. Review, with clearing above −14%. |
| HOLDING_CONCENTRATION | Verified portfolio weight exceeds the chosen holding cap. Warning above cap plus 3 percentage points, otherwise review. Clears below cap minus 0.5 points. |
| SECTOR_CONCENTRATION | Verified sector weight exceeds the chosen sector cap. Warning above cap plus 5 points, otherwise review. Clears below cap minus 1 point. |
| REGIME_CHANGE | Eligible chronological label transition against a prior finalized period. Informational. A preview transition is labeled preliminary. |
| FACTOR_ALIGNMENT_CHANGE | Verified finalized allocation weights differ after rounding to whole percentage points. Informational. |
| ALTERNATIVE_REVIEW | A unique positive verified comparison exists for the matching holding and snapshot. Informational. Candidate identity changes are material. |
| ISSUER_NEWS | Qualified issuer evidence attaches to a tracked verified identity, and publication predates the cutoff. Informational, keyed by article URL. |
| DATA_STALE | Evidence explicitly marks staleness or the verified calendar window expires. Review. Fresh verified evidence clears it. |
| DATA_UNAVAILABLE | Required calendar, target, verified valuation quote or version is unavailable. Review, or warning for partial or unavailable portfolio valuation. |

The severity model also reserves a critical level for a future validated constraint condition. Conditions use category and subject as stable keys. News and point-in-time model transitions add an evidence token. Event identifiers add an occurrence ordinal. An unchanged active condition survives snapshot refreshes, repeated processing and missing data. New events occur on entry, escalation, a changed alternative or recurrence. Explicit clear evidence resolves a condition. Removing a tracked holding or watch symbol can supersede its related conditions. Where sector weights are unavailable, existing sector conditions remain open. Older snapshots and post-cutoff evidence are ignored. There is no reminder schedule. Read and acknowledgement timestamps are separate from active, resolved and superseded status. An acknowledgement also marks the message read.

## Persistence and delivery

The real dashboard evaluates after login once a snapshot and account are available, and on manual refresh. The bell and Command Center and Portfolio summaries link to an inbox with ten-row pages, severity and category filters, read and acknowledge controls, evidence, and a stock and comparison link. Engagement with an alert records its first confirmed in-app delivery timestamp. Opening or merely rendering the list does not infer a delivery timestamp. The app has no background monitoring job or external message channel.

The migration uses one account-owned versioned history document per user. A revision compare-and-swap and row lock protect reads followed by competing updates. Generation writes with a known portfolio version also check the exact portfolio ID and owner. History entries cannot be removed or have their existing evidence rewritten through the RPC. New rows require real-mode markers and unique IDs. The per-user store has owner RLS, with direct client access revoked and owner-checked RPCs as its interface. RPC failures leave the last successfully loaded or written state visible to that owner. Page filtering is client-side over the account’s history. High-volume operation would require separately validated server-side paging and a trusted authenticated job. This browser-generated MVP is not a trusted centralized outcome archive.

The migration was not applied. Staging prerequisites are an authorized disposable Supabase instance, compatible Phase 3 tables and migration, two authenticated test accounts and privileges to exercise RPC access. Verify RLS and role grants, exact portfolio scoping, duplicate suppression under concurrency, rollback, owner session swaps, and preservation of acknowledgements. Docker’s local database engine was unavailable.

## Evaluation contract

Each stored event captures the condition, rule version, threshold/value when applicable, security or portfolio scope, snapshot/model provenance, portfolio version, observation, cutoff, generation, and confirmed in-app delivery if present. All current triggers are descriptive. At deterioration creation, the association to the next 20 eligible sessions and a first adjusted close at least 10% below the trigger close is frozen as a pending outcome. For evaluation, the trigger close and future path require an adjusted series and verified sessions with reliable identity. Use the first qualifying session for lead time measured from actual delivery if available, and separately report generation lead time. Retain false positives, missed events, censored horizons, repeated-condition handling and an eligible at-risk comparison universe. Unavailable horizons cannot be counted as negative events. Phase 5 also needs verified historical outer periods, issuer and corporate-action lineage, model provenance and authenticated event-delivery auditing.

## Demonstrations and verification

The isolated Phase 2B release still has 189 symbol-only quotes, 48 observed daily sessions and no verified current portfolio execution. The `360ONE` check screened up to 40 modeled symbols and produced zero ranked alternatives, no switch and only portfolio and security `DATA_UNAVAILABLE` notices.

The existing `/?simulation=1` route loads separately from account code. Fictional cases cover same-group peers, deterioration, concentration, ties/no suitable alternative, missing quote, unavailable model, review-only and eligible switch. The fictional exit-target checkbox exercises the switch path. Repeatedly refreshing the simulated inbox suppresses duplicate alerts. Acknowledgement is independent from condition resolution. The automated lifecycle exercise also covers escalation, explicit recovery, recurrence and unavailable data.

| Command or check | Result |
| --- | --- |
| `../venv/Scripts/python.exe -m unittest discover -s scripts -p 'test_*.py' -v` | Exit 0, 30 tests. Includes isolated direct and LangGraph replay, semantic manifest parity and chronological prefix invariance. |
| `../venv/Scripts/python.exe scripts/test_dashboard_contracts.py` | Exit 0, 13 contracts. |
| `node scripts/test_snapshot_frontend.mjs` | Exit 0, two groups. |
| `npm run test:portfolio` with `PHASE3_REAL_SNAPSHOT` set to the isolated release | Exit 0, 18 groups including 80 seeded sizing cases. |
| `npm run test:monitoring` with the same snapshot variable | Exit 0, seven groups including real-data restrictions and fictional engine, lifecycle and RPC adapter cases. |
| `../venv/Scripts/python.exe -m pip check` | Exit 0. |
| Read-only SQLite `quick_check` and `integrity_check` on the isolated copy | Both returned `ok`. |
| `npm run typecheck`, `npm run lint`, `npm run build` | Exit 0. |
| `git -c core.safecrlf=false diff --check` and protected data diff | Exit 0. |
| Browser and PostgreSQL | Loopback timed out. The interactive real and fictional comparison, bell, inbox filters, read/acknowledge and navigation flows remain unverified. Local Docker database engine unavailable. |

## Files and status

Added `src/lib/replacement.ts`, `replacementUniverse.ts`, `notifications.ts`, `notificationPersistence.ts`, `useMonitoring.ts`, `src/components/ReplacementPanel.tsx`, `src/pages/NotificationsPage.tsx`, `scripts/test_replacements_notifications.mjs` and `supabase/migrations/202611300002_notification_inbox.sql`. Updated `src/App.tsx`, `src/components/Layout.tsx`, `src/lib/userData.ts`, `src/pages/FinalPortfolioPage.tsx`, `StockInspectorPage.tsx`, `PortfolioSimulationPage.tsx`, `package.json` and the G08/G10 labels in the Phase 3 documentation. The tracked diff against HEAD also contains the pre-existing earlier-phase work.

Main, production data and deployed services stayed unchanged. No commit, push, merge, migration application, scheduled job or deployment occurred. Phase 5 has not started. Suggested commit message is `Add evidence-gated stock comparisons and in-app monitoring`.
