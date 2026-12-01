/**
 * The frame every signed-in portal shares.
 *
 * Replaces a dark header carrying a role colour (red / purple / blue / green)
 * over a gradient tab bar, under which two of the four portals then drew a
 * second header of their own — "Doctor Portal / Welcome back, Dr. Dr …" twice
 * on one screen. Role is now a quiet label beside the user's name; navigation
 * is a sidebar grouped by task, so a portal can grow past six sections without
 * the tab row wrapping; and the page title lives in one place.
 */
import { type ReactNode, useEffect, useState } from "react";
import { Activity, LogOut, Menu, Settings, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger, SheetClose } from "@/components/ui/sheet";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";

export interface PortalNavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Shown under the page title when this section is open. */
  description?: string;
  /** A count worth seeing from anywhere, e.g. scans waiting. Hidden when 0 or unknown. */
  badge?: number | null;
}

export interface PortalNavGroup {
  label?: string;
  items: PortalNavItem[];
}

const ROLE_LABEL: Record<string, string> = {
  admin: "Administrator",
  doctor: "Doctor",
  radiologist: "Radiologist",
  patient: "Patient",
};

function initials(name: string | undefined): string {
  if (!name) return "?";
  const parts = name.replace(/^(dr\.?|prof\.?)\s+/i, "").trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

function NavList({
  groups,
  active,
  onSelect,
  wrap,
}: {
  groups: PortalNavGroup[];
  active: string;
  onSelect: (id: string) => void;
  /** Wraps each button, so the mobile sheet can close on selection. */
  wrap?: (node: ReactNode, key: string) => ReactNode;
}) {
  return (
    <nav aria-label="Portal sections" className="flex flex-col gap-6">
      {groups.map((group, gi) => (
        <div key={group.label ?? gi}>
          {group.label && (
            <div className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              {group.label}
            </div>
          )}
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = item.id === active;
              const button = (
                <button
                  type="button"
                  onClick={() => onSelect(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "group flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isActive
                      ? "bg-primary/10 text-foreground font-medium"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0",
                      isActive ? "text-primary" : "text-muted-foreground group-hover:text-foreground",
                    )}
                  />
                  <span className="flex-1 text-left truncate">{item.label}</span>
                  {typeof item.badge === "number" && item.badge > 0 && (
                    <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-primary">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
              return <li key={item.id}>{wrap ? wrap(button, item.id) : button}</li>;
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <span className="grid h-8 w-8 place-items-center rounded-lg border border-primary/30 bg-primary/10">
        <Activity className="h-4 w-4 text-primary" />
      </span>
      <span className="text-[15px] font-semibold tracking-tight text-foreground">
        Health<span className="text-primary">AI</span>
      </span>
    </div>
  );
}

function UserCard({
  user,
  onSettings,
  onLogout,
}: {
  user: { fullName?: string; role?: string };
  onSettings: () => void;
  onLogout: () => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-2.5">
      <span
        aria-hidden
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold text-foreground"
      >
        {initials(user.fullName)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-foreground">{user.fullName}</div>
        <div className="text-xs text-muted-foreground">{ROLE_LABEL[user.role ?? ""] ?? user.role}</div>
      </div>
      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onSettings} aria-label="Account security">
        <Settings className="h-4 w-4" />
      </Button>
      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onLogout} aria-label="Sign out">
        <LogOut className="h-4 w-4" />
      </Button>
    </div>
  );
}

export function PortalShell({
  user,
  groups,
  active,
  onSelect,
  onSettings,
  onLogout,
  headerActions,
  children,
}: {
  user: { fullName?: string; role?: string };
  groups: PortalNavGroup[];
  active: string;
  onSelect: (id: string) => void;
  onSettings: () => void;
  onLogout: () => void;
  /** Right side of the top bar: notifications and the like. */
  headerActions?: ReactNode;
  children: ReactNode;
}) {
  const current = groups.flatMap((g) => g.items).find((i) => i.id === active);
  const [mobileOpen, setMobileOpen] = useState(false);

  // A new section starts at its top, not wherever the previous one was scrolled.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [active]);

  useEffect(() => {
    document.title = `${current?.label ?? "Portal"} · HealthAI Assistant`;
  }, [current?.label]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <a
        href="#portal-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow"
      >
        Skip to content
      </a>

      {/* ── Sidebar (desktop) ── */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-sidebar-border bg-sidebar lg:flex">
        <div className="flex h-16 items-center px-5">
          <Brand />
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-4">
          <NavList groups={groups} active={active} onSelect={onSelect} />
        </div>
        <div className="border-t border-sidebar-border p-3">
          <UserCard user={user} onSettings={onSettings} onLogout={onLogout} />
        </div>
      </aside>

      <div className="lg:pl-64">
        {/* ── Top bar ── */}
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border bg-background/85 px-4 backdrop-blur-md sm:px-6">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
                <Menu className="h-5 w-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="flex w-72 flex-col bg-sidebar p-0">
              <div className="flex h-16 items-center justify-between px-5">
                <Brand />
                <SheetClose asChild>
                  <Button variant="ghost" size="icon" aria-label="Close menu">
                    <X className="h-4 w-4" />
                  </Button>
                </SheetClose>
              </div>
              <div className="flex-1 overflow-y-auto px-3 py-2">
                <NavList
                  groups={groups}
                  active={active}
                  onSelect={(id) => {
                    onSelect(id);
                    setMobileOpen(false);
                  }}
                />
              </div>
              <div className="border-t border-sidebar-border p-3">
                <UserCard user={user} onSettings={onSettings} onLogout={onLogout} />
              </div>
            </SheetContent>
          </Sheet>

          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-semibold tracking-tight text-foreground sm:text-lg">
              {current?.label}
            </h1>
          </div>

          <div className="flex items-center gap-1.5">
            {headerActions}
            <ThemeToggle />
          </div>
        </header>

        <main id="portal-main" className="mx-auto w-full max-w-7xl px-4 pb-28 pt-6 sm:px-6 lg:pt-8">
          {current?.description && (
            <p className="mb-6 max-w-3xl text-sm leading-relaxed text-muted-foreground">
              {current.description}
            </p>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
