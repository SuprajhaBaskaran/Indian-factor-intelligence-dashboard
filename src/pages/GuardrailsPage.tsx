import { useEffect, useMemo, useState } from "react";
import { Ban, CheckCircle2, CircleAlert, KeyRound, LockKeyhole, LogOut, PauseCircle, PlayCircle, ShieldCheck, TriangleAlert } from "lucide-react";
import { PageHeader, Panel } from "@/components/Pro";
import { useAuth } from "@/lib/auth";
import { getSnapshotStatus } from "@/lib/data";
import { inr, pctText } from "@/lib/format";
import { activeGuardrailCount, NO_GUARDRAILS, setGuardrails, useGuardrails, type Guardrails } from "@/lib/guardrails";
import { buildHoldingsResearch, RESEARCH_FEE, RESEARCH_MINIMUM_ORDER } from "@/lib/holdingsResearch";
import { portfolioRules } from "@/lib/portfolioEngine";
import { sizeBand } from "@/lib/sizeBands";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { readUserExperience } from "@/lib/userExperience";
import { useUserData, type UserHolding } from "@/lib/userData";

type Status = "pass" | "warn" | "fail" | "info";
const STATUS: Record<Status, { icon: typeof CheckCircle2; tone: string; label: string }> = {
  pass: { icon: CheckCircle2, tone: "text-gain", label: "OK" },
  warn: { icon: TriangleAlert, tone: "text-amber-600", label: "Review" },
  fail: { icon: CircleAlert, tone: "text-loss", label: "Breached" },
  info: { icon: CircleAlert, tone: "text-slate-400", label: "Info" },
};

function StatusIcon({ status }: { status: Status }) {
  const { icon: Icon, tone, label } = STATUS[status];
  return <span className={`inline-flex items-center gap-1 text-xs font-semibold ${tone}`}><Icon size={15} aria-hidden />{label}</span>;
}

const maskEmail = (email: string | null) => {
  if (!email || !email.includes("@")) return "—";
  const [name, domain] = email.split("@");
  return `${name.slice(0, 2)}${"•".repeat(Math.max(2, name.length - 2))}@${domain}`;
};
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function GuardrailsPage() {
  const { user } = useAuth();
  const guardrails = useGuardrails();
  const preference = (user && readUserExperience(user.id)?.riskPreference) || "moderate";
  const model = portfolioRules[preference];
  const userData = useUserData();
  const [holdings, setHoldings] = useState<UserHolding[]>([]);
  const [cash, setCash] = useState(0);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    userData.getPortfolioState()
      .then(({ holdings: saved, cash: savedCash }) => { if (live) { setHoldings(saved.filter((h) => h.quantity > 0)); setCash(savedCash); setLoaded(true); } })
      .catch(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, [userData]);

  const active = activeGuardrailCount(guardrails);
  const checks = usePortfolioChecks(holdings, cash, guardrails, model, loaded);
  const passing = checks.filter((c) => c.status === "pass").length;
  const scored = checks.filter((c) => c.status !== "info").length;

  return (
    <div className="space-y-6">
      <PageHeader title="Guardrails"
        subtitle="Limits that keep your plans inside the risk you choose, checks on your portfolio and account, and the safeguards real trading platforms use."
        right={<span className="pill pill-neutral"><LockKeyhole size={13} aria-hidden className="mr-1" />Research only · cannot place orders</span>} />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Summary icon={Ban} title="Orders and money" value="Not possible" tone="text-gain"
          detail="This app has no broker link. It cannot place orders, move money or see your bank account." />
        <Summary icon={guardrails.paused ? PauseCircle : PlayCircle} title="New buys" value={guardrails.paused ? "Paused" : "Allowed"} tone={guardrails.paused ? "text-amber-600" : "text-gain"}
          detail={guardrails.paused ? "Plans show no buys until you resume." : "Plans may suggest buys, inside your limits."} />
        <Summary icon={ShieldCheck} title="Your limits" value={active ? `${active} set` : "Model defaults"} tone="text-slate-900"
          detail={active ? "Applied to every plan on My Plan." : `Using the ${preference} profile limits.`} />
        <Summary icon={CheckCircle2} title="Portfolio checks" value={loaded ? (scored ? `${passing} of ${scored} OK` : "No holdings") : "Checking…"} tone={passing === scored ? "text-gain" : "text-amber-600"}
          detail="Your saved holdings against the limits below." />
      </div>

      <LimitsPanel guardrails={guardrails} model={model} preference={preference} />

      <Panel title="Checks on your portfolio" subtitle={loaded ? `${holdings.length} saved holdings · ${inr(cash)} cash · latest observed closes` : "Loading your saved portfolio…"}>
        {loaded && !holdings.length
          ? <p className="text-sm text-slate-500">No saved holdings yet. Add them on My Plan and the checks run here.</p>
          : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead><tr className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="py-2 text-left font-semibold">Check</th><th className="py-2 text-left font-semibold">Now</th>
                  <th className="py-2 text-left font-semibold">Limit</th><th className="py-2 text-left font-semibold">Status</th>
                </tr></thead>
                <tbody>{checks.map((c) => (
                  <tr key={c.name} className="border-b border-slate-100 align-top last:border-0">
                    <td className="py-2.5 pr-3"><p className="font-semibold text-slate-900">{c.name}</p><p className="text-xs text-slate-500">{c.detail}</p></td>
                    <td className="py-2.5 pr-3 tabular-nums text-slate-800">{c.now}</td>
                    <td className="py-2.5 pr-3 tabular-nums text-slate-600">{c.limit}</td>
                    <td className="py-2.5"><StatusIcon status={c.status} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
      </Panel>

      <AccountSecurity />

      <Panel title="Safeguards built into this app" subtitle="Always on, whatever limits you set">
        <ul className="grid gap-3 text-sm md:grid-cols-2">
          {[
            ["No order or payment path", "Plans are suggestions you carry out at your own broker. Nothing here can trade, transfer money or read bank details."],
            ["Model position limits", `At most ${(portfolioRules.aggressive.holding * 100).toFixed(0)}% in one stock and ${(portfolioRules.aggressive.sector * 100).toFixed(0)}% in one sector for the boldest profile; yours (${preference}) is ${(model.holding * 100).toFixed(1)}% and ${(model.sector * 100).toFixed(0)}%.`],
            ["Cash reserve", `${(model.reserve * 100).toFixed(0)}% of the portfolio is kept as cash for your profile and never planned into buys.`],
            ["Costs and order size", `Plans assume ${(RESEARCH_FEE * 100).toFixed(2)}% costs on every buy and sell and skip orders under ${inr(RESEARCH_MINIMUM_ORDER)}.`],
            ["Settled cash only", "Money from a sale is not counted until it settles, so a plan never relies on cash you do not have yet."],
            ["Verified data", `Model data loads only after its checksums match the published snapshot${getSnapshotStatus()?.manifest.information_cutoff ? ` (cutoff ${getSnapshotStatus()!.manifest.information_cutoff.slice(0, 10)})` : ""}. If it fails, figures are withheld rather than shown.`],
            ["Stock splits flagged", "A sudden one-day fall that looks like a split or bonus is flagged, and the starter plan skips that stock."],
            ["Research labels", "Nifty 500 picks and past results are marked as research, with how they were tested, so they are not mistaken for advice."],
          ].map(([title, text]) => (
            <li key={title} className="flex gap-2.5"><CheckCircle2 size={16} className="mt-0.5 shrink-0 text-gain" aria-hidden />
              <span><span className="font-semibold text-slate-900">{title}.</span> <span className="text-slate-600">{text}</span></span></li>
          ))}
        </ul>
      </Panel>

      <Panel title="How real trading platforms protect you" subtitle="What Indian brokers, depositories and exchanges do, and what to do yourself when you place the trades">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-500">
              <th className="w-1/4 py-2 text-left font-semibold">Safeguard</th><th className="py-2 text-left font-semibold">How it works</th><th className="w-1/3 py-2 text-left font-semibold">Your action</th>
            </tr></thead>
            <tbody>{[
              ["Two-step login", "Brokers ask for a second factor (an authenticator code or OTP) on top of your password.", "Use an authenticator app, not SMS where possible. Never share a code with anyone, including 'support' callers."],
              ["Sell authorisation", "Selling shares from your demat needs your authorisation: a CDSL TPIN/OTP (eDIS) or a DDPI you signed with your broker.", "Treat the TPIN like a bank PIN. Only sign a DDPI with a broker you trust."],
              ["Own bank account only", "Money can only come in from, and go out to, bank accounts registered in your name with the broker.", "Never pay a person or 'agent' to trade for you, and never use someone else's account."],
              ["Trade confirmations", "The exchange and depository send you SMS and email for trades and demat debits, separately from your broker.", "Read them. A trade or debit you did not make means: call your broker and report it at once."],
              ["Price bands and surveillance", "Exchanges limit how far a stock can move in a day and put risky stocks on surveillance lists (ASM/GSM) with stricter rules.", "Be careful with stocks hitting circuits or on surveillance lists, often smaller companies."],
              ["T+1 settlement", "Shares and money settle the next working day after the trade.", "Do not plan to spend sale money on the same day; this app's plans already assume that."],
              ["Registered advice only", "Investment advice and research must come from SEBI-registered advisers or research analysts.", "Check registration on SEBI's site. Ignore stock tips from WhatsApp or Telegram groups and promises of fixed returns."],
              ["Kill switch and limits", "Many brokers let you set order limits or switch off trading in a segment for a while.", "Use them, along with the limits on this page, if you want a cooling-off period."],
            ].map(([a, b, c]) => (
              <tr key={a} className="border-b border-slate-100 align-top last:border-0">
                <td className="py-2.5 pr-3 font-semibold text-slate-900">{a}</td><td className="py-2.5 pr-3 text-slate-600">{b}</td><td className="py-2.5 text-slate-700">{c}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-500">General information about how Indian markets work, not legal advice. Your broker's own rules and SEBI's current circulars are what apply.</p>
      </Panel>
    </div>
  );
}

function Summary({ icon: Icon, title, value, detail, tone }: { icon: typeof Ban; title: string; value: string; detail: string; tone: string }) {
  return (
    <div className="surface-card p-4">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500"><Icon size={14} aria-hidden />{title}</div>
      <p className={`mt-1.5 text-lg font-semibold ${tone}`}>{value}</p>
      <p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p>
    </div>
  );
}

/* ── Limits form ──────────────────────────────────────────────────────── */

type Field = "maxStock" | "maxSector" | "maxSmall" | "maxNewMoney" | "minReserve";
const toText = (g: Guardrails, f: Field) => g[f] === null ? "" : f === "maxNewMoney" ? String(g[f]) : String(+(g[f]! * 100).toFixed(2));

function LimitsPanel({ guardrails, model, preference }: { guardrails: Guardrails; model: { holding: number; sector: number; reserve: number }; preference: string }) {
  const fields: { key: Field; label: string; unit: "%" | "₹"; hint: string; placeholder: string; max: number }[] = [
    { key: "maxStock", label: "Largest single stock", unit: "%", max: 100, placeholder: `${(model.holding * 100).toFixed(1)} (model)`, hint: "Plans never take one stock above this share of your portfolio." },
    { key: "maxSector", label: "Largest sector", unit: "%", max: 100, placeholder: `${(model.sector * 100).toFixed(0)} (model)`, hint: "Buys stop once a sector reaches this share." },
    { key: "maxSmall", label: "Smaller companies", unit: "%", max: 100, placeholder: "No limit", hint: "Companies outside NSE's top 250 (the Small tag). 0 keeps them out entirely." },
    { key: "maxNewMoney", label: "New money per plan", unit: "₹", max: 1e9, placeholder: "No limit", hint: "Total buys one plan may suggest, whatever cash you have." },
    { key: "minReserve", label: "Cash always kept", unit: "%", max: 90, placeholder: `${(model.reserve * 100).toFixed(0)} (model)`, hint: "Never planned into buys. Can only be raised above the model's reserve." },
  ];
  const [draft, setDraft] = useState<Record<Field, string>>(() => Object.fromEntries(fields.map((f) => [f.key, toText(guardrails, f.key)])) as Record<Field, string>);
  const [saved, setSaved] = useState(false);
  const errors = Object.fromEntries(fields.map((f) => {
    const t = draft[f.key].trim();
    if (!t) return [f.key, ""];
    const n = Number(t);
    if (!Number.isFinite(n) || n < 0) return [f.key, "Enter a positive number"];
    if (f.key !== "maxSmall" && f.key !== "minReserve" && n === 0) return [f.key, "Must be above 0"];
    if (n > f.max) return [f.key, `At most ${f.unit === "%" ? `${f.max}%` : inr(f.max)}`];
    return [f.key, ""];
  })) as Record<Field, string>;
  const invalid = Object.values(errors).some(Boolean);
  const parsed = (f: Field) => { const t = draft[f].trim(); if (!t) return null; const n = Number(t); return f === "maxNewMoney" ? n : n / 100; };
  const save = (paused = guardrails.paused) => {
    setGuardrails({ paused, maxStock: parsed("maxStock"), maxSector: parsed("maxSector"), maxSmall: parsed("maxSmall"), maxNewMoney: parsed("maxNewMoney"), minReserve: parsed("minReserve") });
    setSaved(true); setTimeout(() => setSaved(false), 2500);
  };

  return (
    <Panel title="Your trading limits" subtitle={`Applied to every plan on My Plan, on top of the model's ${preference} limits · saved in this browser${guardrails.updatedAt ? ` · last changed ${when(guardrails.updatedAt)}` : ""}`}
      right={
        <button type="button" onClick={() => save(!guardrails.paused)}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${guardrails.paused ? "bg-gain text-white hover:opacity-90" : "border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"}`}>
          {guardrails.paused ? <><PlayCircle size={14} aria-hidden />Resume new buys</> : <><PauseCircle size={14} aria-hidden />Pause all new buys</>}
        </button>
      }>
      {guardrails.paused && <p role="status" className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><span className="font-semibold">New buys are paused.</span> My Plan still shows your holdings and any sells, but suggests no buys until you resume. A cooling-off switch like a broker's kill switch.</p>}
      <form onSubmit={(e) => { e.preventDefault(); if (!invalid) save(); }}>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {fields.map((f) => (
            <label key={f.key} className="block text-sm">
              <span className="font-medium text-slate-800">{f.label}</span>
              <div className={`mt-1 flex items-center rounded-md border bg-white focus-within:ring-2 focus-within:ring-brand-500 ${errors[f.key] ? "border-loss" : "border-slate-300"}`}>
                {f.unit === "₹" && <span className="pl-3 text-slate-400">₹</span>}
                <input aria-label={f.label} inputMode="decimal" className="w-full border-0 bg-transparent px-3 py-2 tabular-nums focus:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0"
                  value={draft[f.key]} placeholder={f.placeholder} onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))} />
                {f.unit === "%" && <span className="pr-3 text-slate-400">%</span>}
              </div>
              <span className={`mt-1 block text-xs ${errors[f.key] ? "text-loss" : "text-slate-500"}`}>{errors[f.key] || f.hint}</span>
            </label>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="submit" disabled={invalid} className="btn-primary disabled:cursor-not-allowed disabled:opacity-50">Save limits</button>
          <button type="button" className="btn-ghost" onClick={() => { setDraft({ maxStock: "", maxSector: "", maxSmall: "", maxNewMoney: "", minReserve: "" }); setGuardrails({ ...NO_GUARDRAILS, paused: guardrails.paused }); }}>Use model defaults</button>
          {saved && <span role="status" className="text-xs font-semibold text-gain">Saved. My Plan now uses these limits.</span>}
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-500">Your limits can only make plans more careful: when a limit is looser than the model's, the model's limit still applies. Buys a limit stops show as "Held back" on My Plan with the reason.</p>
      </form>
    </Panel>
  );
}

/* ── Portfolio checks ─────────────────────────────────────────────────── */

interface Check { name: string; detail: string; now: string; limit: string; status: Status }

function usePortfolioChecks(holdings: UserHolding[], cash: number, g: Guardrails, model: { holding: number; sector: number; reserve: number }, loaded: boolean): Check[] {
  return useMemo(() => {
    if (!loaded || !holdings.length) return [];
    const research = buildHoldingsResearch(holdings.map((h) => ({ symbol: h.symbol, quantity: h.quantity, avgPrice: h.avgPrice ?? undefined })));
    const stocks = research?.stocks ?? [];
    const nav = stocks.reduce((s, x) => s + x.value, cash);
    if (!(nav > 0)) return [];
    const holdLimit = Math.min(model.holding, g.maxStock ?? Infinity);
    const sectorLimit = Math.min(model.sector, g.maxSector ?? Infinity);
    const reserveLimit = Math.max(model.reserve, g.minReserve ?? 0);
    const top = [...stocks].sort((a, b) => b.value - a.value)[0];
    const sectors = new Map<string, number>();
    for (const s of stocks) sectors.set(s.sector, (sectors.get(s.sector) ?? 0) + s.value);
    const topSector = [...sectors].sort((a, b) => b[1] - a[1])[0];
    const small = stocks.filter((s) => sizeBand(s.symbol) === "Small").reduce((s, x) => s + x.value, 0);
    const over = stocks.filter((s) => s.value / nav > holdLimit + 1e-9);
    const split = stocks.filter((s) => s.corporateActionSuspected).map((s) => s.symbol);
    const level = (value: number, limit: number): Status => value <= limit + 1e-9 ? "pass" : value <= limit * 1.25 ? "warn" : "fail";
    const checks: Check[] = [
      { name: "Largest single stock", detail: top ? `${top.symbol}${over.length > 1 ? `; ${over.length} stocks above the limit` : ""}` : "—",
        now: top ? pctText(top.value / nav, 1).replace("+", "") : "—", limit: pctText(holdLimit, 1).replace("+", ""), status: top ? level(top.value / nav, holdLimit) : "info" },
      { name: "Largest sector", detail: topSector?.[0] ?? "—", now: topSector ? pctText(topSector[1] / nav, 1).replace("+", "") : "—",
        limit: pctText(sectorLimit, 0).replace("+", ""), status: topSector ? level(topSector[1] / nav, sectorLimit) : "info" },
      { name: "Cash kept aside", detail: `${inr(cash)} of ${inr(nav)}`, now: pctText(cash / nav, 1).replace("+", ""), limit: `at least ${pctText(reserveLimit, 0).replace("+", "")}`,
        status: cash / nav >= reserveLimit - 1e-9 ? "pass" : cash / nav >= reserveLimit * 0.5 ? "warn" : "fail" },
      { name: "Smaller companies", detail: "Outside NSE's top 250 (Small tag)", now: pctText(small / nav, 1).replace("+", ""),
        limit: g.maxSmall === null ? "No limit set" : pctText(g.maxSmall, 0).replace("+", ""), status: g.maxSmall === null ? "info" : level(small / nav, g.maxSmall) },
      { name: "Spread across stocks", detail: "Fewer than 8 stocks leaves you exposed to one company's news", now: `${stocks.length} stocks`, limit: "8 or more",
        status: stocks.length >= 8 ? "pass" : stocks.length >= 5 ? "warn" : "fail" },
      { name: "Prices available", detail: research?.unpriced.length ? `No recent close for ${research.unpriced.join(", ")}` : "Every holding has a recent close",
        now: `${stocks.length} of ${stocks.length + (research?.unpriced.length ?? 0)}`, limit: "All", status: research?.unpriced.length ? "warn" : "pass" },
      { name: "Possible split or bonus", detail: split.length ? `${split.join(", ")}: check the quantity at your broker` : "No sudden one-day falls that look like a split",
        now: split.length ? `${split.length} flagged` : "None", limit: "None", status: split.length ? "warn" : "pass" },
    ];
    return checks;
  }, [holdings, cash, g, model, loaded]);
}

/* ── Account security ─────────────────────────────────────────────────── */

function AccountSecurity() {
  const { user, isDevelopmentUser } = useAuth();
  const [mfa, setMfa] = useState<"checking" | "on" | "off" | "unknown">("checking");
  const [events, setEvents] = useState<{ event_type: string; event_timestamp: string }[] | null>(null);
  const [signOutState, setSignOutState] = useState<"idle" | "working" | "done" | "error">("idle");
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !user) { setMfa("unknown"); setEvents([]); return; }
    let live = true;
    supabase.auth.mfa.listFactors()
      .then(({ data, error }) => { if (live) setMfa(error ? "unknown" : (data?.totp ?? []).some((f) => f.status === "verified") ? "on" : "off"); })
      .catch(() => { if (live) setMfa("unknown"); });
    Promise.resolve(supabase.from("audit_events").select("event_type,event_timestamp").eq("user_id", user.id).order("event_timestamp", { ascending: false }).limit(8))
      .then(({ data, error }) => { if (live) setEvents(error ? [] : (data ?? []) as { event_type: string; event_timestamp: string }[]); })
      .catch(() => { if (live) setEvents([]); });
    return () => { live = false; };
  }, [user]);

  const signOutOthers = async () => {
    if (!supabase) return;
    setSignOutState("working");
    try {
      const { error } = await supabase.auth.signOut({ scope: "others" });
      setSignOutState(error ? "error" : "done");
    } catch { setSignOutState("error"); }
  };

  const rows: { label: string; value: string; status: Status; note: string }[] = [
    { label: "Signed in as", value: maskEmail(user?.email ?? null), status: "info", note: isDevelopmentUser ? "Local development account." : "Your login email, partly hidden on screen." },
    { label: "Two-step login", value: mfa === "checking" ? "Checking…" : mfa === "on" ? "On" : mfa === "off" ? "Not set up" : "Not available here", status: mfa === "on" ? "pass" : mfa === "off" ? "warn" : "info",
      note: mfa === "off" ? "Your account here uses a password only. It holds no money, but set up two-step login at your broker without fail." : "An authenticator code on top of your password." },
    { label: "Broker or bank link", value: "None", status: "pass", note: "Nothing to steal that could move money: no broker keys, bank details or card numbers are stored." },
    { label: "Where your data lives", value: "Your account", status: "info", note: "Holdings and plans are saved to your account; you need to sign in to see them. Guardrail limits stay in this browser." },
  ];

  return (
    <Panel title="Account security" subtitle="Your login to this dashboard"
      right={isSupabaseConfigured && user ? (
        <button type="button" onClick={signOutOthers} disabled={signOutState === "working"}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
          <LogOut size={14} aria-hidden />{signOutState === "working" ? "Signing out…" : "Sign out other devices"}
        </button>
      ) : undefined}>
      {signOutState === "done" && <p role="status" className="mb-3 text-xs font-semibold text-gain">Done. Every other browser and device signed in to your account has been signed out; this one stays signed in.</p>}
      {signOutState === "error" && <p role="alert" className="mb-3 text-xs font-semibold text-loss">Could not sign out other devices. Try again, or change your password.</p>}
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <ul className="divide-y divide-slate-100">
          {rows.map((r) => (
            <li key={r.label} className="flex items-start justify-between gap-3 py-2.5">
              <div><p className="text-sm font-semibold text-slate-900">{r.label}</p><p className="text-xs leading-5 text-slate-500">{r.note}</p></div>
              <div className="shrink-0 text-right"><p className="text-sm font-semibold text-slate-800">{r.value}</p>{r.status !== "info" && <StatusIcon status={r.status} />}</div>
            </li>
          ))}
        </ul>
        <div>
          <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900"><KeyRound size={15} aria-hidden />Recent sign-ins</p>
          {events === null ? <p className="mt-2 text-xs text-slate-500">Loading…</p>
            : events.length ? (
              <ul className="mt-2 space-y-1.5 text-xs">{events.map((e, i) => (
                <li key={i} className="flex justify-between gap-3 rounded bg-slate-50 px-2.5 py-1.5"><span className="font-semibold capitalize text-slate-700">{e.event_type.replace(/_/g, " ")}</span><span className="tabular-nums text-slate-500">{when(e.event_timestamp)}</span></li>
              ))}</ul>
            )
            : <p className="mt-2 text-xs leading-5 text-slate-500">No sign-in history is available to your account here. Sign-ins and sign-outs are recorded in the admin audit log.</p>}
          <p className="mt-3 text-xs leading-5 text-slate-500">See a sign-in you do not recognise? Use "Sign out other devices" and change your password.</p>
        </div>
      </div>
    </Panel>
  );
}
