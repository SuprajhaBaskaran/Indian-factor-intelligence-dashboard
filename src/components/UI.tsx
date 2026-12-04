import React from "react";
import { TrendingUp, TrendingDown, Minus, Activity, AlertTriangle } from "lucide-react";

export function Card({
  children,
  className = "",
  title,
  subtitle,
  action,
}: {
  children: React.ReactNode;
  className?: string;
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <section
      className={`surface-card ${className}`}
    >
      {(title || action) && (
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-3.5">
          <div className="min-w-0">
            {title && (
              <h3 className="text-[15px] font-semibold tracking-tight text-slate-900">{title}</h3>
            )}
            {subtitle && (
              <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
            )}
          </div>
          {action}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

/** A compact labelled figure used for portfolio and plan summaries. */
export function Metric({ label, value, detail }: { label: string; value: React.ReactNode; detail?: React.ReactNode }) {
  return (
    <div className="rounded-md border border-slate-200/80 bg-slate-50/60 px-3.5 py-3">
      <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="mt-1 text-lg font-semibold tracking-tight text-slate-900 tabular-nums">{value}</dd>
      {detail && <p className="mt-0.5 text-xs text-slate-500">{detail}</p>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  subvalue,
  trend,
  icon,
  color = "slate",
}: {
  label: string;
  value: React.ReactNode;
  subvalue?: string;
  trend?: "up" | "down" | "neutral";
  icon?: React.ReactNode;
  color?: "slate" | "blue" | "green" | "red" | "amber" | "purple";
}) {
  const iconBg: Record<string, string> = {
    slate: "bg-slate-100 text-slate-600",
    blue: "bg-blue-100 text-blue-600",
    green: "bg-emerald-100 text-emerald-600",
    red: "bg-red-100 text-red-600",
    amber: "bg-amber-100 text-amber-600",
    purple: "bg-purple-100 text-purple-600",
  };

  return (
    <div className="surface-card p-5">
      <div className="flex items-start justify-between">
        <div className="flex-1">
          <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">
            {label}
          </p>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-950 tabular-nums">{value}</p>
          {subvalue && (
            <p className="text-xs text-slate-500 mt-1">{subvalue}</p>
          )}
        </div>
        <div
          className={`w-9 h-9 rounded-md flex items-center justify-center ${iconBg[color]}`}
        >
          {icon || <Activity className="w-5 h-5" />}
        </div>
      </div>
      {trend && (
        <div className="flex items-center gap-1 mt-3">
          {trend === "up" && (
            <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
          )}
          {trend === "down" && (
            <TrendingDown className="w-3.5 h-3.5 text-red-600" />
          )}
          {trend === "neutral" && (
            <Minus className="w-3.5 h-3.5 text-slate-400" />
          )}
        </div>
      )}
    </div>
  );
}

export function Badge({
  children,
  color = "slate",
  size = "sm",
}: {
  children: React.ReactNode;
  color?: "slate" | "blue" | "green" | "red" | "amber" | "purple";
  size?: "xs" | "sm";
}) {
  const colorMap: Record<string, string> = {
    slate: "bg-slate-100 text-slate-700",
    blue: "bg-blue-100 text-blue-700",
    green: "bg-emerald-50 text-emerald-700",
    red: "bg-red-50 text-red-700",
    amber: "bg-amber-50 text-amber-800",
    purple: "bg-purple-50 text-purple-700",
  };
  const sizeMap = { xs: "px-2 py-0.5 text-[10px]", sm: "px-2.5 py-1 text-xs" };
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap font-semibold rounded ring-1 ring-inset ring-black/5 ${colorMap[color]} ${sizeMap[size]}`}
    >
      {children}
    </span>
  );
}

export function SignalBadge({ signal }: { signal: string }) {
  const colorMap: Record<string, "green" | "blue" | "amber" | "red" | "slate"> = {
    BUY: "green",
    ADD: "blue",
    HOLD: "slate",
    REDUCE: "amber",
    SELL: "red",
    PAUSED: "amber",
  };
  const labels: Record<string, string> = { BUY: "Buy", ADD: "Add", HOLD: "Hold", REDUCE: "Reduce", SELL: "Sell", PAUSED: "Paused", WITHHELD: "No order yet", RETAIN: "Retain" };
  return <Badge color={colorMap[signal] || "slate"}><span title={signal}>{labels[signal] ?? signal}</span></Badge>;
}

export function RegimeBadge({ regime }: { regime: string }) {
  const colorMap: Record<string, "green" | "red" | "slate" | "blue" | "amber"> = {
    "Bull / Expansion": "green",
    "Bear / Stress": "red",
    "Sideways / Neutral": "slate",
    Recovery: "blue",
    "High Volatility / Risk-Off": "amber",
  };
  return <Badge color={colorMap[regime] || "slate"}>{regime}</Badge>;
}

export function DecisionBadge({ decision }: { decision: string }) {
  const colorMap: Record<string, "blue" | "slate" | "amber"> = {
    REBALANCE: "blue",
    RETAIN: "slate",
    DEFENSIVE: "amber",
  };
  return <Badge color={colorMap[decision] || "slate"}>{decision}</Badge>;
}

/**
 * A table cell holds already-formatted content: text, numbers, or a rendered
 * element. `ReactNode` keeps call sites free of `any` while allowing the
 * badges the pages pass in.
 */
type TableRow = Record<string, React.ReactNode>;

interface TableProps {
  columns: { key: string; label: React.ReactNode; align?: "left" | "right" | "center"; width?: string }[];
  data: TableRow[];
  maxHeight?: string;
  rowKey?: (row: TableRow, idx: number) => string;
  onRowClick?: (row: TableRow) => void;
  emptyMessage?: string;
}

export function Table({
  columns,
  data,
  maxHeight = "400px",
  rowKey,
  onRowClick,
  emptyMessage = "No records are available yet.",
}: TableProps) {
  if (data.length === 0) {
    return (
        <div className="flex items-center justify-center text-slate-500 text-sm py-12 px-4 text-center">
          {emptyMessage}
      </div>
    );
  }

  return (
    <div className="overflow-auto rounded-md border border-slate-200/80" style={{ maxHeight }}>
      <table className="w-full min-w-[640px] text-sm">
        <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur">
          <tr className="border-b border-slate-200">
            {columns.map((col) => (
              <th
                key={col.key}
                className={`whitespace-nowrap px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 ${
                  col.align === "right"
                    ? "text-right"
                    : col.align === "center"
                    ? "text-center"
                    : "text-left"
                }`}
                style={col.width ? { width: col.width } : undefined}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row, idx) => (
            <tr
              key={rowKey ? rowKey(row, idx) : idx}
              className={`border-b border-slate-100 last:border-0 hover:bg-brand-50/40 transition-colors ${
                onRowClick ? "cursor-pointer" : ""
              }`}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
            >
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`px-3 py-3 align-middle text-slate-700 ${
                    col.align === "right"
                      ? "text-right tabular-nums"
                      : col.align === "center"
                      ? "text-center"
                      : "text-left"
                  }`}
                >
                  {row[col.key] ?? "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ProgressBar({
  value,
  max = 1,
  color = "#3b82f6",
  height = 6,
}: {
  value: number;
  max?: number;
  color?: string;
  height?: number;
}) {
  const pct = Math.min(100, Math.max(0, (value / max) * 100));
  return (
    <div
      className="w-full bg-slate-100 rounded-full overflow-hidden"
      style={{ height }}
    >
      <div
        className="rounded-full transition-all duration-500"
        style={{ width: `${pct}%`, height, background: color }}
      />
    </div>
  );
}

export function LoadingSpinner({ message = "Loading..." }: { message?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-20">
      <div role="status" aria-label={message} className="w-8 h-8 border-[3px] border-slate-200 border-t-brand-600 rounded-full animate-spin" />
      <p className="text-sm text-slate-500 mt-3">{message}</p>
    </div>
  );
}

export function EmptyState({
  message = "No data available",
  title,
  detail,
  action,
  icon,
}: {
  message?: string;
  title?: string;
  detail?: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-5 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70">
      <span className="text-slate-400">{icon || <AlertTriangle className="w-7 h-7" />}</span>
      {title && <p className="text-sm font-semibold text-slate-800 mt-3">{title}</p>}
      <p className="text-sm text-slate-500 mt-2 max-w-lg">{message}</p>
      {detail && <p className="text-xs text-slate-400 mt-1 max-w-lg">{detail}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
