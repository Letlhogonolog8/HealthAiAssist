/**
 * One way to show a number across every portal.
 *
 * The rule a tile has to pass: it is read from the API, it helps someone decide
 * what to do next, and an unknown value is a dash, never a zero — "0 critical
 * cases" is a claim, "—" says the number could not be read.
 *
 * Neutral by default. `tone` is for meaning (something needs attention), not
 * decoration; the portals used to give every tile its own colour.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type StatTone = "neutral" | "attention" | "critical" | "ok";

const TONE: Record<StatTone, string> = {
  neutral: "text-foreground",
  attention: "text-amber-600 dark:text-amber-400",
  critical: "text-red-600 dark:text-red-400",
  ok: "text-emerald-700 dark:text-emerald-400",
};

export function formatStat(value: unknown, suffix = ""): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number" && Number.isNaN(value)) return "—";
  return `${value}${suffix}`;
}

export function StatTile({
  label,
  value,
  hint,
  icon: Icon,
  tone = "neutral",
  onClick,
  loading,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: StatTone;
  onClick?: () => void;
  loading?: boolean;
}) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cn(
        "flex w-full flex-col rounded-xl border border-border bg-card p-5 text-left",
        onClick &&
          "transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-muted-foreground">{label}</span>
        {Icon && <Icon className="h-4 w-4 text-muted-foreground" />}
      </div>
      {loading ? (
        <span className="mt-3 h-8 w-16 animate-pulse rounded bg-muted" aria-label="Loading" />
      ) : (
        <span className={cn("mt-2 text-3xl font-semibold tracking-tight tabular-nums", TONE[tone])}>
          {value}
        </span>
      )}
      {hint && <span className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{hint}</span>}
    </Tag>
  );
}

/** A card with a title row, for the panels below the tiles. */
export function Panel({
  title,
  icon: Icon,
  action,
  children,
  className,
}: {
  title: ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border border-border bg-card", className)}>
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          {Icon && <Icon className="h-4 w-4 text-muted-foreground" />}
          {title}
        </h2>
        {action}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

/** The quiet state for a list with nothing in it. */
export function EmptyState({
  icon: Icon,
  title,
  children,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
      {Icon && (
        <span className="mb-3 grid h-10 w-10 place-items-center rounded-full bg-muted">
          <Icon className="h-5 w-5 text-muted-foreground" />
        </span>
      )}
      <p className="text-sm font-medium text-foreground">{title}</p>
      {children && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{children}</p>}
    </div>
  );
}
