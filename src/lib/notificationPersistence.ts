import type { PortfolioRpc } from "./portfolioPersistence";
import type { Alert } from "./notifications";

export interface Inbox {revision:number; rows:Alert[]}
export async function loadInbox(rpc: PortfolioRpc): Promise<Inbox> {
  const {error,data}=await rpc("notification_inbox_v4",{});
  const inbox=data as Inbox|null;
  if (error || !inbox || !Number.isSafeInteger(inbox.revision) || !Array.isArray(inbox.rows) ||
      inbox.rows.some(row=>row.simulation!==false)) throw new Error("Private notification history is unavailable.");
  return inbox;
}
export async function saveInbox(rpc: PortfolioRpc, before:Inbox, rows:Alert[], portfolioVersion:number|null,portfolioId:string|null=null):Promise<Inbox> {
  if (rows.some(row=>row.simulation)) throw new Error("Fictional alerts cannot be saved to an account.");
  if (JSON.stringify(before.rows)===JSON.stringify(rows)) return before;
  const {data,error}=await rpc("write_notification_inbox_v4",{p_revision:before.revision,p_rows:rows,p_portfolio_version:portfolioVersion,p_portfolio:portfolioId});
  if (error || data!==before.revision+1) throw new Error("Notification history changed or could not be saved. Refresh to retry.");
  return {revision:data,rows};
}
