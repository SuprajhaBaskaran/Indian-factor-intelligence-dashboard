/**
 * Shared building blocks for the trading-style pages, so headers, tabs, price
 * changes and small charts look the same everywhere.
 */
import { useState, type ReactNode } from "react";

import { pctText, toneClass, num, shortDate } from "@/lib/format";
import { sizeBand, type SizeBand } from "@/lib/sizeBands";
import type { Guardrails } from "@/lib/guardrails";

export function Change({ value, digits = 2, className = "", chip = false }: { value: number | null | undefined; digits?: number; className?: string; chip?: boolean }) {
  if (chip) {
    const bg = value == null ? "bg-slate-100 text-slate-500" : value > 0 ? "bg-gain-soft text-gain" : value < 0 ? "bg-loss-soft text-loss" : "bg-slate-100 text-slate-600";
    return <span className={`inline-flex rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums ${bg} ${className}`}>{pctText(value, digits)}</span>;
  }
  return <span className={`font-semibold tabular-nums ${toneClass(value)} ${className}`}>{pctText(value, digits)}</span>;
}

export function PageHeader({ title, subtitle, right }: { title: string; subtitle?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h2>
        {subtitle && <p className="mt-1 max-w-3xl text-sm text-slate-500">{subtitle}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label, size = "sm" }: {
  value: T; options: readonly (T | { value: T; label: ReactNode })[]; onChange: (v: T) => void; label: string; size?: "xs" | "sm";
}) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
      {options.map((o) => {
        const v = typeof o === "string" ? o : o.value;
        const text = typeof o === "string" ? o : o.label;
        return (
          <button key={v} type="button" role="tab" aria-selected={value === v} onClick={() => onChange(v)}
            className={`rounded ${size === "xs" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs"} font-semibold transition-colors ${value === v ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-500 hover:text-slate-800"}`}>
            {text}
          </button>
        );
      })}
    </div>
  );
}

export function Sparkline({ values, width = 96, height = 28, className = "" }: { values: number[]; width?: number; height?: number; className?: string }) {
  if (values.length < 2) return null;
  const min = Math.min(...values), max = Math.max(...values), range = max - min || 1;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * width).toFixed(1)},${(height - 2 - ((v - min) / range) * (height - 4)).toFixed(1)}`).join(" ");
  const up = values.at(-1)! >= values[0];
  return <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} className={className} aria-hidden>
    <polyline points={pts} fill="none" stroke={up ? "#059669" : "#dc2626"} strokeWidth={1.5} strokeLinejoin="round" />
  </svg>;
}

const axisDate = (iso: string) => new Date(iso.length === 7 ? iso + "-01T00:00:00" : iso + "T00:00:00")
  .toLocaleDateString("en-IN", iso.length === 7 ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" });

/** Area chart with hover read-out for a dated series. */
export function AreaChart({ points, format = (v: number) => num(v, 0), height = 280, label }: {
  points: { date: string; value: number }[]; format?: (v: number) => string; height?: number; label?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) return <p className="rounded-md bg-slate-50 p-6 text-center text-sm text-slate-500">Not enough data to draw this chart.</p>;
  const width = 760, pad = { top: 14, right: 60, bottom: 28, left: 8 };
  const w = width - pad.left - pad.right, h = height - pad.top - pad.bottom;
  const values = points.map((p) => p.value);
  const min = Math.min(...values), max = Math.max(...values), range = max - min || 1;
  const lo = min - range * 0.08, hi = max + range * 0.08;
  const x = (i: number) => pad.left + (i / (points.length - 1)) * w;
  const y = (v: number) => pad.top + h - ((v - lo) / (hi - lo)) * h;
  const up = values.at(-1)! >= values[0];
  const stroke = up ? "#059669" : "#dc2626";
  const id = `area-${label ?? "chart"}`.replace(/\W/g, "");
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const ticks = Array.from({ length: 4 }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / 4);
  const every = Math.ceil(points.length / 6);
  const active = hover !== null ? points[hover] : points.at(-1)!;
  const activeChange = active.value / points[0].value - 1;
  return (
    <div>
      <div className="mb-2 flex items-baseline gap-2 text-sm">
        <span className="text-lg font-semibold tabular-nums text-slate-900">{format(active.value)}</span>
        <Change value={activeChange} />
        <span className="text-xs text-slate-400">{shortDate(active.date)} · since {shortDate(points[0].date)}</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * width; setHover(Math.max(0, Math.min(points.length - 1, Math.round(((px - pad.left) / w) * (points.length - 1))))); }}>
        <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={stroke} stopOpacity={0.16} /><stop offset="100%" stopColor={stroke} stopOpacity={0} /></linearGradient></defs>
        {ticks.map((t) => <g key={t}><line x1={pad.left} x2={pad.left + w} y1={y(t)} y2={y(t)} stroke="#eef2f6" /><text x={pad.left + w + 8} y={y(t) + 4} className="fill-slate-400 text-[11px]">{format(t)}</text></g>)}
        <path d={`${line} L${x(points.length - 1)},${pad.top + h} L${x(0)},${pad.top + h} Z`} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke={stroke} strokeWidth={2} strokeLinejoin="round" />
        {points.map((p, i) => (i % every === 0 || i === points.length - 1) && <text key={p.date} x={x(i)} y={height - 8} textAnchor={i === points.length - 1 ? "end" : i === 0 ? "start" : "middle"} className="fill-slate-400 text-[11px]">{axisDate(p.date)}</text>)}
        {hover !== null && <g><line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + h} stroke="#94a3b8" strokeDasharray="3,3" /><circle cx={x(hover)} cy={y(points[hover].value)} r={4} fill={stroke} stroke="#fff" strokeWidth={2} /></g>}
      </svg>
    </div>
  );
}

/** Horizontal two-colour bar, e.g. advancers vs decliners. */
export function SplitBar({ left, right, leftLabel, rightLabel }: { left: number; right: number; leftLabel: string; rightLabel: string }) {
  const total = left + right || 1;
  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100">
        <div className="bg-gain" style={{ width: `${(left / total) * 100}%` }} />
        <div className="bg-loss" style={{ width: `${(right / total) * 100}%` }} />
      </div>
      <div className="mt-1.5 flex justify-between text-xs"><span className="font-semibold text-gain">{left} {leftLabel}</span><span className="font-semibold text-loss">{right} {rightLabel}</span></div>
    </div>
  );
}

export function Panel({ title, subtitle, right, children, className = "", flush = false }: { title?: ReactNode; subtitle?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={`surface-card ${className}`}>
      {(title || right) && <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
        <div className="min-w-0">{title && <h3 className="text-[15px] font-semibold tracking-tight text-slate-900">{title}</h3>}{subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}</div>
        {right}
      </div>}
      <div className={flush ? "" : "p-5"}>{children}</div>
    </section>
  );
}

const SIZE_TONE: Record<SizeBand, string> = {
  "Top 50": "bg-indigo-50 text-indigo-700 ring-indigo-200",
  "Top 100": "bg-sky-50 text-sky-700 ring-sky-200",
  Mid: "bg-amber-50 text-amber-700 ring-amber-200",
  Small: "bg-rose-50 text-rose-700 ring-rose-200",
};

/** Company-size tag: Top 50 / Top 100 (large caps) or Mid (Nifty 200 mid caps). */
export function SizeTag({ symbol, className = "" }: { symbol: string; className?: string }) {
  const band = sizeBand(symbol);
  return <span title={band === "Small" ? "Smaller company (Nifty 500, outside the top 250)" : band === "Mid" ? "Mid-sized company (Nifty Midcap 150)" : `Large company (Nifty ${band === "Top 50" ? "50" : "100"})`}
    className={`inline-flex shrink-0 items-center rounded px-1.5 py-px text-[10px] font-semibold ring-1 ring-inset ${SIZE_TONE[band]} ${className}`}>{band}</span>;
}

/** One-line reminder on plans that the user's own guardrails are in force. */
export function GuardrailNotice({ guardrails, className = "" }: { guardrails: Guardrails; className?: string }) {
  const parts = [
    guardrails.paused && "new buys paused",
    guardrails.maxStock !== null && `max ${(guardrails.maxStock * 100).toFixed(1)}% per stock`,
    guardrails.maxSector !== null && `max ${(guardrails.maxSector * 100).toFixed(0)}% per sector`,
    guardrails.maxSmall !== null && `max ${(guardrails.maxSmall * 100).toFixed(0)}% in smaller companies`,
    guardrails.maxNewMoney !== null && `max ₹${Math.round(guardrails.maxNewMoney).toLocaleString("en-IN")} new money`,
    guardrails.minReserve !== null && `at least ${(guardrails.minReserve * 100).toFixed(0)}% cash`,
  ].filter(Boolean);
  if (!parts.length) return null;
  return (
    <p role="note" className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border px-3 py-2 text-xs ${guardrails.paused ? "border-amber-200 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50 text-slate-700"} ${className}`}>
      <span className="font-semibold">Your guardrails apply:</span> {parts.join(" · ")}
      <a href="/guardrails" className="font-semibold text-brand-700 hover:underline">Change</a>
    </p>
  );
}
