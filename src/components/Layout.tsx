import { useState } from "react";
import type { ReactNode } from "react";
import {
  Activity, Bell, BriefcaseBusiness, ChartNoAxesCombined, LayoutDashboard,
  LogOut, Menu, Search, Settings, ShieldCheck, TrendingUp, X,
  LockKeyhole,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { getSnapshotStatus } from "@/lib/data";

export type PageId =
  | "command-center"
  | "market-view"
  | "trade-plan"
  | "my-portfolio"
  | "stock-inspector"
  | "notifications"
  | "performance-trust"
  | "advanced-research"
  | "guardrails"
  | "admin-status";

type Props = {
  currentPage: PageId;
  onNavigate: (page: PageId) => void;
  isAdmin: boolean;
  unread?: number;
  children: ReactNode;
};

const navigation: { id: PageId; label: string; icon: typeof LayoutDashboard; section: "Trade" | "Research" | "System"; adminOnly?: boolean }[] = [
  { id: "command-center", label: "Home", icon: LayoutDashboard, section: "Trade" },
  { id: "market-view", label: "Market", icon: TrendingUp, section: "Trade" },
  { id: "trade-plan", label: "My Plan", icon: ChartNoAxesCombined, section: "Trade" },
  { id: "my-portfolio", label: "Portfolio", icon: BriefcaseBusiness, section: "Trade" },
  { id: "stock-inspector", label: "Stocks", icon: Search, section: "Research" },
  { id: "performance-trust", label: "Trust", icon: ShieldCheck, section: "Research" },
  { id: "advanced-research", label: "Research", icon: Activity, section: "Research" },
  { id: "guardrails", label: "Guardrails", icon: LockKeyhole, section: "System" },
  { id: "admin-status", label: "Admin Status", icon: Settings, section: "System", adminOnly: true },
];

function Brand() {
  return (
    <div className="flex h-16 items-center gap-3 px-5">
      <span className="grid h-8 w-8 place-items-center rounded-md bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-sm">
        <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 14l4-4 3 3 7-7" /><path d="M13 6h4v4" />
        </svg>
      </span>
      <span>
        <span className="block text-sm font-semibold tracking-tight text-white">Factor Intel</span>
        <span className="block text-[11px] text-slate-400">Trading Assistant</span>
      </span>
    </div>
  );
}

function SideNav({ items, currentPage, go, label }: { items: typeof navigation; currentPage: PageId; go: (page: PageId) => void; label: string }) {
  const sections = [...new Set(items.map((item) => item.section))];
  return (
    <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label={label}>
      {sections.map((section) => (
        <div key={section} className="mb-5">
          <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">{section}</p>
          <div className="space-y-0.5">
            {items.filter((item) => item.section === section).map(({ id, label: text, icon: Icon }) => {
              const active = currentPage === id;
              return (
                <button key={id} onClick={() => go(id)} aria-current={active ? "page" : undefined}
                  className={`group relative flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-[13px] transition-colors ${active ? "bg-white/[0.08] font-semibold text-white" : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-100"}`}>
                  {active && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brand-400" />}
                  <Icon size={16} className={active ? "text-brand-300" : "text-slate-500 group-hover:text-slate-300"} />
                  {text}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

function SideFooter({ signedIn, signOut }: { signedIn: boolean; signOut: () => void }) {
  return (
    <div className="border-t border-white/5 px-5 py-4 text-[11px] leading-5 text-slate-500">
      <p>Mode: Monthly + EOD overlay</p>
      <p>Data: Indian SQLite/CSV</p>
      {signedIn && <button onClick={signOut} className="mt-2 flex items-center gap-1.5 text-slate-400 hover:text-white"><LogOut size={12} /> Sign out</button>}
    </div>
  );
}

export function Layout({ currentPage, onNavigate, isAdmin, children, unread=0 }: Props) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user, signOut } = useAuth();
  const snapshot = getSnapshotStatus();
  const quoteReadiness=snapshot?.manifest.readiness.current_market_quotes;
  const observedDate=quoteReadiness?.observation_date;
  const clock=snapshot?.manifest.quote_calendar_contract;
  const now=Date.now();
  const dataCurrent=quoteReadiness?.status==="ready" && !!clock && Date.parse(clock.checkedAt)<=now && now<=Date.parse(clock.verifiedThrough);
  const freshnessText = observedDate
    ? `Market observation ${observedDate} · ${dataCurrent ? "verified current" : "dated evidence"}`
    : "Verified market observation unavailable";
  const items = navigation.filter((item) => !item.adminOnly || isAdmin);
  const current = navigation.find((item) => item.id === currentPage);
  const go = (page: PageId) => {
    onNavigate(page);
    setMobileOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#f5f7fa] text-slate-800">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col bg-ink-900 lg:flex">
        <Brand />
        <SideNav items={items} currentPage={currentPage} go={go} label="Main navigation" />
        <SideFooter signedIn={!!user} signOut={() => void signOut()} />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm lg:hidden" onClick={() => setMobileOpen(false)}>
          <aside className="flex h-full w-64 flex-col bg-ink-900" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between pr-3"><Brand /><button aria-label="Close navigation" className="rounded p-1.5 text-slate-400 hover:bg-white/5" onClick={() => setMobileOpen(false)}><X size={18} /></button></div>
            <SideNav items={items} currentPage={currentPage} go={go} label="Mobile navigation" />
            <SideFooter signedIn={!!user} signOut={() => void signOut()} />
          </aside>
        </div>
      )}

      <div className="flex min-h-screen flex-col lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <button onClick={() => setMobileOpen(true)} aria-label="Open navigation" className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"><Menu size={19} /></button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900">Indian Factor Intelligence <span className="font-normal text-slate-400">/ {current?.label ?? "Updates"}</span></p>
              <p className="hidden text-[11px] text-slate-500 sm:block">Nifty 200 Trading Assistant</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3 text-[11px] text-slate-500">
            <span className="hidden rounded border border-slate-200 bg-slate-50 px-2 py-1 font-medium text-slate-600 md:inline">Monthly Positional Model</span>
            <span className="hidden items-center gap-1.5 rounded border border-slate-200 px-2 py-1 sm:flex">
              <span className={`h-1.5 w-1.5 rounded-full ${dataCurrent ? "bg-emerald-500" : "bg-amber-500"}`} />
              <span>{freshnessText}</span>
            </span>
            <button aria-label={`Notifications, ${unread} unread`} title="Updates" className={`relative inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-colors ${currentPage === "notifications" ? "border-brand-200 bg-brand-50 text-brand-700" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`} onClick={()=>go("notifications")}>
              <Bell size={14}/>
              <span className="hidden sm:inline">Updates</span>
              {unread > 0 && <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">{unread > 99 ? "99+" : unread}</span>}
            </button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-7 sm:py-7">{children}</main>
        <footer className="border-t border-slate-200 bg-white px-4 py-3 text-center text-[11px] text-slate-400">Indian Regime/Factor/Portfolio Intelligence Dashboard - Monthly model + daily execution overlay</footer>
      </div>
    </div>
  );
}
