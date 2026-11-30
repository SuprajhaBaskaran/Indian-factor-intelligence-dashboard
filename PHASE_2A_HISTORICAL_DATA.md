# Historical readiness and isolated replay

Phase 2A stages raw observations and prepares the dated input files consumed by Phase 1. The published snapshot remains a baseline. The 189-symbol live model, 338-ISIN reported historical union, and Nifty 500 discovery list represent different populations.

## Stage authorized inputs

From the feature checkout, first copy `data_input/processed_financial_data.sqlite` to a scratch directory outside the checkout. The importer requires an explicit source, input, date range, and scope. For example:

```powershell
python scripts/historical_ingestion.py --source repository-sqlite --input data_input/processed_financial_data.sqlite --start 2014-01-01 --end 2026-11-27 --scope live-model --audit-only
python scripts/historical_ingestion.py --source repository-sqlite --input data_input/processed_financial_data.sqlite --start 2014-01-01 --end 2026-11-27 --scope live-model --destination ../phase2a/enriched.sqlite
python scripts/historical_readiness.py --database ../phase2a/enriched.sqlite --output ../../outputs --replay-output ../phase2a/inputs --as-of "2026-11-30T08:00:00+05:30"
```

The second import of an identical batch returns `already_ingested`. Batch transactions and checksums support resumption across separate authorized files. Conflicting observations require a new reviewed data version in a separate copy. This is offline ingestion. There is no automated downloader or network retry path. Use a permitted provider delivery channel for acquisition. NSE public website terms restrict automated collection and copying, and the permission and full archive required here were unavailable.

For externally acquired observations use `--source authorized-eq-csv --scope manifest-isin --evidence evidence.json`. Normalize accredited provider records to columns `session,isin,symbol,series,open,high,low,close,volume,available_at`. The evidence JSON gives `source`, `usage_basis`, the CSV `sha256`, verified `sessions`, scoped `security_ids`, and `identity_mappings` with `symbol,isin,start,end`. Keep the original files and mapping evidence alongside the provider manifest. The importer rejects duplicate keys, conflicting rows, invalid identities and OHLCV, invented session dates, and non-EQ series in the selected scope. Repository SQLite ingestion preserves raw prices under a separate symbol-only identity namespace. Its `fetched_at` timestamps establish retrievability by that time and do not establish original publication vintages.

## Produce verified holding-period inputs

`historical_readiness.py --bundle authorized-bundle.json` accepts the following reviewed inputs:

- `usage_basis` and `calendar` with `source`, `first_complete_month`, and the complete `sessions` series, including exceptional trading sessions and scheduled future sessions through the required exit. Attest the calendar against exchange records and circulars. No weekday session generation is performed.
- `benchmark` rows for the Nifty 200 price index with `index,definition,session,open,high,low,close,available_at,source`. Use the price index, with `definition` set to `price_index`. The tool stages accepted observations in the isolated copy and gives the Phase 1 gate a list of timely verified observation sessions.
- `signals` with `signal_month`, `signal_date`, `membership`, and four `baskets` keyed by `momentum,value,quality,low_volatility`. Membership declares `index,basis,complete,isin,effective_from,effective_through,available_at,source` with basis `historical_as_of`. Each basket declares the eligible `isin` list, `available_at`, and `lineage`. Retain the upstream score, point-in-time inputs, and selection evidence. The importer validates timing and membership and relies on independently attested lineage for scores and source completeness.
- `action_coverage` rows with `isin,source,complete,start,end,available_at` and `actions`, where each event specifies `ex_date,kind,from_isin,to_isin,share_factor,available_at`. Only documented splits, bonuses, and consolidations can change the share count. Cash dividends are excluded from the price return. Unsupported rights, merger or demerger events, ambiguous lineage, and uncovered intervals withhold the observation.

A future scheduled execution date becomes a realized outcome only when the holding period has ended and both endpoint observations and action lineage are available. Security returns use raw entry and exit opens plus documented share multipliers. Raw valuation quotes remain unadjusted. The four sleeves use equal weights within their frozen baskets. The universe benchmark uses the complete dated constituent set and computes traded weight against drifted prior weights only across consecutive observed periods. The first or post-gap universe observation has no turnover and is ineligible for the four-strategy common comparison. The Phase 1 evaluator uses 20 bps per side on the appropriate observed sleeve or index turnover, excludes constituent execution costs inside factor sleeves, and withholds continuous-path results across gaps.

Use `PIPELINE_INPUT_DB`, `PIPELINE_OUTPUT_DIR`, `PIPELINE_AS_OF`, `PIPELINE_NO_NEWS=1`, `PIPELINE_TRADING_CALENDAR`, `PIPELINE_VERIFIED_REGIME_FEATURES`, and `PIPELINE_VERIFIED_OUTCOMES` for both pipeline entry points. Use a fresh output directory for each data version. The readiness tool writes empty verified inputs when evidence is missing, and emits a separate per-period audit and component readiness assessment. Re-run both runners and compare their semantic data artifacts. Use `python -m unittest discover -s scripts -p "test_*.py" -v` with the pinned repository test copy.

## Deferred

The repository has no authorized raw historical archive, complete historical constituent and publication records, complete corporate-action coverage, or official benchmark history sufficient for strict evaluation. Do not substitute aggregate legacy backtests, current constituent lists, Yahoo fallback data, or a settlement-holiday calendar. Phase 2B still owns the sector-export column mismatch, freshness/preview semantics in the publication path, and atomic snapshot publication.
