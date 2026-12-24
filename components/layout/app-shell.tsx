"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  Coffee,
  Compass,
  LayoutDashboard,
  MoreHorizontal,
  Settings,
  Target,
  Timer,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

const ALL_NAV_ITEMS = [
  {
    href: "/dashboard",
    label: "Dashboard",
    shortLabel: "Home",
    icon: LayoutDashboard,
  },
  {
    href: "/planner",
    label: "Planner",
    shortLabel: "Planner",
    icon: CalendarDays,
  },
  {
    href: "/learning",
    label: "My Learning",
    shortLabel: "Learning",
    icon: BookOpen,
  },
  {
    href: "/tracker",
    label: "Study Tracker",
    shortLabel: "Tracker",
    icon: Timer,
  },
  { href: "/breaks", label: "Breaks", shortLabel: "Breaks", icon: Coffee },
  {
    href: "/analytics",
    label: "Analytics",
    shortLabel: "Analytics",
    icon: BarChart3,
  },
  {
    href: "/goals",
    label: "Learning Goals",
    shortLabel: "Goals",
    icon: Target,
  },
  {
    href: "/settings",
    label: "Settings",
    shortLabel: "Settings",
    icon: Settings,
  },
] as const;

const MOBILE_PRIMARY = ALL_NAV_ITEMS.slice(0, 4);
const MOBILE_SECONDARY = ALL_NAV_ITEMS.slice(4);

const isActivePath = (pathname: string, href: string): boolean => {
  return pathname === href || pathname.startsWith(`${href}/`);
};

const AppShellContent = ({ children }: { children: React.ReactNode }) => {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);

  const isSecondaryActive = MOBILE_SECONDARY.some((item) =>
    isActivePath(pathname, item.href),
  );

  return (
    <div className="min-h-screen bg-muted/30 text-foreground">
      {/* Desktop sidebar */}
      <aside className="hidden md:fixed md:inset-y-0 md:left-0 md:flex md:w-60 md:flex-col md:border-r md:bg-background">
        <div className="flex h-16 items-center gap-2.5 border-b px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Compass className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <p className="text-sm font-semibold">StudyPilot</p>
            <p className="text-[11px] text-muted-foreground">
              Adaptive Planner
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {ALL_NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = isActivePath(pathname, href);
            return (
              <Link
                key={href}
                href={href}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t p-4 text-xs text-muted-foreground">
          Plan intelligently. Adapt when life happens.
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2.5 border-b bg-background/95 px-4 backdrop-blur md:hidden">
        <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Compass className="h-4 w-4" />
        </div>
        <span className="text-sm font-semibold">StudyPilot</span>
      </header>

      {/* Main content */}
      <main className="md:pl-60">
        <div className="mx-auto max-w-6xl px-4 py-6 pb-24 md:px-8 md:py-8 md:pb-10">
          {children}
        </div>
      </main>

      {/* Mobile "More" drawer */}
      {moreOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setMoreOpen(false)}
          />
          <div className="absolute inset-x-0 bottom-16 rounded-t-2xl border-t bg-background p-4 shadow-lg">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold">More Sections</span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted"
                aria-label="Close menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {MOBILE_SECONDARY.map(({ href, label, icon: Icon }) => {
                const active = isActivePath(pathname, href);
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={() => setMoreOpen(false)}
                    className={cn(
                      "flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm font-medium",
                      active
                        ? "border-primary bg-primary/10 text-primary"
                        : "hover:bg-muted",
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid h-16 grid-cols-5 border-t bg-background md:hidden">
        {MOBILE_PRIMARY.map(({ href, shortLabel, icon: Icon }) => {
          const active = isActivePath(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              onClick={() => setMoreOpen(false)}
              className={cn(
                "flex flex-col items-center justify-center gap-1 text-[11px] font-medium",
                active ? "text-primary" : "text-muted-foreground",
              )}
            >
              <Icon className="h-5 w-5" />
              <span>{shortLabel}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen((open) => !open)}
          className={cn(
            "flex flex-col items-center justify-center gap-1 text-[11px] font-medium",
            moreOpen || isSecondaryActive
              ? "text-primary"
              : "text-muted-foreground",
          )}
        >
          <MoreHorizontal className="h-5 w-5" />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
};
export const AppShell = ({ children }: { children: React.ReactNode }) => {
  return (
    <Suspense fallback={<div />}>
      <AppShellContent>{children}</AppShellContent>
    </Suspense>
  );
};
