import { useEffect, useMemo, useState } from "react";
import { Card, Table } from "@/components/UI";
import { ResearchDivider } from "@/components/HoldingsResearch";
import { formatPercent, getPortfolioTargets, getStocks } from "@/lib/data";
import { buildHoldingsResearch, RESEARCH_FEE, type ResearchHolding } from "@/lib/holdingsResearch";
import { useUserData } from "@/lib/userData";

const inr = (n: number, digits = 2) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
const day = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const signed = (n: number, text: string) => <span className={n > 0 ? "text-gain" : n < 0 ? "text-loss" : "text-slate-600"}>{n > 0 ? "+" : ""}{text}</span>;

/**
 * Side-by-side comparison of two stocks over the same dated sessions, starting
 * from the user's own holdings. Descriptive only: it cannot place orders.
 */
export function StockComparison({ initialSymbol, embedded = false }: { initialSymbol?: string | null; embedded?: boolean }) {
  const userData = useUserData();
  const [holdings, setHoldings] = useState<ResearchHolding[] | null>(null);
  const [error, setError] = useState(false);
  const [first, setFirst] = useState<string>("");
  const [second, setSecond] = useState<string>("");

  useEffect(() => {
    let active = true;
    userData.getPortfolioState()
      .then(({ holdings: saved }) => { if (active) setHoldings(saved.filter((h) => h.quantity > 0)); })
      .catch(() => { if (active) { setHoldings([]); setError(true); } });
    return () => { active = false; };
  }, [userData]);

  // Held stocks first (largest position first), then every tracked stock.
  const held = useMemo(() => holdings ? buildHoldingsResearch(holdings)?.stocks ?? [] : [], [holdings]);
  const universe = useMemo(() => getStocks().map((s) => s.symbol).sort(), []);
  const others = universe.filter((s) => !held.some((h) => h.symbol === s));

  useEffect(() => {
    if (!holdings) return;
    const heldSymbols = held.map((h) => h.symbol);
    const a = initialSymbol && universe.includes(initialSymbol) ? initialSymbol : heldSymbols[0] ?? universe[0] ?? "";
    const sectorOf = new Map(getStocks().map((s) => [s.symbol, s.sector]));
    const sameSector = universe.find((s) => s !== a && sectorOf.get(s) === sectorOf.get(a) && getPortfolioTargets().some((t) => t.symbol === s));
    const b = (embedded ? sameSector : undefined) ?? heldSymbols.find((s) => s !== a) ?? universe.find((s) => s !== a) ?? "";
    setFirst((current) => current || a);
    setSecond((current) => current || b);
  }, [holdings, held, initialSymbol, universe, embedded]);

  const pair = useMemo(() => {
    if (!first || !second || first === second) return null;
    const quantity = (symbol: string) => held.find((h) => h.symbol === symbol)?.quantity ?? 0;
    const research = buildHoldingsResearch([{ symbol: first, quantity: Math.max(1, quantity(first)) }, { symbol: second, quantity: Math.max(1, quantity(second)) }]);
    if (!research || research.stocks.length < 2) return null;
    const bySymbol = new Map(research.stocks.map((s) => [s.symbol, { ...s, quantity: quantity(s.symbol) }]));
    return { research, a: bySymbol.get(first)!, b: bySymbol.get(second)! };
  }, [first, second, held]);

  if (!holdings) return null;

  const picker = (label: string, value: string, set: (v: string) => void, exclude: string) => (
    <label className="text-sm text-slate-700">{label}
      <select aria-label={label} className="ml-2 p-2 text-sm" value={value} onChange={(e) => set(e.target.value)}>
        {held.length > 0 && <optgroup label="Your holdings">{held.filter((h) => h.symbol !== exclude).map((h) => <option key={h.symbol} value={h.symbol}>{h.symbol}</option>)}</optgroup>}
        <optgroup label="All tracked stocks">{others.filter((s) => s !== exclude).map((s) => <option key={s} value={s}>{s}</option>)}</optgroup>
      </select>
    </label>
  );

  const bench = pair?.research.universeMove ?? null;
  const { a, b } = pair ?? {};

  return (
    <div className={embedded ? "space-y-4" : "mt-6 space-y-4"}>
      {!embedded && <ResearchDivider title="Historical comparison" detail="Two stocks over the same dated sessions · starts from your saved holdings · descriptive only" />}
      <Card title={a && b ? `Compare ${a.symbol} with ${b.symbol}` : "Compare two stocks"}
        subtitle={pair ? `${day(pair.research.first)} to ${day(pair.research.last)} · ${pair.research.sessions} sessions · raw, unadjusted closes` : undefined}>
        <div className="flex flex-wrap items-center gap-4">
          {picker("Stock", first, setFirst, second)}
          <button type="button" className="btn-ghost py-1.5" aria-label="Swap stocks" onClick={() => { setFirst(second); setSecond(first); }}>⇄ Swap</button>
          {picker("Comparison stock", second, setSecond, first)}
        </div>
        {error && <p className="mt-3 text-xs text-amber-800">Your saved holdings could not be loaded, so the lists show tracked stocks only.</p>}

        {pair && a && b ? <>
          <div className="mt-4">
            <Table maxHeight="none"
              columns={[
                { key: "symbol", label: "Stock" }, { key: "close", label: "Dated close · range", align: "right" },
                { key: "average", label: "Mean close", align: "right" }, { key: "change", label: bench === null ? "Raw move" : "Raw move · vs universe", align: "right" },
                { key: "volatility", label: "Volatility / session", align: "right" }, { key: "drawdown", label: "Max drawdown", align: "right" },
                { key: "factor", label: `${pair.research.modelMonth} model` },
              ]}
              data={[a, b].map((x) => ({
                symbol: <div><span className="font-semibold text-slate-900">{x.symbol}</span>{x.quantity > 0 && <span className="pill pill-neutral ml-2">You hold {x.quantity}</span>}<p className="text-xs text-slate-400">{x.sector}</p></div>,
                close: <div>{inr(x.close)}<p className="text-xs text-slate-400">{inr(x.low, 0)} – {inr(x.high, 0)}</p></div>,
                average: inr(x.average),
                change: <div>{signed(x.priceChange, formatPercent(x.priceChange, 2))}{bench !== null && <p className="text-xs">{signed(x.priceChange - bench, `${((x.priceChange - bench) * 100).toFixed(2)} pp`)}</p>}</div>,
                volatility: formatPercent(x.volatility, 2),
                drawdown: <span className={x.drawdown <= -0.05 ? "text-loss" : ""}>{formatPercent(x.drawdown, 2)}</span>,
                factor: x.targetWeight > 0
                  ? <div><span className="pill pill-brand">{x.factors.join(", ") || "Selected"}</span><p className="mt-1 text-xs text-slate-500">Target {formatPercent(x.targetWeight, 2)}</p></div>
                  : <span className="text-xs text-slate-400">No {pair.research.modelMonth} selection</span>,
              }))} />
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <div className="rounded-md border border-slate-200/80 bg-slate-50/60 p-3.5 text-sm text-slate-700">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Exposure</p>
              <p className="mt-1">{a.sector === b.sector
                ? `${a.symbol} and ${b.symbol} share ${a.sector} exposure, so switching does not change your sector mix.`
                : `${a.symbol} is in ${a.sector} and ${b.symbol} is in ${b.sector}, so switching moves exposure between sectors.`}</p>
              <p className="mt-1">{b.volatility < a.volatility ? `${b.symbol} moved less per session than ${a.symbol}.` : b.volatility > a.volatility ? `${b.symbol} moved more per session than ${a.symbol}.` : "Both moved about the same per session."}{" "}
                {b.drawdown > a.drawdown ? `Its worst fall was smaller.` : b.drawdown < a.drawdown ? `Its worst fall was larger.` : ""}</p>
            </div>
            <div className="rounded-md border border-slate-200/80 bg-slate-50/60 p-3.5 text-sm text-slate-700">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Illustrative switching cost</p>
              <p className="mt-1">Selling one {a.symbol} share and buying one {b.symbol} share at these closes would cost {inr((a.close + b.close) * RESEARCH_FEE)} at {(RESEARCH_FEE * 100).toFixed(2)}% per side, before tax.</p>
              {a.quantity > 0 && (() => {
                const proceeds = a.quantity * a.close;
                const shares = Math.floor((proceeds * (1 - RESEARCH_FEE)) / (b.close * (1 + RESEARCH_FEE)));
                const cost = proceeds * RESEARCH_FEE + shares * b.close * RESEARCH_FEE;
                return <p className="mt-1">Switching all {a.quantity} of your {a.symbol} shares ({inr(proceeds, 0)}) would buy {shares} {b.symbol} share{shares === 1 ? "" : "s"} for about {inr(cost)} in fees, leaving {inr(proceeds - shares * b.close - cost, 0)} as cash.</p>;
              })()}
            </div>
          </div>
          <p className="mt-3 text-xs leading-5 text-slate-500">
            {bench !== null && <>The comparison is the equal-weight average raw move of every tracked Nifty 200 stock over the same sessions ({formatPercent(bench, 2)}). </>}
            Raw closes are not adjusted for dividends, splits or bonuses, so moves and drawdowns include those effects. This compares historical observations and cannot place orders.
          </p>
        </> : <p className="mt-4 text-sm text-slate-500">{first === second ? "Choose two different stocks." : "Dated closes are not available for one of these stocks."}</p>}
      </Card>
    </div>
  );
}
