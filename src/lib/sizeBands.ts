/**
 * Company-size bands from NSE's published constituent lists
 * (niftyindices.com ind_nifty50list.csv, ind_nifty100list.csv and
 * ind_niftymidcap150list.csv, downloaded 2026-12-04). These are today's members:
 * past results filtered by them are indicative only.
 */
import { useSyncExternalStore } from "react";

export const SIZE_LISTS_DATE = "2026-12-04";

const NIFTY_50 = new Set([
  "ADANIENT", "ADANIPORTS", "APOLLOHOSP", "ASIANPAINT", "AXISBANK", "BSE", "BAJAJ-AUTO", "BAJFINANCE",
  "BAJAJFINSV", "BEL", "BHARTIARTL", "CIPLA", "COALINDIA", "DRREDDY", "EICHERMOT", "ETERNAL", "GRASIM",
  "HCLTECH", "HDFCBANK", "HDFCLIFE", "HINDALCO", "HINDUNILVR", "ICICIBANK", "ITC", "INFY", "INDIGO", "JSWSTEEL",
  "JIOFIN", "KOTAKBANK", "LT", "M&M", "MARUTI", "MAXHEALTH", "NTPC", "NESTLEIND", "ONGC", "POWERGRID",
  "RELIANCE", "SBILIFE", "SHRIRAMFIN", "SBIN", "SUNPHARMA", "TCS", "TATACONSUM", "TMPV", "TATASTEEL", "TECHM",
  "TITAN", "TRENT", "ULTRACEMCO",
]);

const NIFTY_100 = new Set([
  "ABB", "ADANIENSOL", "ADANIENT", "ADANIGREEN", "ADANIPORTS", "ADANIPOWER", "AMBUJACEM", "APOLLOHOSP",
  "ASIANPAINT", "DMART", "AXISBANK", "BSE", "BAJAJ-AUTO", "BAJFINANCE", "BAJAJFINSV", "BAJAJHLDNG", "BANKBARODA",
  "BEL", "BPCL", "BHARTIARTL", "BOSCHLTD", "BRITANNIA", "CGPOWER", "CANBK", "CHOLAFIN", "CIPLA", "COALINDIA",
  "CUMMINSIND", "DLF", "DIVISLAB", "DRREDDY", "EICHERMOT", "ETERNAL", "GAIL", "GODREJCP", "GRASIM", "HCLTECH",
  "HDFCAMC", "HDFCBANK", "HDFCLIFE", "HINDALCO", "HAL", "HINDUNILVR", "HINDZINC", "POWERINDIA", "HYUNDAI",
  "ICICIBANK", "ITC", "IOC", "IRFC", "INFY", "INDIGO", "JSWSTEEL", "JINDALSTEL", "JIOFIN", "KOTAKBANK", "LTM",
  "LT", "M&M", "MARUTI", "MAXHEALTH", "MAZDOCK", "MUTHOOTFIN", "NTPC", "NESTLEIND", "ONGC", "PIDILITIND",
  "POLYCAB", "PFC", "POWERGRID", "PNB", "RELIANCE", "SBILIFE", "MOTHERSON", "SHRIRAMFIN", "ENRIN", "SIEMENS",
  "SOLARINDS", "SBIN", "SUNPHARMA", "TVSMOTOR", "TATACAP", "TCS", "TATACONSUM", "TMCV", "TMPV", "TATAPOWER",
  "TATASTEEL", "TECHM", "TITAN", "TORNTPHARM", "TRENT", "ULTRACEMCO", "UNIONBANK", "VBL", "VAML", "VEDL", "IDEA",
  "WIPRO", "ZYDUSLIFE",
]);

// Nifty Midcap 150 (ind_niftymidcap150list.csv): NSE's mid caps, ranks 101-250.
const MIDCAP_150 = new Set([
  "360ONE", "AIAENG", "APLAPOLLO", "AUBANK", "ABBOTINDIA", "ATGL", "ABCAPITAL", "AJANTPHARM", "ALKEM",
  "ANTHEM", "APARINDS", "ASHOKLEY", "ASTERDM", "ASTRAL", "AUROPHARMA", "AIIL", "BAJAJHFL", "BALKRISIND",
  "BANKINDIA", "MAHABANK", "BERGEPAINT", "BDL", "BHARATFORG", "BHEL", "BHARTIHEXA", "GROWW", "BIOCON",
  "BLUESTARCO", "CRISIL", "COCHINSHIP", "COFORGE", "COLPAL", "CONCOR", "COROMANDEL", "DABUR", "DALBHARAT",
  "DIXON", "EMBASSY", "ENDURANCE", "ESCORTS", "EXIDEIND", "NYKAA", "FEDERALBNK", "FACT", "FORTIS", "GVT&D",
  "GMRAIRPORT", "GICRE", "GLAXO", "GLENMARK", "MEDANTA", "GODFRYPHLP", "GODREJIND", "GODREJPROP", "FLUOROCHEM",
  "HDBFS", "HAVELLS", "HEROMOTOCO", "HEXT", "HINDCOPPER", "HINDPETRO", "HUDCO", "ICICILIFE", "ICICIGI",
  "ICICIAMC", "IDFCFIRSTB", "ITCHOTELS", "INDIANB", "INDHOTEL", "IOB", "IRCTC", "IREDA", "INDUSTOWER",
  "INDUSINDBK", "NAUKRI", "IPCALAB", "JKCEMENT", "JSWENERGY", "JSWINFRA", "JSL", "JUBLFOOD", "KPRMILL", "KEI",
  "KALYANKJIL", "LTF", "LTTS", "LGEINDIA", "LICHSGFIN", "LAURUSLABS", "LENSKART", "LICI", "LINDEINDIA",
  "LLOYDSME", "LODHA", "LUPIN", "MRF", "M&MFIN", "MANKIND", "MARICO", "MFSL", "MEESHO", "MOTILALOFS",
  "MPHASIS", "MCX", "NHPC", "NLCINDIA", "NMDC", "NTPCGREEN", "NH", "NATIONALUM", "NAM-INDIA", "OBEROIRLTY",
  "OIL", "PAYTM", "OFSS", "POLICYBZR", "PIIND", "PAGEIND", "PATANJALI", "PERSISTENT", "PETRONET", "PHOENIXLTD",
  "PIRAMALFIN", "PREMIERENE", "PRESTIGE", "RECLTD", "RADICO", "RVNL", "SBICARD", "SRF", "SCHAEFFLER",
  "SHREECEM", "SAIL", "SUNDARMFIN", "SUPREMEIND", "SUZLON", "SWIGGY", "TATACOMM", "TATAINVEST", "THERMAX",
  "TORNTPOWER", "TIINDIA", "UNOMINDA", "UPL", "UBL", "UNITDSPR", "VMM", "VOLTAS", "WAAREEENER", "YESBANK",
]);

export type SizeScope = "50" | "100" | "200" | "500";
export type SizeBand = "Top 50" | "Top 100" | "Mid" | "Small";

export const SIZE_SCOPES: { value: SizeScope; label: string; short: string; description: string }[] = [
  { value: "50", label: "Biggest 50", short: "Top 50", description: "Only Nifty 50 companies: the largest and most stable, fewer stocks to choose from." },
  { value: "100", label: "Biggest 100", short: "Top 100", description: "Nifty 100 large caps: still large companies, with more choice." },
  { value: "200", label: "All 200", short: "Large + mid", description: "The full Nifty 200: large caps plus the next 100 mid-sized companies. More growth potential, bigger swings." },
  { value: "500", label: "Nifty 500", short: "+ small", description: "The model rerun on all 500: adds about 300 smaller companies. Widest choice, biggest swings." },
];

const norm = (symbol: string) => symbol.trim().toUpperCase();

/** Size band by NSE's index lists: top 100 large, Midcap 150 mid, the rest of the Nifty 500 small. */
export function sizeBand(symbol: string): SizeBand {
  const s = norm(symbol);
  return NIFTY_50.has(s) ? "Top 50" : NIFTY_100.has(s) ? "Top 100" : MIDCAP_150.has(s) ? "Mid" : "Small";
}

export function inScope(symbol: string, scope: SizeScope): boolean {
  const s = norm(symbol);
  return scope === "200" || scope === "500" || (scope === "100" ? NIFTY_100.has(s) : NIFTY_50.has(s));
}

// Shared, remembered choice so My Plan and Stocks agree.
const KEY = "ifi-size-scope";
const listeners = new Set<() => void>();
let current: SizeScope = (() => {
  try { const v = localStorage.getItem(KEY); return v === "50" || v === "100" || v === "500" ? v : "200"; } catch { return "200"; }
})();

export function setSizeScope(scope: SizeScope) {
  current = scope;
  try { localStorage.setItem(KEY, scope); } catch { /* storage unavailable */ }
  listeners.forEach((l) => l());
}

export function useSizeScope(): [SizeScope, (s: SizeScope) => void] {
  const value = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => current, () => "200" as SizeScope);
  return [value, setSizeScope];
}
