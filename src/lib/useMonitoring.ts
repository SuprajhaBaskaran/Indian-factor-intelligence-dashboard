import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { useUserData } from "./userData";
import { snapshotPortfolioContext } from "./product";
import { loadInbox, saveInbox, type Inbox } from "./notificationPersistence";
import { updateAlert } from "./notifications";
import type { PortfolioRpc } from "./portfolioPersistence";

import { evaluateMonitoring, monitoringSnapshotIsStale } from "./monitoringService";
import { getSnapshotStatus } from "./data";

const ownedRpc=(owner:string):PortfolioRpc=>(name,payload)=>supabase!.rpc(name,{...payload,p_owner:owner});
export type MonitoringSettings = {enabled:boolean;lastEvaluatedAt?:string;generation?:string};
type WorkerReceipt={generation:string;mode:string;evaluatedAt:string};
export function useMonitoring(owner:string|undefined, ready:boolean) {
  const userData=useUserData();
  const [loaded,setLoaded]=useState<{owner:string; inbox:Inbox}|null>(null);
  const [failure,setFailure]=useState<{owner:string;message:string}|null>(null);
  const [attempt,setAttempt]=useState(0);
  const [settings,setSettings]=useState<{owner:string;value:MonitoringSettings}|null>(null);
  const [history,setHistory]=useState<{owner:string;rows:WorkerReceipt[]}|null>(null);
  const [updating,setUpdating]=useState(false);
  const refresh=()=>setAttempt(n=>n+1);
  useEffect(()=>{
    if (!owner || !ready || !supabase) return;
    const rpc=ownedRpc(owner);
    let live=true;
    void supabase.rpc("monitor_settings_v9",{}).then(({data,error})=>{
      if(live) setSettings(!error&&typeof data?.enabled==="boolean"?{owner,value:data}:null);
    });
    void supabase.rpc("monitor_history_v1",{}).then(({data,error})=>{
      if(live) setHistory(!error&&Array.isArray(data)?{owner,rows:data}:null);
    });
    loadInbox(rpc).then(async before=>{
        if (!live) return;
        setLoaded({owner,inbox:before});
        setFailure(null);
        const context=snapshotPortfolioContext();
        if (!context.snapshotId || !context.cutoff) {
          setFailure({owner,message:"Saved notifications are available. New checks need a verified market snapshot."});
          return;
        }
        const [state,prefs,watchlist]=await Promise.all([userData.getPortfolioState(),userData.getPreferences(),userData.getWatchlist(false)]);
        if (!live) return;
        const request={...state,preference:prefs.riskPreference??"moderate" as const};
        const quotesReady=getSnapshotStatus()?.manifest.readiness.current_market_quotes?.status==="ready";
        const evaluated=evaluateMonitoring(before.rows,request,context,watchlist.map(row=>row.symbol),
          monitoringSnapshotIsStale(context,quotesReady));
        const inbox=await saveInbox(rpc,before,evaluated,state.version,state.portfolioId);
        if (live) {setLoaded({owner,inbox});setFailure(null);}
      }).catch(()=>{if(live)setFailure({owner,message:"Notifications could not be loaded or refreshed. Try again."});});
    return ()=>{live=false;};
  },[owner,ready,attempt,userData]);
  const inbox=owner&&owner===loaded?.owner?loaded.inbox:null;
  const changeSettings=async (enabled:boolean)=>{
    if(!owner || !supabase || updating) return;
    setUpdating(true);
    try {
      const {portfolioId}=await userData.getPortfolioState();
      const {data,error}=await supabase.rpc("monitor_settings_v9",{p_portfolio:portfolioId,p_enabled:enabled});
      if(error || typeof data?.enabled!=="boolean") throw Error("Settings unavailable");
      setSettings({owner,value:data});
      setFailure(null);
    } catch {setFailure({owner,message:"Automatic monitoring preference could not be saved."});}
    finally {setUpdating(false);}
  };
  const change=async (id:string,action:"read"|"acknowledge"|"deliver")=>{
    if (!inbox || !owner) return;
    try {
      const at=new Date().toISOString();
      const rpc=ownedRpc(owner);
      const apply=async (before:Inbox)=>saveInbox(rpc,before,updateAlert(updateAlert(before.rows,id,"deliver",at),id,action,at),null);
      const saved=await apply(inbox).catch(async ()=>apply(await loadInbox(rpc)));
      setLoaded({owner,inbox:saved});
      setFailure(null);
    } catch {
      setFailure({owner,message:"Notification change could not be saved. Refresh to retry."});
    }
  };
  return {rows:inbox?.rows??[],error:failure&&owner===failure.owner?failure.message:"",
    refresh,change,history:history?.owner===owner?history?.rows:null,settings:settings?.owner===owner?settings?.value:null,changeSettings,updating};
}
