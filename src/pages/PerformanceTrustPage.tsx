import { useEffect, useState } from "react";
import { getForwardOutlook, getRegimePredictions, getSnapshotStatus, loadEvaluationCoverage } from "@/lib/data";

const evaluationMetrics = [
  { metric: "CAGR", value: "≈20.22%" },
  { metric: "Annualized volatility", value: "≈15.95%" },
  { metric: "Sharpe Ratio", value: "≈1.07 with 6.5% RF assumption" },
  { metric: "Sortino Ratio", value: "≈2.08" },
  { metric: "Newey-West t-statistic", value: "≈4.46" },
  { metric: "Average turnover", value: "≈25.31%" },
  { metric: "Directional forecast hit rate", value: "≈65.85%" },
  { metric: "Information coefficient", value: "≈+0.081" },
];

export function PerformanceTrustPage() {
  const [coverage,setCoverage]=useState<{common_outer_periods:number;reason?:string}|null>(null);
  const [coverageError,setCoverageError]=useState(false);
  const manifest=getSnapshotStatus()?.manifest;
  useEffect(()=>{
    let active=true;
    loadEvaluationCoverage().then(value=>{if(active)setCoverage(value);}).catch(()=>{if(active)setCoverageError(true);});
    return ()=>{active=false;};
  },[manifest]);
  const scored=manifest?getRegimePredictions().filter(row=>!row.is_warmup&&row.regime_cluster!==null):[];
  const outlook=manifest?getForwardOutlook():null;
  const tracks=[
    ["Regime diagnostics",manifest?`${scored.length} descriptive model outputs · ${scored.filter(row=>row.decision_status==="preview").length} previews`:"Unavailable", "Membership and occupancy describe model states. Forward inference requires verified outcomes."],
    ["Strategy comparison",coverage?`${coverage.common_outer_periods} common verified outer periods`:"Coverage unavailable",coverage?.reason??(coverageError?"Selected snapshot failed coverage verification.":"Requires aligned stock, factor and benchmark outcomes.")],
    ["Prediction versus actual",outlook?.accuracy?`${outlook.accuracy.sleeve_observations} scored sleeve outcomes`:"Unavailable","Requires frozen forecasts and subsequent verified sleeve returns."],
    ["Holding health and alerts","Effectiveness unavailable","Requires effective-dated identities, adjusted series, an exchange calendar, non-alert opportunities and verified delivery history for delivery lead time."],
    ["Replacement effectiveness","Unavailable","Requires frozen eligible rankings and comparable subsequent outcomes for the holding, candidate and peers."],
    ["Ablations and sensitivity","Financial results unavailable","Requires matched evaluation periods and a predeclared one-variable protocol."],
  ];
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Trust</h2>
        <p className="mt-1 text-sm text-slate-500">Evaluation Metrics &amp; Validation</p>
      </div>

      <section className="space-y-3 rounded-lg border bg-white p-5">
        <h3 className="font-semibold">Corrected evaluation and coverage</h3>
        <p className="text-sm text-slate-600">{manifest?`Selected snapshot ${manifest.generation_id} · cutoff ${manifest.information_cutoff}`:"Selected immutable snapshot unavailable"}</p>
        <dl className="divide-y">{tracks.map(([name,status,detail])=><div key={name} className="py-3 text-sm">
          <dt className="font-medium">{name}</dt><dd>{status}</dd><dd className="text-slate-600">{detail}</dd>
        </div>)}</dl>
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-300 bg-white shadow-sm">
        <h3 className="px-6 py-4 font-semibold">Original published research baseline</h3>
        <p className="px-6 pb-4 text-sm text-slate-600">Historical dashboard figures from the earlier methodology. Corrected out-of-sample comparisons are reported separately above.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-300 bg-slate-50">
                <th className="w-1/2 border-r border-slate-300 px-6 py-5 text-base font-bold text-slate-950">
                  Metric
                </th>
                <th className="px-6 py-5 text-base font-bold text-slate-950">
                  Published baseline value
                </th>
              </tr>
            </thead>
            <tbody>
              {evaluationMetrics.map((row) => (
                <tr key={row.metric} className="border-b border-slate-200 last:border-b-0">
                  <td className="border-r border-slate-300 px-6 py-5 text-base text-slate-950">
                    {row.metric}
                  </td>
                  <td className="px-6 py-5 text-base font-medium text-slate-950">
                    {row.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
