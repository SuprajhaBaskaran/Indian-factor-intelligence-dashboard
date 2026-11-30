# Phase 1 chronology and replay

## Monthly decision contract

All market dates use Asia/Kolkata (UTC+05:30). A month key identifies a signal bucket. A dated observation becomes usable when its source reports it as available. A date-only availability field is treated conservatively as end of day. An undated or timezone-naive availability timestamp is ineligible.

| Field | Meaning |
| --- | --- |
| `observation_date` | Observed index session. For a preview, this is the latest observed session in that bucket when available. |
| `available_at` | Verified publication or input availability timestamp. Fundamentals use `available_date` and RSS records use `published_at`. |
| `information_cutoff` | End of the verified last eligible session in a finalized month. A preview uses its captured as-of timestamp. An unverified bucket uses its calendar bound for research only. |
| `signal_date`, `signal_month` | Verified final session date and its monthly bucket. Unverified rows and previews have a null signal date. |
| `decision_generated_at` | Actual run clock in `decision_run_timing.json`, alongside the frozen information as-of. Historical rows are simulated at their own signal cutoffs. |
| `execution_date` | First verified eligible session of the next month. Execution is strictly after the cutoff. A historical simulation can be generated after this date. |
| `return_end_date` | The following decision's execution session. The holding period starts at the first execution open and ends at the following execution open. |
| `outcome_available_at` | Source timestamp at or after the holding-period end. An observation enters estimation or tuning only after this timestamp and before the relevant decision. |
| `decision_status` | `finalized` verifies signal and execution timing, `preview` is provisional, and `unverified` is research only. Finalized timing alone confers no stock execution eligibility. |

Previews have their own JSON file. A runner refuses to replace an existing finalized allocation or decision with revised or missing history. Intentional re-evaluation starts in a fresh output directory. They can carry publication-cutoff-filtered news context and the dashboard suppresses executable stock actions for Phase 1 records. Legacy committed artifacts keep their original format and identify the baseline. Calendar-close factor exports and historical stored news remain research context. They cannot enter strict parameter selection or validation. Stock-level timing and corporate-action lineage are still needed before enabling executable stock recommendations.

## Estimation and selection

Each GMM fit uses only earlier rows. Features must vary and be observed at least twice with sufficient training coverage. Forward fill requires a past observed value. Incomplete leading rows are withheld. Scaling uses training rows and is then applied to the held-out row. Alignment uses matching historical row indices, including the first scored observation. Economic names are fixed from the first eligible fit using return and volatility characteristics. An unsupported name receives no probability field. The full stable posterior remains normalized. Membership, classification, heuristic transition risk, and future-return forecasts are separate outputs.

The strict optimizer uses only complete, verified, already available holding-period returns. The fallback holds equal sleeve weights while fewer than 12 such observations are available and leaves expected return and risk unavailable. After that, fixed predeclared parameters can use the expanding chronology. For the first outer signal with 12 eligible inner validation decisions, each inner decision estimates from its own historical prefix, uses the same review gate, and incurs 20 bps per side on sleeve turnover. The selected parameters freeze for all later outer decisions. Ties use the predeclared order. GMM regime classification is fitted. Persistence, jump/stress and bounded recent-return sleeves are deterministic heuristics. Their existing JSON keys remain for compatibility.

Exploratory ANOVA uses verified Nifty 200 outcomes aligned by signal ID and lives in a separate artifact. It assumes independent observations with equal variance. The strict outer comparison requires all four strategy outcomes on the same dates. The equal-weight universe supplies its turnover. Continuous path metrics are withheld across gaps. Sleeve turnover costs cover reallocations within the evaluation and exclude underlying constituent trading costs and initial capital deployment. Stock-level and corporate-action work belongs to the later data phase.

## Frozen inputs

- `PIPELINE_INPUT_DB` points to a copied processed SQLite. Both runners open it read-only. Use the same frozen copy for both entry points.
- `PIPELINE_OUTPUT_DIR` redirects JSON, CSV and reports to scratch. The default layout remains unchanged.
- `PIPELINE_AS_OF` is an offset-bearing ISO 8601 timestamp. A frozen run also disables Groq.
- Set `PIPELINE_NO_NEWS=1` for a no-news model run, or set `NEWS_REPLAY=1` with `PIPELINE_NEWS_SNAPSHOT` pointing to a frozen object containing an `articles` array. Missing or invalid required replay input fails closed. Historical stored news can appear as labeled display context.
- `PIPELINE_TRADING_CALENDAR` is an optional JSON object with a `first_complete_month` and ordered ISO session dates in `sessions`. Supply a verified continuous exchange calendar through at least the next execution session. The loader also requires a month-end index observation recorded as fetched by its signal cutoff to finalize that month.
- `PIPELINE_VERIFIED_REGIME_FEATURES` is an optional JSON array of frozen feature rows keyed by `month`, with `observation_date`, `available_at`, and verified named market features. Include only market features whose dependencies are available at the cutoff. The committed legacy regime table has no verified vintages and is classified as research. Unverified macro release dates are excluded from the strict model.
- `PIPELINE_VERIFIED_OUTCOMES` is an optional JSON array with `signal_month`, `execution_date`, `return_end_date`, `outcome_available_at`, four `*_return` factor fields, `nifty_200_return`, `universe_equal_weight_return`, and `universe_equal_weight_turnover`. Inputs must be sourced and verified independently. The loader checks temporal alignment and numeric bounds. Missing, late, or misaligned outcomes cannot be used. The committed close proxies are ineligible.

Run `python -m unittest discover -s scripts -p "test_*.py"` to exercise the new unit and integration tests, and `python scripts/test_dashboard_contracts.py` for the original artifact suite. The integration test copies the committed database into a temporary directory and compares quantitative output from both runners without invoking refresh or using credentials. It cannot reproduce the original executable-stock backtest because the underlying raw historical and corporate-action inputs are absent.
