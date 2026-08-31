import type { ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  Database,
  Gauge,
  GitBranch,
  LayoutGrid,
  LineChart,
  Orbit,
  PanelsTopLeft,
  Scale,
} from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/", label: "总览", icon: LayoutGrid },
  { to: "/strategies", label: "策略池", icon: PanelsTopLeft },
  { to: "/arb", label: "套利台", icon: Scale },
  { to: "/pipeline", label: "流水线", icon: GitBranch },
  { to: "/quant", label: "回测", icon: Gauge },
  { to: "/paper", label: "模拟盘", icon: LineChart },
  { to: "/markets", label: "细分市场", icon: Orbit },
  { to: "/sources", label: "数据源", icon: Database },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <div className="min-h-dvh w-full bg-bg text-fg">
      <header className="sticky top-0 z-40 border-b border-border bg-bg/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-3 px-3 md:px-6">
          <Link to="/" className="flex shrink-0 items-center gap-2 pr-2">
            <span className="inline-flex size-7 items-center justify-center rounded-sm border border-accent/50">
              <span className="size-2 rounded-full bg-accent" />
            </span>
            <span className="hidden text-sm font-semibold tracking-tight sm:inline">Orbit</span>
          </Link>
          <nav className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
            {NAV.map((item) => {
              const active = pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-sm px-3 text-sm transition-colors duration-150",
                    active
                      ? "bg-elevated text-accent"
                      : "text-muted hover:bg-elevated/60 hover:text-fg",
                  )}
                >
                  <item.icon className="size-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>
      <main className="mx-auto min-w-0 max-w-[1400px] px-4 py-6 md:px-8 md:py-8">{children}</main>
    </div>
  );
}
