/**
 * User data persistence layer.
 *
 * Provides a unified API for user-specific data (holdings, cash, watchlists,
 * preferences, trade plans) through Supabase.
 *
 * User data is persisted through Supabase and protected by Row Level Security.
 *
 * The model/research data (market data, factor data, regime, allocations)
 * is NOT stored here — it remains in the global JSON files.
 */

import { supabase, isSupabaseConfigured } from "./supabase";
import { useAuth } from "./auth";
import { useMemo } from "react";
import { commitPortfolio, commitProposal, readPortfolio, type PortfolioRpc } from "./portfolioPersistence";
import type { evaluatePortfolio } from "./portfolioEngine";

// ── Types ──────────────────────────────────────────────────────────────────

export interface UserHolding {
  symbol: string;
  quantity: number;
  avgPrice?: number;
}

export interface UserCash {
  amount: number;
}

export interface WatchlistItem {
  symbol: string;
}

export interface UserPreferences {
  preferredCapital?: number;
  riskPreference: "conservative" | "moderate" | "aggressive";
}

export interface TradePlanRecord {
  id: string;
  generatedAt: string;
  action: string;
  status: string;
  signalDate: string;
  items: TradePlanItemRecord[];
}

export interface TradePlanItemRecord {
  symbol: string;
  currentQuantity: number;
  targetQuantity: number;
  executableQuantity: number;
  action: string;
  reason: string;
}

// ── Unified API ────────────────────────────────────────────────────────────

interface HoldingRow {
  symbol: string;
  quantity: string | number;
  avg_price: string | number | null;
}

interface CashRow {
  amount: string | number;
}

interface TradePlanRow {
  id: string;
  generated_at: string;
  action: string;
  status: string;
  signal_date: string;
}

interface TradePlanItemRow {
  symbol: string;
  current_quantity: string | number;
  target_quantity: string | number;
  executable_quantity: string | number;
  action: string;
  reason: string;
}

export function useUserData() {
  const { user } = useAuth();
  const userId = user?.id;
  const requireBackend = () => {
    if (!supabase || !isSupabaseConfigured || !userId) throw new Error("Sign in to use saved portfolio data.");
  };

  // ── Holdings ────────────────────────────────────────────────────────────

  const getHoldings = async (): Promise<UserHolding[]> => {
    requireBackend();
    if (supabase && userId) {
      const { data, error } = await supabase
        .from("portfolio_holdings")
        .select("symbol, quantity, avg_price")
        .eq("portfolio_id", await getDefaultPortfolioId(userId));
      if (error) throw error;
      return (data || []).map((r: HoldingRow) => ({
        symbol: r.symbol,
        quantity: Number(r.quantity),
        avgPrice: r.avg_price ? Number(r.avg_price) : undefined,
      }));
    }
    return [];
  };

  const rpc: PortfolioRpc = (name,payload) => supabase!.rpc(name,payload);
  const getPortfolioState = async () => {
    requireBackend();
    const id = await getDefaultPortfolioId(userId!);
    const state = await readPortfolio(rpc, id, async () => {
      const [holdings,cash] = await Promise.all([getHoldings(),getCash()]);
      return {holdings,cash};
    });
    return {...state,portfolioId:id};
  };
  const savePortfolio = async (holdings: UserHolding[], cash: number, version: number|null) => {
    requireBackend();
    return commitPortfolio(rpc, await getDefaultPortfolioId(userId!), holdings, cash, version);
  };
  const saveHoldings = async (holdings: UserHolding[], state?: {cash:number;version:number|null}) => {
    if (!state) throw new Error("Load the versioned portfolio before replacing holdings.");
    await savePortfolio(holdings,state.cash,state.version);
  };

  // ── Cash ────────────────────────────────────────────────────────────────

  const getCash = async (): Promise<number> => {
    requireBackend();
    if (supabase && userId) {
      const { data, error } = await supabase
        .from("cash_balances")
        .select("amount")
        .eq("portfolio_id", await getDefaultPortfolioId(userId));
      if (error) throw error;
      const row = data?.[0] as CashRow | undefined;
      return row?.amount ? Number(row.amount) : 0;
    }
    return 0;
  };

  // ── Watchlist ───────────────────────────────────────────────────────────

interface WatchlistItemRow {
  symbol: string;
}

  const getWatchlist = async (create = true): Promise<WatchlistItem[]> => {
    requireBackend();
    if (supabase && userId) {
      const existing = create ? null : await supabase.from("watchlists").select("id").eq("user_id",userId).limit(1);
      if (existing?.error) throw existing.error;
      const id = create ? await getDefaultWatchlistId(userId) : existing?.data?.[0]?.id;
      if (!id) return [];
      const { data, error } = await supabase
        .from("watchlist_items")
        .select("symbol")
        .eq("watchlist_id", id);
      if (error) throw error;
      return (data || []).map((r: WatchlistItemRow) => ({ symbol: r.symbol }));
    }
    return [];
  };

  const saveWatchlist = async (items: WatchlistItem[]): Promise<void> => {
    requireBackend();
    const symbols = [...new Set(items.map(item=>item.symbol.trim().toUpperCase()))];
    if (symbols.some(symbol=>!/^[A-Z0-9][A-Z0-9&-]{0,29}$/.test(symbol))) throw new Error("Invalid watchlist symbol.");
    const {error} = await rpc("replace_watchlist_v3", {p_watchlist:await getDefaultWatchlistId(userId!),p_symbols:symbols});
    if (error) throw new Error("Watchlist was not saved. The transactional interface is required.");
  };

  // ── Preferences ─────────────────────────────────────────────────────────

  const getPreferences = async (): Promise<UserPreferences> => {
    requireBackend();
    if (supabase && userId) {
      const { data, error } = await supabase
        .from("user_preferences")
        .select("preferred_capital, risk_preference")
        .eq("user_id", userId);
      if (error) throw error;
      return {
        preferredCapital: data?.[0]?.preferred_capital ? Number(data[0].preferred_capital) : undefined,
        riskPreference: data?.[0]?.risk_preference || "moderate",
      };
    }
    return { riskPreference: "moderate" };
  };

  const savePreferences = async (prefs: UserPreferences): Promise<void> => {
    requireBackend();
    if (supabase && userId) {
      const { error } = await supabase
        .from("user_preferences")
        .upsert({
          user_id: userId,
          preferred_capital: prefs.preferredCapital || null,
          risk_preference: prefs.riskPreference,
        });
      if (error) throw error;
      return;
    }
  };

  // ── Trade Plans ─────────────────────────────────────────────────────────

  const getTradePlans = async (): Promise<TradePlanRecord[]> => {
    requireBackend();
    if (supabase && userId) {
      const { data: plans, error: plansError } = await supabase
        .from("trade_plans")
        .select("id, generated_at, action, status, signal_date")
        .eq("user_id", userId)
        .order("generated_at", { ascending: false })
        .limit(20);
      if (plansError) throw plansError;
      const records: TradePlanRecord[] = [];
      for (const plan of (plans || []) as TradePlanRow[]) {
        const { data: items, error: itemsError } = await supabase
          .from("trade_plan_items")
          .select("symbol, current_quantity, target_quantity, executable_quantity, action, reason")
          .eq("trade_plan_id", plan.id);
        if (itemsError) throw itemsError;
        records.push({
          id: plan.id,
          generatedAt: plan.generated_at,
          action: plan.action,
          status: plan.status,
          signalDate: plan.signal_date,
          items: (items || []).map((item: TradePlanItemRow) => ({
            symbol: item.symbol,
            currentQuantity: Number(item.current_quantity),
            targetQuantity: Number(item.target_quantity),
            executableQuantity: Number(item.executable_quantity),
            action: item.action,
            reason: item.reason,
          })),
        });
      }
      return records;
    }
    return [];
  };

  const saveTradePlan = async (assessment: ReturnType<typeof evaluatePortfolio>, idempotencyKey: string) => {
    requireBackend();
    return commitProposal(rpc,await getDefaultPortfolioId(userId!),assessment,idempotencyKey);
  };

  // The callbacks close over the authenticated user's ID. Keep the API stable
  // while that identity is unchanged so consumer effects do not reload data.
  return useMemo(() => ({
    getHoldings,
    saveHoldings,
    getCash,
    getPortfolioState,
    savePortfolio,
    getWatchlist,
    saveWatchlist,
    getPreferences,
    savePreferences,
    getTradePlans,
    saveTradePlan,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [userId]);
}

// ── Helper functions ───────────────────────────────────────────────────────

interface PortfolioRow {
  id: string;
}

interface WatchlistRow {
  id: string;
}

const portfolioIdCache = new Map<string, Promise<string>>();
const watchlistIdCache = new Map<string, Promise<string>>();

async function getDefaultPortfolioId(userId: string): Promise<string> {
  if (!supabase) return "";
  let pending = portfolioIdCache.get(userId);
  if (!pending) {
    pending = (async () => {
      const { data, error: lookupError } = await supabase!.from("portfolios").select("id").eq("user_id", userId).limit(1);
      if (lookupError) throw lookupError;
      if (data?.length) return (data[0] as PortfolioRow).id;
      const { data: created, error } = await supabase!.from("portfolios").insert({ user_id: userId, name: "My Portfolio" }).select("id").single();
      if (error || !created) throw new Error("Could not create default portfolio");
      return (created as PortfolioRow).id;
    })();
    portfolioIdCache.set(userId, pending);
    pending.catch(() => portfolioIdCache.delete(userId));
  }
  return pending;
}

async function getDefaultWatchlistId(userId: string): Promise<string> {
  if (!supabase) return "";
  let pending = watchlistIdCache.get(userId);
  if (!pending) {
    pending = (async () => {
      const { data, error: lookupError } = await supabase!.from("watchlists").select("id").eq("user_id", userId).limit(1);
      if (lookupError) throw lookupError;
      if (data?.length) return (data[0] as WatchlistRow).id;
      const { data: created, error } = await supabase!.from("watchlists").insert({ user_id: userId, name: "My Watchlist" }).select("id").single();
      if (error || !created) throw new Error("Could not create default watchlist");
      return (created as WatchlistRow).id;
    })();
    watchlistIdCache.set(userId, pending);
    pending.catch(() => watchlistIdCache.delete(userId));
  }
  return pending;
}
