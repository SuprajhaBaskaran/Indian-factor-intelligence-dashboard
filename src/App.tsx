import { useEffect, useState } from "react";
import { AuthProvider, useAuth } from "@/lib/auth";
import { Layout, type PageId } from "@/components/Layout";
import { LoginPage } from "@/pages/LoginPage";
import { CommandCenterPage } from "@/pages/CommandCenterPage";
import { MarketViewPage } from "@/pages/MarketViewPage";
import { TradePlanPage } from "@/pages/TradePlanPage";
import { FinalPortfolioPage } from "@/pages/FinalPortfolioPage";
import { StockInspectorPage } from "@/pages/StockInspectorPage";
import { PerformanceTrustPage } from "@/pages/PerformanceTrustPage";
import { AdvancedResearchPage } from "@/pages/AdvancedResearchPage";
import { AdminStatusPage } from "@/pages/AdminStatusPage";
import { OnboardingPage } from "@/pages/OnboardingPage";
import { getLatestDecision, getSnapshotStatus, loadDashboardData } from "@/lib/data";
import { logBackendStatus } from "@/lib/supabase";
import { readUserExperience, saveUserExperience } from "@/lib/userExperience";
import { useUserData } from "@/lib/userData";
import { useMonitoring } from "@/lib/useMonitoring";
import { countUnread } from "@/lib/notifications";
import { HistoricalAccount, HistoricalPanel, HistoricalNotices, historicalNoticeCount } from "@/pages/HistoricalResearchPilot";
import { NotificationsPage } from "@/pages/NotificationsPage";
import { useResearchNotices } from "@/lib/researchNotices";
import { StockComparison } from "@/components/StockComparison";

const pathFor: Record<PageId, string> = {
  "command-center": "/",
  "market-view": "/market",
  "trade-plan": "/plan",
  "my-portfolio": "/portfolio",
  "stock-inspector": "/stock",
  notifications: "/notifications",
  "performance-trust": "/trust",
  "advanced-research": "/research",
  "admin-status": "/admin-status",
};

function routeFromPath(): PageId {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const pages: Record<string, PageId> = {
    "/": "command-center",
    "/market": "market-view",
    "/plan": "trade-plan",
    "/portfolio": "my-portfolio",
    "/stock": "stock-inspector",
    "/notifications": "notifications",
    "/trust": "performance-trust",
    "/research": "advanced-research",
    "/admin-status": "admin-status",
  };
  return pages[path] || "command-center";
}

function App() {
  return <AuthProvider><AppInner /></AuthProvider>;
}

function AppInner() {
  const [route, setRoute] = useState<PageId>(routeFromPath);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [accountLoadError, setAccountLoadError] = useState(false);
  const [accountAttempt, setAccountAttempt] = useState(0);
  const [needsOnboarding, setNeedsOnboarding] = useState<boolean | null>(null);
  const [accountOwner, setAccountOwner] = useState<string | undefined>();
  const { user, loading, isDevelopmentUser, isAdmin } = useAuth();
  const userData = useUserData();
  const userId = user?.id;
  const historical = import.meta.env.VITE_HISTORICAL_PRESENTATION === "1";
  const [acknowledged,setAcknowledged]=useState<string[]>([]);
  const monitoring=useMonitoring(userId,!historical && ready && accountOwner===userId && needsOnboarding===false && !accountLoadError);
  const research=useResearchNotices(userId,!historical && !isAdmin && ready && accountOwner===userId && needsOnboarding===false && !accountLoadError,route);

  useEffect(() => {
    logBackendStatus();
    let active = true;
    setReady(false);
    setError(null);
    loadDashboardData()
      .then(() => { if (active) setReady(true); })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    const onPop = () => setRoute(routeFromPath());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    let active = true;
    setAccountLoadError(false);
    if (!userId || isAdmin) {
      setAccountOwner(userId);
      setNeedsOnboarding(false);
      return () => { active = false; };
    }

    const localExperience = readUserExperience(userId);
    if (localExperience) {
      setAccountOwner(userId);
      setNeedsOnboarding(false);
      return () => { active = false; };
    }

    setNeedsOnboarding(null);
    Promise.all([userData.getPortfolioState(), userData.getPreferences()])
      .then(([{holdings,cash}, preferences]) => {
        if (!active) return;
        const hasSavedPortfolio = holdings.length > 0 || cash > 0 || Boolean(preferences.preferredCapital);
        if (hasSavedPortfolio) {
          saveUserExperience(userId, {
            hasInvestments: holdings.length > 0,
            freshMoneyAmount: cash > 0 ? cash : preferences.preferredCapital || 0,
            freshMoneyPending: holdings.length === 0 && cash > 0,
            riskPreference: preferences.riskPreference,
          });
        }
        setNeedsOnboarding(!hasSavedPortfolio);
        setAccountOwner(userId);
      })
      .catch(() => {
        if (active) setAccountLoadError(true);
      });

    return () => { active = false; };
  }, [isAdmin, userData, userId, accountAttempt]);

  useEffect(() => {
    if (!loading && userId && route === "admin-status" && !isAdmin) {
      window.history.replaceState(null, "", "/");
      setRoute("command-center");
    }
  }, [isAdmin, loading, route, userId]);

  const navigate = (page: PageId, symbol?:string) => {
    window.history.pushState(null, "", pathFor[page]+(page==="stock-inspector"&&symbol?"?symbol="+encodeURIComponent(symbol):""));
    setRoute(page);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  if (loading) return <div className="grid min-h-screen place-items-center bg-slate-50 text-sm text-slate-600">Restoring your secure session…</div>;
  if (!user) return <LoginPage configurationError={isDevelopmentUser ? "Supabase is not configured. Authentication and saved data are unavailable." : undefined} onLoginSuccess={() => { window.history.replaceState(null, "", "/"); setRoute("command-center"); }} />;
  if (error) return <div className="grid min-h-screen place-items-center bg-slate-50 p-6"><section className="max-w-md rounded-2xl border border-red-200 bg-white p-7"><h1 className="text-lg font-semibold">Published data is unavailable</h1><p className="mt-2 text-sm text-slate-600">Model values are withheld until the required data snapshots load.</p><p className="mt-3 text-xs text-slate-500">The selected market snapshot could not be verified.</p><button className="mt-5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white" onClick={() => setAttempt((value) => value + 1)}>Retry</button></section></div>;
  if (accountLoadError) return <section role="alert" className="m-8 rounded border p-4">Saved portfolio could not be verified. <button className="underline" onClick={() => setAccountAttempt((value) => value + 1)}>Retry account load</button></section>;
  if (!ready || accountOwner !== userId || needsOnboarding === null) return <div className="min-h-screen bg-slate-50 p-6"><div className="mx-auto max-w-5xl space-y-4 pt-20">{[1, 2, 3].map((item) => <div key={item} className="h-24 animate-pulse rounded-2xl bg-white shadow-sm" />)}</div></div>;
  if (needsOnboarding && !isAdmin) return <OnboardingPage user={user} onComplete={() => setNeedsOnboarding(false)} />;

  const content = route === "command-center"
    ? historical ? <HistoricalAccount home onStock={symbol=>navigate("stock-inspector",symbol)} onPlan={()=>navigate("trade-plan")} /> : <CommandCenterPage user={user} onNavigate={(page) => navigate(page === "my-plan" ? "trade-plan" : "performance-trust")} />
    : route === "market-view" ? <MarketViewPage />
    : route === "trade-plan" ? historical ? <HistoricalPanel view="planning" /> : <TradePlanPage />
    : route === "my-portfolio" ? historical ? <HistoricalAccount home={false} onStock={symbol=>navigate("stock-inspector",symbol)} onPlan={()=>navigate("trade-plan")} /> : <FinalPortfolioPage onNavigate={navigate} />
    : route === "stock-inspector" ? <>
      <StockInspectorPage />
      {!historical && !isAdmin && <StockComparison initialSymbol={new URLSearchParams(window.location.search).get("symbol")} />}
    </>
    : route === "notifications" ? historical ? <HistoricalNotices acknowledged={acknowledged} onAcknowledge={id=>setAcknowledged(ids=>[...new Set([...ids,id])])} /> : <NotificationsPage {...monitoring} research={research} openHolding={symbol=>navigate("stock-inspector",symbol)} />
    : route === "performance-trust" ? <PerformanceTrustPage />
    : route === "advanced-research" ? <AdvancedResearchPage />
    : isAdmin ? <AdminStatusPage /> : null;

  const snapshot = getSnapshotStatus();
  const decision = getLatestDecision();
  const unread=historical?historicalNoticeCount(acknowledged):countUnread(monitoring.rows)+research.unread;
  return <Layout currentPage={route} onNavigate={navigate} isAdmin={isAdmin} unread={unread}>
    <div className="mb-4 text-xs text-slate-500">
      {snapshot
        ? `Source cutoff ${snapshot.manifest.information_cutoff} · ${decision?.decision_status === "preview" ? "Preliminary research preview" : decision?.decision_status === "finalized" ? "Finalized model decision" : "Research output"}`
        : "Published historical baseline · Verified current stock execution unavailable"}
    </div>
    {historical&&<p role="note" className="mb-4 rounded border border-amber-200 bg-amber-50 p-3 text-sm font-medium">Historical Research Mode · 27 November 2026 observations · fictional account and planning only</p>}
    {(route==="command-center"||route==="my-portfolio")&&<button onClick={()=>navigate("notifications")} className="mb-4 inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 shadow-card hover:bg-slate-50">Portfolio notifications · <span className={unread?"font-semibold text-brand-700":""}>{unread} unread</span>{monitoring.error&&!research.items.length?" · monitoring unavailable":""}</button>}
    {historical&&route==="stock-inspector"&&<div className="mb-6"><HistoricalPanel view="stocks" /></div>}
    {content}
    {historical&&route==="advanced-research"&&<div className="mt-6"><HistoricalPanel view="research" /></div>}
  </Layout>;
}

export default App;
