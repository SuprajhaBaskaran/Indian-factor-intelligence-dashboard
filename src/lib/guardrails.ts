/**
 * Personal guardrails: limits the user sets on top of the model's own, applied
 * to every plan My Plan builds. Stored in this browser only. A null limit means
 * "use the model's limit for my risk profile".
 */
import { useSyncExternalStore } from "react";

export interface Guardrails {
  paused: boolean;            // no new buys in any plan
  maxStock: number | null;    // largest single stock, share of portfolio
  maxSector: number | null;   // largest sector, share of portfolio
  maxSmall: number | null;    // smaller companies (outside NSE's top 250), share of portfolio
  maxNewMoney: number | null; // ₹ of buys in one plan
  minReserve: number | null;  // cash kept aside, share of portfolio
  updatedAt: string | null;
}

export const NO_GUARDRAILS: Guardrails = { paused: false, maxStock: null, maxSector: null, maxSmall: null, maxNewMoney: null, minReserve: null, updatedAt: null };

const KEY = "ifi-guardrails";
const listeners = new Set<() => void>();

function read(): Guardrails {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!raw || typeof raw !== "object") return NO_GUARDRAILS;
    const frac = (v: unknown) => typeof v === "number" && v > 0 && v <= 1 ? v : null;
    return {
      paused: raw.paused === true,
      maxStock: frac(raw.maxStock), maxSector: frac(raw.maxSector), maxSmall: typeof raw.maxSmall === "number" && raw.maxSmall >= 0 && raw.maxSmall <= 1 ? raw.maxSmall : null,
      maxNewMoney: typeof raw.maxNewMoney === "number" && raw.maxNewMoney > 0 ? raw.maxNewMoney : null,
      minReserve: typeof raw.minReserve === "number" && raw.minReserve >= 0 && raw.minReserve < 1 ? raw.minReserve : null,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    };
  } catch { return NO_GUARDRAILS; }
}

let current = read();

export function getGuardrails(): Guardrails { return current; }

export function setGuardrails(next: Omit<Guardrails, "updatedAt">) {
  current = { ...next, updatedAt: new Date().toISOString() };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* storage unavailable: applies until reload */ }
  listeners.forEach((l) => l());
}

export function useGuardrails(): Guardrails {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => current, () => NO_GUARDRAILS);
}

/** How many limits differ from the model's defaults (the pause switch counts as one). */
export function activeGuardrailCount(g: Guardrails): number {
  return [g.paused || null, g.maxStock, g.maxSector, g.maxSmall, g.maxNewMoney, g.minReserve].filter((v) => v !== null).length;
}
