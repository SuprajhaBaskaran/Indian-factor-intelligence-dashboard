# Research differentiation

The codebase combines a walk-forward Gaussian mixture model for Indian market states, factor allocation diagnostics, portfolio and evidence gates, and an in-app holding review and replacement workflow. The engineering validation covers reproducibility and synthetic constraint handling. The real corrected strategy, alert and replacement outcome tracks remain open.

| Dimension | Dashboard implementation | Portfolio Visualizer documented scope | Morningstar documented scope |
| --- | --- | --- | --- |
| Regime and dynamic allocation | Causal state labels and regime-conditioned factor research | Tactical/dynamic backtest and timing models documented. Equivalent regime inference unverified. | Equivalent regime inference and timing unverified. |
| Factor investing | Momentum, value, quality and low-volatility sleeves, with provenance gates | Factor regression and factor exposure and attribution tools documented. Sleeve construction equivalence unverified. | Equivalent sleeve construction unverified. |
| Portfolio analysis | Recorded holdings, weight and concentration, explicit cash and evidence constraints | Portfolio backtest, exposure, volatility and portfolio optimization documented. Equivalent account and cash workflow unverified. | X-Ray describes portfolio-wide analysis and benchmarking across holdings. |
| Holding review and replacement | Aligned indicators, discovery/research/execution eligibility, comparative differences | Equivalent per-holding monitoring and replacement workflow unverified. | Equivalent per-holding monitoring and replacement workflow unverified. |
| Notifications | Descriptive triggers, timestamps, lifecycle and a prospective evaluation contract | Equivalent alert triggers, provenance and evaluation contract unverified. | Equivalent alert triggers, provenance and evaluation contract unverified. |
| Point-in-time evidence and transparency | Immutable snapshots, as-of and eligibility ledgers, verified execution gates, reproducible isolated artifacts | Backtest and factor tools documented. Equivalent archive and audit behavior unverified. | Benchmarking documented. Equivalent archive and audit behavior unverified. |

Public product documentation supports the stated capabilities. Unverified cells mark the limits of this survey. Sources are [Portfolio Visualizer’s tools](https://www.portfoliovisualizer.com/analysis), [its documentation](https://www.portfoliovisualizer.com/faq), and [Morningstar's X-Ray help indexed excerpt](https://www.morningstar.com/help-center/portfolio/xray). Full Morningstar page retrieval returned HTTP 403.

Hamilton provides a primary reference for regime switching in economic time series. The dashboard implements a different Gaussian mixture approach. Fama and French demonstrate a multifactor approach to common return variation. Their factors and study do not establish effectiveness for these locally constructed Indian sleeves. [Hamilton, Econometrica (1989)](https://doi.org/10.2307/1912559) · [Fama and French, Journal of Financial Economics (1993)](https://doi.org/10.1016/0304-405X%2893%2990023-5).

The contribution to present today is the combination of local explainability and evidence-aware engineering, together with explicit evaluation coverage. The empirical contributions to test are net allocation effectiveness, predictive and delivery lead time, and net held-versus-replacement outcomes. A larger survey or retrospective vendor feature audit would be needed for a novelty claim.
