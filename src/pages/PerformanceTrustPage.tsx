import { useEffect, useState } from "react";
import { loadEvaluationCoverage } from "@/lib/data";
import { PublishedExperiment } from "@/components/PublishedExperiment";

const presentation = (import.meta.env.VITE_HISTORICAL_PRESENTATION === "1" || import.meta.env.VITE_RELEASE_BASELINE === "1");

export function PerformanceTrustPage() {
  const [periods,setPeriods]=useState<number|null>(null);
  useEffect(()=>{
    if(presentation) return;
    let active=true;
    loadEvaluationCoverage().then(value=>{if(active)setPeriods(value?.common_outer_periods??null);}).catch(()=>{if(active)setPeriods(null);});
    return ()=>{active=false;};
  },[]);
  return <div className="space-y-5">
    <h2 className="text-xl font-bold text-slate-900">Trust</h2>
    {presentation ? <PublishedExperiment /> : <section className="rounded-lg border bg-white p-5">
      <h3 className="font-semibold">Original published research baseline</h3>
      <p className="mt-2 text-sm text-slate-600">See Backtest Diagnostics for the return series included in the selected snapshot.</p>
      <p className="mt-2 text-sm">{periods===null?"Corrected strategy coverage is unavailable for this snapshot.":periods+" common verified outer periods."}</p>
    </section>}
  </div>;
}
