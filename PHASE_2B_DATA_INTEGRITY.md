# Data integrity and snapshot publication

## Time, observations and quote eligibility

The monthly bucket and actual session date are separate. A bucket such as 2026-11-30 can contain an observation from November 27. The strict freshness check uses an offset-bearing as-of timestamp in Asia/Kolkata. It accepts a verified calendar with source, coverage start and end, sessions, and offset-bearing completion times keyed by session. It never infers a session from the weekday. The reporting states are fresh, delayed, stale, unavailable and verification failed. Three missed listed sessions or fewer are delayed. A failed latest retrieval is surfaced independently of the last successful observation. The historical SQLite stores retrieval time. That time establishes an observed availability bound and cannot establish original exchange publication time.

```powershell
python scripts/verify_data.py --db <isolated-sqlite> --strict --as-of "2026-11-30T08:00:00+05:30"
```

CLI exit codes are 0 fresh, 1 delayed, 2 stale, 3 unavailable, and 4 verification failed. The compatibility flag `--strict` uses the same fail-closed exit semantics. Set `PIPELINE_TRADING_CALENDAR` to a verified calendar to certify expected sessions. The inspected checkout has no such calendar. It reports its observed November 27 session and unavailable calendar verification. Current-month phase remains unverified in that case.

`stock_prices.json` is monthly close and volume. It retains the source bucket and records null for unavailable observation date, open, high, low, and adjusted close. `stock_prices_daily.json` holds validated raw observed OHLCV with session, retrieval bound, source, and identity state. `valuation_quotes.json` carries raw close or null, freshness, availability, identity and reason codes. The known source is symbol-keyed, so verified ISIN and executable order prices are withheld. Stock Inspector displays a monthly close line and a separate observed daily OHLCV table limited to the actual sessions. Baseline monthly data can be inspected through the existing charts. It cannot supply an executable quote.

Sector rows use the SQLite columns `pe`, `pb`, `div_yield`, recorded close, return, volatility, count and source. The exact observation day lacks independent provenance and stays null. The source record date remains separate. Sector cards display the historical source bucket. SQL errors stop generation rather than substituting a successful empty export.

## Staging and publication

Both runners generate the same quantitative artifacts on identical copied SQLite inputs. Stage the database, generated artifacts, and any stable prior finalized history outside the checkout. The Phase 1 guard rejects a replay that would replace finalized rows with previews or different history. A legitimate correction requires a separately reviewed data version and isolated replay.

`snapshot_publication.py` validates required artifacts, shape, cross-artifact dates and availability, close-only semantics, raw quote consistency, and database integrity. It writes an immutable `snapshots/<generation>/` directory, validates the result against its manifest, then atomically replaces `snapshot-pointer.json`. This pointer has the schema version, selected generation, manifest SHA-256 and publication time. A directory lock allows one writer for the target. An interrupted writer can leave an unreachable generation or stale lock, while the old pointer remains usable. An operator can inspect and clear a stale lock after verifying that no writer is active. Generations are retained for readers already pinned to them. There is no retention policy in this phase.

The version-1 manifest records the generation ID, input-data version, database and input hashes, code/build identity, model configuration version, cutoff and generation time. Readiness is per component, with dated coverage, limitations and permitted uses. Artifact inventory records generation, SHA-256, bytes, scope, source date or bucket and evaluation date when known. Carried historical reference artifacts are identified by scope and original content hash. Operational logs/times can differ between runners. Semantic parity excludes those intentionally operational artifacts and publication identities.

The frontend selects the pointer once per load and verifies the manifest and every loaded artifact by checksum and generation. It does not fall back per artifact to a previous generation. The pre-pointer baseline can still load on deployments without a pointer. A failed selection leaves a previously loaded in-memory snapshot unchanged. A failed publish leaves the previously active pointer unchanged. Zero strict outer periods leave historical evaluation unavailable while independently observed market history remains available. Stock execution stays withheld.

## GitHub automation

The weekday native schedule and repository dispatch both remain, along with manual dispatch. The production job only runs for `refs/heads/main` and concurrency serializes it. The job copies the SQLite database, seeds the active finalized decision files, runs retrieval and generation in scratch, runs contracts, and builds a candidate snapshot. A retrieval failure stops the job. `--allow-no-data` is accepted for compatibility and no longer turns a failed attempt into success. Status distinguishes the latest attempt and last successful session. Feature refs skip the production job.

A successful publish stages the generated directory, pointer and matching SQLite in one Git commit. If upstream main moved since checkout, the job fails and the next run regenerates. Push is non-force with no rebase or retry against an incompatible revision. The workflow was validated locally and was not activated for this work.

## News and Phase 3

Issuer evidence uses canonical names, unambiguous aliases, or exact exchange-qualified tickers. A bare ambiguous ticker and a shared alias are explicit ambiguity evidence. Generic crude-oil headlines do not become Oil India issuer news. Punctuation in canonical ticker symbols is retained. Sector, market and unrelated classifications are separate. Source, URL, publication timestamp, matching method and state remain in article records. Article URLs are normalized for deduplication. Frozen articles are reclassified and filtered by cutoff. Historical unverified news remains excluded from quantitative replay. No labeled accuracy study was performed.

Phase 3 sizing entry points are `getObservedQuote`, `getLatestPrice`, `buildTradePlan` and `buildCashDeploymentPlan`. They are used by Trade Plan, My Portfolio, Command Center and Stock Inspector. Phase 2B gates unsupported sizing and keeps missing prices null. Phase 3 still needs verified fresh identity and quote availability at use time, complete valuation of the relevant holdings, reasoned unavailable actions, and fee-aware whole-share sizing. Daily stock health and replacements need independent data and readiness checks. Historical financial acceptance remains open pending authorized verified data.
