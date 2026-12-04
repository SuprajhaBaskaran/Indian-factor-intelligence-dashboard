/**
 * Plain-language text for the engine's internal reason codes. The engine keeps
 * stable machine codes for tests and audit; users should never see them.
 */
const reasonText: Record<string, string> = {
  INVALID_PORTFOLIO_INPUT: "Some of the amounts or holdings entered are not valid yet",
  PREVIEW_TARGETS_INELIGIBLE: "This month's model picks are a research preview, so exact personal orders are not issued yet. The illustrative plan on this page still lists stocks, share counts and prices",
  VERIFIED_TARGETS_UNAVAILABLE: "This month's verified model picks are not published yet",
  REQUIRED_EXECUTION_QUOTES_OR_SECTORS_UNAVAILABLE: "Live prices or sector details are missing for some stocks",
  EXECUTION_PERMISSION_UNAVAILABLE: "Personalised order sizing is switched off for this account",
  NO_VERIFIED_POSITIVE_PORTFOLIO_VALUE: "Add an amount to invest or your holdings to size a plan",
  NO_FEASIBLE_PLAN_WITHIN_POST_TRADE_LIMITS: "No trade fits inside your risk limits at these prices",
  MARKET_BUYS_PAUSED: "New buys are paused while the market is under stress",
  PERSONAL_CONCENTRATION_LIMIT: "This would put too much of your money in one stock or sector",
  RESERVE_COST_CONCENTRATION_OR_MINIMUM_RESTRICTION: "The cash reserve, costs, concentration limit or minimum order size rules this out",
  QUOTE_EVIDENCE_UNAVAILABLE: "No recent price is available",
  NO_OBSERVED_RAW_QUOTE: "No recent price is available",
  MISSING_VERIFIED_SESSION: "A recent trading session is missing for this stock",
  SIMULATED_MISSING_QUOTE: "Price missing in this example",
  UNSUPPORTED_CORPORATE_ACTION: "A split, bonus or other corporate action needs checking first",
  AMBIGUOUS_SECURITY_IDENTITY: "This symbol matches more than one company",
  INVALID_OR_UNSUPPORTED_EQUITY_SYMBOL: "This symbol is not a tracked NSE stock",
  INVALID_OR_DUPLICATE_CLOSE: "The price history for this stock has gaps or duplicates",
  INVALID_WHOLE_SHARE_QUANTITY: "Quantities must be whole shares",
  INVALID_AVERAGE_COST: "The average buy price is not valid",
  EXECUTABLE_SWITCH_NOT_SUPPORTED: "Switching directly between two stocks is not supported yet",
  VERIFIED_FACTOR_EVIDENCE_UNAVAILABLE: "Model scores for this stock are not available",
  VERIFIED_HEALTH_COVERAGE_INCOMPLETE: "Not enough data to check this stock's health",
  VERIFIED_LOSS_OR_DRAWDOWN_LIMIT: "The stock has fallen past its loss limit",
  VERIFIED_WEAK_SHORT_AND_MEDIUM_MOVEMENT: "Weak price trend over the last few weeks",
  VERIFIED_POSITIVE_SHORT_AND_MEDIUM_MOVEMENT: "Positive price trend over the last few weeks",
  POSITIVE_5_SESSION_MOVEMENT: "Up over the last 5 sessions",
  NO_HEALTH_THRESHOLD_CROSSED: "No warning signs",
  NO_REVIEW_REQUIRED: "Nothing to review",
  REVIEW_OR_MANUAL_REQUEST_REQUIRED: "Needs a manual review",
  DATED_HOLDING_CONCENTRATION: "Large single-stock position",
  DATED_SECTOR_CONCENTRATION: "Large sector position",
  DATED_OBSERVATIONAL_CONCENTRATION: "Large position",
  FACTOR_ALIGNMENT_CHANGE: "The model's view of this stock changed",
  SESSION_OR_ACTION_LINEAGE_UNVERIFIED: "Recent price history could not be confirmed",
  SNAPSHOT_CUTOFF_UNAVAILABLE: "The data date is unknown",
  NO_VERIFIED_ISSUER_ARTICLES_AT_CUTOFF: "No recent company news",
  COMPARABLE_CORE_COVERAGE_INSUFFICIENT: "Not enough comparable data",
  ALIGNED_VERIFIED_BENCHMARK_UNAVAILABLE: "Benchmark data is not available for the same dates",
  ADJUSTMENT_SEMANTICS_INCOMPATIBLE: "Price adjustments do not line up",
};

const CODE = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+){1,}\b/g;

/** Turn one code into a sentence: known codes get curated text, others are de-shouted. */
export function reasonLabel(code: string): string {
  const known = reasonText[code];
  if (known) return known;
  const words = code.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Replace every code inside a piece of text, and drop duplicates in " · " lists. */
export function humanizeReasons(text: string): string {
  const replaced = text.replace(CODE, (code) => reasonLabel(code));
  return [...new Set(replaced.split(" · ").map((s) => s.trim()).filter(Boolean))].join(" · ");
}

export const humanizeReasonList = (codes: readonly string[]) => [...new Set(codes.map(reasonLabel))];
