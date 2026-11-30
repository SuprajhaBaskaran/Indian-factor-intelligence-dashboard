export interface PriceObservation { session_date: string; close: number; source?: string }

export interface HistoryEvidence {
  closes: readonly PriceObservation[];
  verifiedSessions?: readonly string[];
  adjustment?: "verified_adjusted" | "verified_no_actions" | "unsupported";
  benchmark?: readonly PriceObservation[];
  benchmarkDefinition?: "price_return";
  issuerEvidence?: readonly { url: string; publishedAt: string; title: string }[];
  factorEvidence?: readonly { factor: string; score: number; observedAt: string; source: string }[];
}

export function indiaDate(value: string) {
  const stamp=Date.parse(value);
  return Number.isFinite(stamp) ? new Date(stamp+19_800_000).toISOString().slice(0,10) : "";
}

interface Indicator {
  key:string; definition:string; units:string; window:(string|null)[];
  observationCount:number; source:string; value:number|null;
  quality:"unavailable"|"verified"|"descriptive_only";
  availability:"available"|"unavailable"; reason:string|null;
}

export const healthRules = {
  version: "health-v1", weakening: -0.05, elevated: -0.12, drawdown: -0.18, healthy: 0.03,
};

export function assessHoldingHealth(history: HistoryEvidence, cutoff: string, rules = healthRules) {
  const latestDay = indiaDate(cutoff);
  const closes = history.closes.filter((row) => row.session_date <= latestDay).sort((a,b) => a.session_date.localeCompare(b.session_date));
  const supported = history.adjustment === "verified_adjusted" || history.adjustment === "verified_no_actions";
  const indicators: Indicator[] = [];
  const windows = [
    ["return5", 6, "Endpoint price movement across 5 observed intervals", "fraction"],
    ["return20", 21, "Endpoint price movement across 20 observed intervals", "fraction"],
    ["volatility20", 21, "Sample standard deviation of 20 sequential returns, unannualized", "fraction per interval"],
    ["movingAverage20", 20, "Latest close relative to the mean of 20 observed closes", "fraction"],
    ["drawdown20", 21, "Latest close relative to the highest of 21 observed closes", "fraction"],
    ["relativeStrength20", 21, "Stock price return minus aligned benchmark price return", "percentage points"],
  ] as const;
  for (const [key, required, definition, units] of windows) {
    const rows = closes.slice(-required);
    const dates = rows.map((row) => row.session_date);
    const window = [dates[0] ?? null, dates.at(-1) ?? null];
    const verified = history.verifiedSessions?.filter((date) => date >= dates[0] && date <= dates[dates.length - 1]);
    const contiguous = Boolean(verified && verified.length === dates.length && verified.every((date,i) => date === dates[i]));
    const source = [...new Set(rows.map((row) => row.source ?? "observed EOD close"))].join(", ");
    let reason = rows.length < required ? "INSUFFICIENT_OBSERVATIONS"
      : new Set(dates).size !== dates.length || rows.some((row) => !Number.isFinite(row.close) || row.close <= 0)
        ? "INVALID_OR_DUPLICATE_CLOSE"
        : history.verifiedSessions && !contiguous ? "MISSING_VERIFIED_SESSION"
        : history.adjustment === "unsupported" ? "UNSUPPORTED_CORPORATE_ACTION" : null;
    let value: number | null = null;
    if (!reason) {
      const prices = rows.map((row) => row.close);
      const last = prices[prices.length - 1];
      const observedReturn = last / prices[0] - 1;
      if (key === "return5" || key === "return20") value = observedReturn;
      if (key === "movingAverage20") value = last / (prices.reduce((a,b) => a+b, 0) / prices.length) - 1;
      if (key === "drawdown20") value = last / Math.max(...prices) - 1;
      if (key === "volatility20") {
        const returns = prices.slice(1).map((price, i) => price / prices[i] - 1);
        const mean = returns.reduce((a,b) => a+b, 0) / returns.length;
        value = Math.sqrt(returns.reduce((sum,x) => sum + (x-mean)**2, 0) / (returns.length-1));
      }
      if (key === "relativeStrength20") {
        const benchmark = history.benchmark?.filter((row) => row.session_date >= dates[0] && row.session_date <= dates[dates.length-1])
          .sort((a,b) => a.session_date.localeCompare(b.session_date));
        if (!supported || !contiguous || history.benchmarkDefinition !== "price_return" ||
            !benchmark || benchmark.length !== dates.length || benchmark.some((r,i) => r.session_date !== dates[i] || !(r.close > 0) || !Number.isFinite(r.close))) {
          reason = "ALIGNED_VERIFIED_BENCHMARK_UNAVAILABLE";
        } else value = 100 * (observedReturn - (benchmark[benchmark.length-1].close / benchmark[0].close - 1));
      }
    }
    indicators.push({key, definition, units, window, observationCount: rows.length, source, value,
      quality: value === null ? "unavailable" : contiguous && supported ? "verified" : "descriptive_only",
      availability: value === null ? "unavailable" : "available",
      reason: reason ?? (contiguous && supported ? null : "SESSION_OR_ACTION_LINEAGE_UNVERIFIED")});
  }
  const verifiedValue = (key: string) => indicators.find((row) => row.key === key && row.quality === "verified")?.value ?? null;
  const ret = verifiedValue("return20"), drawdown = verifiedValue("drawdown20"), momentum = verifiedValue("return5");
  const status = ret === null || drawdown === null || momentum === null ? "INSUFFICIENT_EVIDENCE"
    : ret <= rules.elevated || drawdown <= rules.drawdown ? "ELEVATED_RISK"
    : ret <= rules.weakening && momentum < 0 ? "WEAKENING"
    : ret >= rules.healthy && momentum >= 0 ? "HEALTHY" : "STABLE";
  const reasonCodes = {INSUFFICIENT_EVIDENCE:"VERIFIED_HEALTH_COVERAGE_INCOMPLETE", ELEVATED_RISK:"VERIFIED_LOSS_OR_DRAWDOWN_LIMIT",
    WEAKENING:"VERIFIED_WEAK_SHORT_AND_MEDIUM_MOVEMENT", HEALTHY:"VERIFIED_POSITIVE_SHORT_AND_MEDIUM_MOVEMENT", STABLE:"NO_HEALTH_THRESHOLD_CROSSED"};
  const opposing = (status === "ELEVATED_RISK" || status === "WEAKENING") && momentum !== null && momentum > 0
    ? ["POSITIVE_5_SESSION_MOVEMENT"] : [];
  const factorEvidence = (history.factorEvidence ?? []).filter((row) => Number.isFinite(row.score) && Date.parse(row.observedAt) <= Date.parse(cutoff));
  const issuerEvidence = (history.issuerEvidence ?? []).filter((row) => Date.parse(row.publishedAt) <= Date.parse(cutoff));
  return {status, ruleVersion: rules.version, thresholds: rules, indicators, reasonCodes: [reasonCodes[status]], opposing,
    factorEvidence, issuerEvidence,
    evidenceAvailability: {factor:factorEvidence.length?"available":"VERIFIED_FACTOR_EVIDENCE_UNAVAILABLE",
      issuer:issuerEvidence.length?"available":"NO_VERIFIED_ISSUER_ARTICLES_AT_CUTOFF"},
  };
}
