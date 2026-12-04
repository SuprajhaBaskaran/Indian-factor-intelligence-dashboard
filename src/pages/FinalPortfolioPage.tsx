import { useEffect, useState } from "react";
import { Card, SignalBadge, Table } from "@/components/UI";
import { formatPercent } from "@/lib/data";
import { buildTradePlan, formatCurrency } from "@/lib/product";
import { useUserData } from "@/lib/userData";
import { useAuth } from "@/lib/auth";
import { readUserExperience, getUserJourney } from "@/lib/userExperience";
import type { PageId } from "@/components/Layout";
import { HistoricalPortfolioResearch, ResearchDivider } from "@/components/HoldingsResearch";

export function FinalPortfolioPage({ onNavigate }: { onNavigate?: (page: PageId, symbol?:string) => void }) {
  const { user } = useAuth();
  const userData = useUserData();
  const experience = user ? readUserExperience(user.id) : null;
  const journey = getUserJourney(experience);
  const [version,setVersion] = useState<number|null>(null);
  const [holdings, setHoldings] = useState<{symbol:string;quantity:number;avgPrice?:number}[]>([]);
  const [cash, setCash] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    userData.getPortfolioState().then(({holdings:savedHoldings,cash:savedCash,version}) => {
      if (!cancelled) { setHoldings(savedHoldings); setCash(savedCash); setVersion(version); setLoading(false); }
    }).catch(() => {
      if (!cancelled) { setError("Your saved portfolio could not be loaded."); setLoading(false); }
    });
    return () => { cancelled = true; };
  }, [userData]);
  const preview = buildTradePlan(holdings, cash, 1000, experience?.riskPreference, version);
  const result = preview.intelligence;
  const holdingsRows = result.rows.filter(row => row.quantity > 0);
  const missingPrices = result.unpriced;
  const portfolioValueAvailable = result.total !== null;
  const totalPnl = result.unrealizedPnl;
  const totalPnlPct = totalPnl !== null && result.acquisitionCost ? totalPnl/result.acquisitionCost : null;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Portfolio</h2>
        <p className="mt-1 text-sm text-slate-500">Your holdings, values, and model comparison.</p>
      </div>
      {loading && <p role="status" className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">Loading your portfolio…</p>}
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {!loading && !error && missingPrices.length > 0 && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Current value and return are unavailable for {missingPrices.length} holding{missingPrices.length === 1 ? "" : "s"} because no usable price is present. {result.coverage.valued ? `Known market subtotal: ${formatCurrency(result.knownSubtotal)}.` : "No holdings have a usable price."} Exact weights and total are withheld.</div>}

      {/* ── PORTFOLIO SUMMARY ────────────────────────────────────────────── */}
      {!loading && !error && holdings.length === 0 && cash === 0 && <div className="rounded-xl border border-dashed border-slate-200 bg-white p-5 text-sm text-slate-600"><p className="font-semibold text-slate-900">Your portfolio is empty</p><p className="mt-1">{journey === "new-investor" ? "This is normal before your first buy. My Plan can read your amount, explain whether the model says buy or wait, and save the draft." : "Add or import your current holdings in My Plan to compare them with the model."}</p><div className="mt-4 grid gap-3 md:grid-cols-3"><InfoTile label="Before holdings" value="No P&L yet" detail="The app cannot assess gains, weights, or trade values until a holding is saved." /><InfoTile label="First step" value="Use My Plan" detail="Generate a draft recommendation or add the stocks you already own." /><InfoTile label="After saving" value="Portfolio comparison" detail="This page compares your weights with the model target weights." /></div>{onNavigate && <button type="button" onClick={() => onNavigate("trade-plan")} className="mt-4 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700">Go to My Plan</button>}</div>}
      {!loading && !error && (holdings.length > 0 || cash > 0) && <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Invested amount</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{result.costedHoldings ? formatCurrency(result.acquisitionSubtotal) : "Unavailable"}</p>
          <p className="mt-1 text-xs text-slate-500">Acquisition cost · {result.costedHoldings}/{result.coverage.total} holdings</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Portfolio valuation</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{portfolioValueAvailable ? formatCurrency(preview.portfolioValue) : "Unavailable"}</p>
          <p className="mt-1 text-xs text-slate-500">{result.valuation.replaceAll("_"," ")} · {result.coverage.valued}/{result.coverage.total} holdings valued</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">P&L</p>
          <p className={`mt-1 text-2xl font-bold ${(totalPnl ?? 0) >= 0 ? "text-emerald-600" : "text-red-600"}`}>
            {totalPnl !== null ? `${totalPnl >= 0 ? "+" : ""}${formatCurrency(totalPnl)}` : "Unavailable"}
          </p>
          <p className={`mt-1 text-xs ${(totalPnl ?? 0) >= 0 ? "text-emerald-600" : "text-red-600"}`}>
            {totalPnlPct !== null ? `${formatPercent(totalPnlPct, 2)} overall` : "Price or acquisition-cost coverage incomplete"}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Available Cash</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{formatCurrency(cash)}</p>
          <p className="mt-1 text-xs text-slate-500">Recorded cash</p>
        </div>
      </div>

      {/* ── HOLDINGS TABLE ───────────────────────────────────────────────── */}
      <Card title="Holdings" subtitle="Your current positions with model comparison">
        {loading ? <p role="status" className="py-6 text-center text-sm text-slate-500">Loading saved holdings…</p> : error ? <p className="py-6 text-center text-sm text-slate-600">Holdings are unavailable until the account query succeeds.</p> : holdingsRows.length > 0 ? (
          <Table
            maxHeight="600px"
            columns={[
              { key: "symbol", label: "Stock" },
              { key: "quantity", label: "Qty", align: "right" },
              { key: "avgPrice", label: "Avg Price", align: "right" },
              { key: "latestPrice", label: "Last close", align: "right" },
              { key: "currentValue", label: "Value", align: "right" },
              { key: "weight", label: "Portfolio weight", align: "right" },
              { key: "pnl", label: "P&L", align: "right" },
              { key: "action", label: "Order", align: "center" },
              { key: "review", label: "Check" },
            ]}
            data={holdingsRows.map((row) => ({
              symbol: (
                <div>
                  <span className="font-semibold text-slate-900">{row.symbol}</span>
                  <p className="text-xs text-slate-400">{row.sector}</p>
                </div>
              ),
              quantity: row.quantity,
              avgPrice: formatCurrency(row.avgPrice),
              latestPrice: <div className="whitespace-nowrap">{formatCurrency(row.price===null?null:row.price/100)}<p className="text-[11px] text-slate-400">{row.quote.session_date ?? "no recent close"}</p></div>,
              currentValue: formatCurrency(row.observedValue),
              weight: row.weight === null ? "—" : formatPercent(row.weight, 2),
              pnl: (
                <span className={row.pnl === null ? "text-slate-500" : row.pnl >= 0 ? "text-emerald-600" : "text-red-600"}>
                  {row.pnl === null ? "—" : `${row.pnl >= 0 ? "+" : ""}${formatCurrency(row.pnl)}`}
                </span>
              ),
              action: <SignalBadge signal={row.action} />,
              review: <div className="text-sm"><span className={row.review === "REVIEW_CONCENTRATION" || row.review === "REVIEW_DETERIORATION" ? "font-medium text-amber-700" : "text-slate-600"}>{({INSUFFICIENT_EVIDENCE:"Needs a recent check",NO_REVIEW_REQUIRED:"Looks fine",REVIEW_CONCENTRATION:"Too large a share",REVIEW_DETERIORATION:"Weakening"} as Record<string,string>)[row.review] ?? row.review.replaceAll("_"," ").toLowerCase()}</span>
                {onNavigate&&<button className="block text-xs font-medium text-brand-700 hover:underline" onClick={()=>onNavigate("stock-inspector",row.symbol)}>Open stock</button>}</div>,
            }))}
          />
        ) : (
          <div className="rounded-xl border border-blue-100 bg-blue-50 p-5 text-sm text-blue-900">
            <p className="font-semibold">No holdings yet</p>
            <p className="mt-1">Cash is saved, but no stocks are saved yet. Portfolio assessment starts after at least one holding is added; until then, use My Plan to review whether fresh cash should be deployed or held.</p>
            {onNavigate && <button type="button" onClick={() => onNavigate("trade-plan")} className="mt-3 rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800">Open My Plan</button>}
          </div>
        )}
      </Card>

      {result.weightBasis !== "unavailable" && holdingsRows.length > 0 && (
        <Card title="Sector concentration" subtitle={result.weightBasis === "same_session_observation"
          ? "Weights use dated closes from the same session and include recorded cash in the denominator."
          : "Weights include recorded cash in the denominator."}>
          <Table columns={[{key:"sector",label:"Sector"},{key:"weight",label:"Portfolio weight",align:"right"}]}
            data={Object.entries(result.sectors).filter(([,weight]) => weight > 0).sort((a,b) => b[1]-a[1])
              .map(([sector,weight]) => ({sector,weight:formatPercent(weight,2)}))} />
        </Card>
      )}

      {/* ── MODEL VS YOUR PORTFOLIO ──────────────────────────────────────── */}
      {holdingsRows.some(r=>r.drift!==null) && (
        <Card title="Model vs Your Portfolio" subtitle="How your holdings compare to the model target">
          <div className="space-y-3">
            {holdingsRows.slice(0, 10).map((row) => {
              const diff = row.drift;
              return (
                <div key={row.symbol} className="flex items-center justify-between rounded-lg bg-slate-50 p-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{row.symbol}</p>
                    <p className="text-xs text-slate-500">
                      Current: {row.weight === null ? "Unavailable" : formatPercent(row.weight, 1)} → Target: {formatPercent(row.targetWeight, 1)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className={`text-sm font-semibold ${diff === null ? "text-slate-500" : diff > 0 ? "text-emerald-600" : diff < 0 ? "text-red-600" : "text-slate-600"}`}>
                      {diff === null ? "Unavailable" : `${diff > 0 ? "+" : ""}${formatPercent(diff, 1)}`}
                    </p>
                    <SignalBadge signal={row.action} />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {holdingsRows.length > 0 && <>
        <ResearchDivider title="Historical research" detail="Your saved holdings measured against dated daily closes and the latest monthly model · descriptive and illustrative only" />
        <HistoricalPortfolioResearch holdings={holdings} cash={cash} preference={experience?.riskPreference}
          onStock={onNavigate ? (symbol) => onNavigate("stock-inspector", symbol) : undefined} />
      </>}
      </>}
    </div>
  );
}

function InfoTile({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 font-semibold text-slate-900">{value}</p>
      <p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p>
    </div>
  );
}
