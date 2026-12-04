/** Number, percentage and date formatting shared by the trading-style pages. */
export const pctText = (n: number | null | undefined, digits = 2) =>
  n == null || !Number.isFinite(n) ? "—" : `${n > 0 ? "+" : ""}${(n * 100).toFixed(digits)}%`;
export const toneClass = (n: number | null | undefined) =>
  n == null || !Number.isFinite(n) ? "text-slate-500" : n > 0 ? "text-gain" : n < 0 ? "text-loss" : "text-slate-600";
export const inr = (n: number | null | undefined, digits = 0) =>
  n == null || !Number.isFinite(n) ? "—" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
export const num = (n: number | null | undefined, digits = 2) =>
  n == null || !Number.isFinite(n) ? "—" : n.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const shortDate = (iso: string) => new Date(iso.length === 7 ? iso + "-01T00:00:00" : iso + "T00:00:00")
  .toLocaleDateString("en-IN", iso.length === 7 ? { month: "short", year: "numeric" } : { day: "numeric", month: "short", year: "numeric" });
