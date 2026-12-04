import { useState } from "react";
import { AlertTriangle, BarChart3, CheckCircle2, Compass, Layers, RefreshCw, Rocket, Sparkles, TrendingDown } from "lucide-react";
import { researchCategories, type ResearchNotice, type ResearchNoticeState } from "@/lib/researchNotices";

type Page = NonNullable<ResearchNotice["action"]>["page"];

const categoryStyle: Record<string, { icon: typeof Compass; tone: string }> = {
  "Market": { icon: Compass, tone: "bg-sky-50 text-sky-700 ring-sky-200" },
  "Getting started": { icon: Rocket, tone: "bg-brand-50 text-brand-700 ring-brand-200" },
  "Model picks": { icon: Sparkles, tone: "bg-violet-50 text-violet-700 ring-violet-200" },
  "Concentration": { icon: Layers, tone: "bg-amber-50 text-amber-700 ring-amber-200" },
  "Historical risk": { icon: TrendingDown, tone: "bg-rose-50 text-rose-700 ring-rose-200" },
  "Allocation": { icon: BarChart3, tone: "bg-slate-100 text-slate-700 ring-slate-200" },
};

const severityBar = { info: "bg-sky-400", review: "bg-brand-500", warning: "bg-amber-500" } as const;

export function UpdateItem({ item, done, onAcknowledge, onOpen, compact = false }: {
  item: ResearchNotice; done: boolean; onAcknowledge?: () => void; onOpen?: (page: Page, subject: string) => void; compact?: boolean;
}) {
  const style = categoryStyle[item.category] ?? categoryStyle.Allocation;
  const Icon = done ? CheckCircle2 : item.severity === "warning" ? AlertTriangle : style.icon;
  return (
    <div className={`relative flex items-start gap-3 ${compact ? "py-3" : "surface-card p-4 pl-5"} ${done ? "opacity-60" : ""}`}>
      {!compact && <span className={`absolute inset-y-3 left-0 w-1 rounded-r ${done ? "bg-slate-200" : severityBar[item.severity]}`} />}
      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-md ring-1 ring-inset ${done ? "bg-slate-50 text-slate-400 ring-slate-200" : style.tone}`}><Icon size={15} /></span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <p className={`font-semibold text-slate-900 ${compact ? "text-sm" : "text-[15px]"}`}>{item.title}</p>
          {!compact && <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{item.category}</span>}
        </div>
        <p className={`mt-0.5 text-slate-600 ${compact ? "line-clamp-2 text-xs leading-5" : "text-sm leading-6"}`}>{item.detail}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {onOpen && item.action && <button type="button" className={compact ? "text-xs font-semibold text-brand-700 hover:underline" : "btn-ghost py-1.5"} onClick={() => onOpen(item.action!.page, item.subject)}>{item.action.label}</button>}
        {!compact && onAcknowledge && (done
          ? <span className="text-xs font-medium text-slate-400">Done</span>
          : <button type="button" className="rounded-md px-2 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800" onClick={onAcknowledge}>Mark as read</button>)}
      </div>
    </div>
  );
}

export function ResearchNotifications({ state, openHolding, onNavigate }: {
  state: ResearchNoticeState; openHolding?: (symbol: string) => void; onNavigate?: (page: Page) => void;
}) {
  const [category, setCategory] = useState("All");
  const [hideRead, setHideRead] = useState(false);
  const visible = state.items
    .filter((item) => category === "All" || item.category === category)
    .filter((item) => !hideRead || !state.acknowledged.includes(item.id));
  const counts = Object.fromEntries(researchCategories.map((c) => [c, state.items.filter((i) => i.category === c).length]));
  const open = (page: Page, subject: string) => {
    if (page === "stock-inspector" && openHolding && /^[A-Z0-9&-]+$/.test(subject)) openHolding(subject);
    else onNavigate?.(page);
  };
  const unreadIds = state.items.filter((i) => !state.acknowledged.includes(i.id)).map((i) => i.id);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Update type" className="flex flex-wrap gap-1.5">
          {["All", ...researchCategories.filter((c) => counts[c] > 0)].map((c) => (
            <button key={c} type="button" role="tab" aria-selected={category === c} onClick={() => setCategory(c)}
              className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset transition-colors ${category === c ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}>
              {c}{c !== "All" && <span className="ml-1 opacity-60">{counts[c]}</span>}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5 text-slate-600"><input type="checkbox" checked={hideRead} onChange={(e) => setHideRead(e.target.checked)} /> Hide read</label>
          {unreadIds.length > 0 && <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => unreadIds.forEach(state.acknowledge)}>Mark all read</button>}
          <button type="button" aria-label="Refresh updates" className="grid h-7 w-7 place-items-center rounded-md text-slate-500 hover:bg-slate-100" onClick={state.refresh}><RefreshCw size={14} /></button>
        </div>
      </div>
      {state.error && <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{state.error}</p>}
      {!state.error && state.items.length === 0 && state.checkedAt && (
        <p className="surface-card p-4 text-sm text-slate-600">You're all caught up.</p>
      )}
      {visible.map((item) => {
        const done = state.acknowledged.includes(item.id);
        return <UpdateItem key={item.id} item={item} done={done} onAcknowledge={() => state.acknowledge(item.id)} onOpen={open} />;
      })}
      {state.window && <p className="text-xs text-slate-400">Based on closing prices from {state.window.first} to {state.window.last} and the {state.window.modelMonth} model picks. Updates describe what the data shows; they are not orders.</p>}
    </div>
  );
}
