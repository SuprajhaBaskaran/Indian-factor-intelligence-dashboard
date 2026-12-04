import { useState } from "react";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { Card } from "@/components/UI";
import { researchCategories, type ResearchNoticeState } from "@/lib/researchNotices";

const day = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function ResearchNotifications({ state, openHolding }: { state: ResearchNoticeState; openHolding?: (symbol: string) => void }) {
  const [category, setCategory] = useState("All");
  const [showAcknowledged, setShowAcknowledged] = useState(true);
  const visible = state.items
    .filter((item) => category === "All" || item.category === category)
    .filter((item) => showAcknowledged || !state.acknowledged.includes(item.id));
  const counts = Object.fromEntries(researchCategories.map((c) => [c, state.items.filter((i) => i.category === c).length]));

  return (
    <div className="space-y-3">
      <Card title="Holdings research notifications"
        subtitle={state.window
          ? `Descriptive conditions in your saved portfolio · ${day(state.window.first)} to ${day(state.window.last)} closes · ${state.window.modelMonth} model targets. Raw-price conditions include corporate actions and missing sessions.`
          : "Descriptive conditions in your saved portfolio."}>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm text-slate-700">Category{" "}
            <select aria-label="Research category" className="ml-1 p-2 text-sm" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option>All</option>
              {researchCategories.map((c) => <option key={c} value={c}>{c} ({counts[c]})</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={showAcknowledged} onChange={(e) => setShowAcknowledged(e.target.checked)} />
            Show acknowledged
          </label>
          <button type="button" className="btn-ghost" onClick={state.refresh}>Refresh historical conditions</button>
        </div>
        <p className="mt-3 text-sm text-slate-600">
          <span className="font-semibold text-slate-900">{state.unread} unread</span> · {state.items.length} historical notices
          {state.checkedAt && <> · checked {new Date(state.checkedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} without duplicates</>}
        </p>
        {state.error && <p role="alert" className="mt-2 text-sm text-amber-800">{state.error}</p>}
      </Card>

      {!state.error && state.items.length === 0 && state.checkedAt && (
        <p className="rounded-md border border-slate-200 bg-white p-4 text-sm text-slate-600">No historical conditions crossed their thresholds for your saved holdings.</p>
      )}

      {visible.map((item) => {
        const done = state.acknowledged.includes(item.id);
        const Icon = done ? CheckCircle2 : item.severity === "warning" ? AlertTriangle : Info;
        const tone = done ? "text-slate-400" : item.severity === "warning" ? "text-amber-600" : "text-brand-600";
        return (
          <section key={item.id} className={`surface-card flex items-start gap-3 p-4 ${done ? "opacity-70" : ""}`}>
            <Icon size={18} className={`mt-0.5 shrink-0 ${tone}`} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[15px] font-semibold text-slate-900">{item.title}</h3>
                <span className={`pill ${item.category === "Concentration" ? "pill-warn" : item.category === "Allocation" ? "pill-brand" : "pill-neutral"}`}>{item.category}</span>
              </div>
              <p className="mt-0.5 text-sm text-slate-600">{item.detail}</p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {openHolding && !item.id.endsWith("-sector-weight") &&
                <button type="button" className="text-sm font-medium text-brand-700 hover:underline" onClick={() => openHolding(item.subject)}>Open stock</button>}
              {done
                ? <span className="text-sm text-slate-500">Acknowledged</span>
                : <button type="button" className="btn-ghost py-1.5" onClick={() => state.acknowledge(item.id)}>Acknowledge</button>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
