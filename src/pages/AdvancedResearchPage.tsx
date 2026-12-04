import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/Pro";
import { RegimePage } from "./RegimePage";
import { FactorPage } from "./FactorPage";
import { AllocationPage } from "./AllocationPage";
import { BacktestPage } from "./BacktestPage";
import { ModelIntegrityPage } from "./ModelIntegrityPage";
import { ModelReportPage } from "./ModelReportPage";
import { SimulationPage } from "./SimulationPage";

type ResearchSection = "backtest" | "simulation" | "regime" | "factors" | "allocation" | "integrity" | "model-report";

const SECTIONS: { id: ResearchSection; label: string; description: string; admin?: boolean }[] = [
  { id: "backtest", label: "Backtest", description: "Equity curves, drawdowns, monthly returns and the full performance summary" },
  { id: "simulation", label: "Simulation", description: "Replay the strategy month by month and see what it would have bought and sold" },
  { id: "regime", label: "Market regimes", description: "How the model classifies the market each month and how often it switches" },
  { id: "factors", label: "Factors", description: "Returns, correlations and risk of the momentum, value, quality and low-volatility baskets" },
  { id: "allocation", label: "Allocation", description: "How factor weights changed over time and what each rebalance decided" },
  { id: "integrity", label: "Model Integrity", description: "Run fingerprint, assumptions and determinism checks", admin: true },
  { id: "model-report", label: "Model Report", description: "Universe coverage and data inventory", admin: true },
];

export function AdvancedResearchPage() {
  const { isAdmin } = useAuth();
  const [section, setSection] = useState<ResearchSection>("backtest");
  const visible = SECTIONS.filter((s) => isAdmin || !s.admin);
  const current = SECTIONS.find((s) => s.id === section)!;

  return (
    <div className="space-y-5">
      <PageHeader title="Research"
        subtitle="The evidence behind the model: historical backtests, month-by-month simulation and the charts that drive each decision." />

      <nav aria-label="Research sections" className="surface-card flex flex-wrap items-center gap-1 p-1.5">
        {visible.map((s) => (
          <button key={s.id} type="button" onClick={() => setSection(s.id)} aria-pressed={section === s.id} title={s.description}
            className={`rounded-md px-3.5 py-2 text-sm font-semibold transition-colors ${section === s.id ? "bg-slate-900 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}>
            {s.label}{s.admin && <span className="ml-1.5 text-[10px] font-semibold uppercase opacity-60">Admin</span>}
          </button>
        ))}
      </nav>
      <p className="-mt-2 text-xs text-slate-500">{current.description}. Historical research results, not live performance.</p>

      {section === "backtest" && <BacktestPage />}
      {section === "simulation" && <SimulationPage />}
      {section === "regime" && <RegimePage />}
      {section === "factors" && <FactorPage />}
      {section === "allocation" && <AllocationPage />}
      {isAdmin && section === "integrity" && <ModelIntegrityPage />}
      {isAdmin && section === "model-report" && <ModelReportPage />}
    </div>
  );
}
