import { ShieldCheck } from "lucide-react";
import { ModelTrackRecord } from "@/components/ModelTrackRecord";
import { PublishedExperiment } from "@/components/PublishedExperiment";
import { PageHeader } from "@/components/Pro";

export function PerformanceTrustPage() {
  return <div className="space-y-5">
    <PageHeader title="Trust"
      subtitle="How the current model would have done since 2016, next to a fixed mix, owning every stock and the Nifty 200 index."
      right={<span className="pill pill-neutral inline-flex items-center gap-1.5"><ShieldCheck size={13} /> Historical backtest · not live results</span>} />
    <ModelTrackRecord />
    <details className="surface-card group">
      <summary className="cursor-pointer list-none px-5 py-4">
        <span className="text-[15px] font-semibold text-slate-900">Original experiment (retired)</span>
        <span className="ml-2 text-xs font-semibold text-brand-700 group-open:hidden">Show</span>
        <p className="mt-0.5 text-xs leading-5 text-slate-500">
          The first version of the model, regime weights across four factors. Here dynamic trailed static, which led to the current rule.
          It was tested on today's Nifty 200 list for every past month, so all its figures, including equal weight, are flattered by hindsight.
        </p>
      </summary>
      <div className="border-t border-slate-100 p-5"><PublishedExperiment /></div>
    </details>
  </div>;
}
