import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { useUserData } from "./userData";
import { snapshotPortfolioContext } from "./product";
import { loadInbox, saveInbox, type Inbox } from "./notificationPersistence";
import { monitorPortfolio, transitionAlerts, updateAlert } from "./notifications";
import { compareReplacements } from "./replacement";
import { replacementUniverse } from "./replacementUniverse";
import type { PortfolioRpc } from "./portfolioPersistence";
import { evaluatePortfolio } from "./portfolioEngine";
import { getAllocationDecisions, getRegimePredictions } from "./data";

const ownedRpc=(owner:string):PortfolioRpc=>(name,payload)=>supabase!.rpc(name,{...payload,p_owner:owner});
export function useMonitoring(owner:string|undefined, ready:boolean) {
  const userData=useUserData();
  const [loaded,setLoaded]=useState<{owner:string; inbox:Inbox}|null>(null);
  const [failure,setFailure]=useState<{owner:string;message:string}|null>(null);
  const [attempt,setAttempt]=useState(0);
  const refresh=()=>setAttempt(n=>n+1);
  useEffect(()=>{
    if (!owner || !ready || !supabase) return;
    const rpc=ownedRpc(owner);
    let live=true;
    Promise.all([loadInbox(rpc),userData.getPortfolioState(),userData.getPreferences(),userData.getWatchlist(false)])
      .then(async ([before,state,prefs,watchlist])=>{
        if (!live) return;
        setLoaded({owner,inbox:before});
        const context=snapshotPortfolioContext();
        if (!context.snapshotId || !context.cutoff) {
          setFailure({owner,message:"No immutable snapshot is available for monitoring."});
          return;
        }
        const request={...state,preference:prefs.riskPreference??"moderate" as const};
        const assessed=evaluatePortfolio(request,context);
        const comparisons=assessed.rows.filter(row=>row.quantity>0 && (row.review==="REVIEW_DETERIORATION" ||
          row.review==="REVIEW_CONCENTRATION"&&assessed.weightBasis==="verified_current"))
          .map(row=>compareReplacements(row.symbol,replacementUniverse(),request,context));
        const watched=watchlist.map(row=>row.symbol);
        const validTime=(time?:string)=>!!time && Date.parse(time)<=Date.parse(context.cutoff!);
        const regimes=getRegimePredictions().filter(r=>!r.is_warmup && validTime(r.information_cutoff) &&
          (r.decision_status==="finalized" || r.decision_status==="preview"&&context.strategic.status==="preview"))
          .sort((a,b)=>a.month.localeCompare(b.month));
        const current=regimes.at(-1), prior=regimes.filter(r=>r.decision_status==="finalized"&&r.month!==current?.month).at(-1);
        const factor=getAllocationDecisions().find(r=>r.decision_status==="finalized" && r.information_cutoff===context.cutoff);
        const serialize=(weights:Record<string,number>)=>Object.entries(weights).filter(([,v])=>Number.isFinite(v))
          .sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+" "+Math.round(v*100)+"%").join(", ");
        const changes={regime:current?.information_cutoff&&prior?{current:current.regime_label,previous:prior.regime_label,at:current.information_cutoff}:undefined,
          factors:factor?.information_cutoff?{current:serialize(factor.recommended_allocation),previous:serialize(factor.previous_allocation),at:factor.information_cutoff}:undefined};
        const evaluated=transitionAlerts(before.rows,monitorPortfolio(request,context,watched,comparisons,changes),context,state.version,{
          symbols:[...state.holdings.map(row=>row.symbol),...watched],
          holdings:state.holdings.map(row=>row.symbol),
          sectors:assessed.weightBasis==="verified_current"?Object.keys(assessed.sectors):before.rows.filter(row=>row.category==="SECTOR_CONCENTRATION").map(row=>row.subject),
        });
        const inbox=await saveInbox(rpc,before,evaluated,state.version,state.portfolioId);
        if (live) {setLoaded({owner,inbox});setFailure(null);}
      }).catch(()=>{if(live)setFailure({owner,message:"Private notifications could not be evaluated or saved. Refresh to retry."});});
    return ()=>{live=false;};
  },[owner,ready,attempt,userData]);
  const inbox=owner&&owner===loaded?.owner?loaded.inbox:null;
  const change=async (id:string,action:"read"|"acknowledge"|"deliver")=>{
    if (!inbox || !owner) return;
    try {
      const at=new Date().toISOString();
      const rows=updateAlert(updateAlert(inbox.rows,id,"deliver",at),id,action,at);
      setLoaded({owner,inbox:await saveInbox(ownedRpc(owner),inbox,rows,null)});
      setFailure(null);
    } catch {
      setFailure({owner,message:"Notification change could not be saved. Refresh to retry."});
    }
  };
  return {rows:inbox?.rows??[],error:failure&&owner===failure.owner?failure.message:"",
    refresh,change};
}
