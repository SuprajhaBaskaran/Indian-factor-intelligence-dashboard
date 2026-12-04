import { ShieldCheck } from "lucide-react";
import { PublishedExperiment } from "@/components/PublishedExperiment";
import { PageHeader } from "@/components/Pro";

export function PerformanceTrustPage() {
  return <div className="space-y-5">
    <PageHeader title="Trust"
      subtitle="How the model's factor strategy would have done over 12 years of history, side by side with the Nifty 200 and simpler alternatives."
      right={<span className="pill pill-neutral inline-flex items-center gap-1.5"><ShieldCheck size={13} /> Historical backtest · not live results</span>} />
    <PublishedExperiment />
  </div>;
}
