import { validateHoldings, type Holding } from "./portfolioInputs";
import type { evaluatePortfolio } from "./portfolioEngine";

export type PortfolioRpc = (name: string, payload: Record<string, unknown>) =>
  PromiseLike<{data: unknown; error: unknown}>;

export async function readPortfolio(rpc: PortfolioRpc, id: string, legacy: () => Promise<{holdings: Holding[]; cash: number}>) {
  const {data,error} = await rpc("read_portfolio_v3", {p_portfolio:id});
  if ((error as {code?: string} | null)?.code === "PGRST202") return {...await legacy(),version:null};
  const result = data as {holdings: Holding[]; cash: number; version: number} | null;
  if (error || !result || !Array.isArray(result.holdings) || !Number.isSafeInteger(result.version) ||
      result.version < 0 || !Number.isFinite(result.cash) || result.cash < 0) {
    throw new Error("Saved portfolio could not be read.");
  }
  return result;
}

export async function commitPortfolio(rpc: PortfolioRpc, id: string, holdings: Holding[], cash: number, version: number | null) {
  const validated = validateHoldings(holdings);
  if (validated.rejected.length || !Number.isFinite(cash) || cash < 0 ||
      !Number.isSafeInteger(Math.round(cash*100)) || version === null || !Number.isSafeInteger(version) || version < 0) {
    throw new Error("A valid, versioned portfolio is required. Reload before saving.");
  }
  const {data,error} = await rpc("replace_portfolio_v3", {p_portfolio:id,p_version:version,p_cash:cash,
    p_holdings:validated.holdings.map(h=>({...h,avg_price:h.avgPrice??null}))});
  if (error || typeof data !== "number" || data !== version + 1) throw new Error("Portfolio save failed. Reload to check its version.");
  return data;
}

export async function commitProposal(rpc: PortfolioRpc, id: string, assessment: ReturnType<typeof evaluatePortfolio>, key: string) {
  const p = assessment.provenance;
  if (!assessment.proposalEligible || assessment.simulation || !p.snapshotId || !p.modelRunId || !p.modelVersion ||
      !p.cutoff || p.portfolioVersion === null || !key || !assessment.rows.some(row=>row.feasible)) {
    throw new Error("The proposal lacks eligible, exact snapshot and portfolio evidence.");
  }
  const {data,error} = await rpc("save_trade_plan_v3", {p_portfolio:id,p_version:p.portfolioVersion,
    p_key:key,p_snapshot:p.snapshotId,p_model_run:p.modelRunId,p_cutoff:p.cutoff,p_model_version:p.modelVersion,
    p_generated_at:p.generatedAt,p_items:assessment.rows.filter(r=>r.feasible).map(r=>({
      symbol:r.symbol,current_quantity:r.quantity,target_quantity:r.desired,
      executable_quantity:r.feasible,action:r.action,reason:r.reasonCodes.join(" · "),quote_date:r.quote.session_date,
    }))});
  if (error || typeof data !== "string") throw new Error("Proposal could not be saved.");
  return data;
}
