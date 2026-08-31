import type { ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  Database,
  Gauge,
  GitBranch,
  LayoutGrid,
  LineChart,
  Menu,
  Orbit,
  PanelsTopLeft,
  Scale,
  X,
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/", label: "总览", icon: LayoutGrid },
  { to: "/strategies", label: "策略池", icon: PanelsTopLeft },
  { to: "/arb", label: "套利台", icon: Scale },
  { to: "/pipeline", label: "流水线", icon: GitBranch },
  { to: "/quant", label: "评测", icon: Gauge },
  { to: "/paper", label: "模拟盘", icon: LineChart },
  { to: "/markets", label: "细分市场", icon: Orbit },
  { to: "/sources", label: "数据源", icon: Database },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-border bg-bg/90 px-4 backdrop-blur md:hidden">
        <div className="flex items-center gap-2">
          <span className="inline-flex size-7 items-center justify-center rounded-sm border border-accent/40">
            <span className="size-2 rounded-full bg-accent" />
          </span>
          <span className="font-medium tracking-tight">Orbit</span>
        </div>
        <button
          type="button"
          className="inline-flex size-11 items-center justify-center rounded-sm text-fg"
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? "关闭菜单" : "打开菜单"}
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </header>
      {open ? (
        <nav className="border-b border-border bg-surface px-3 py-3 md:hidden">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setOpen(false)}
              className={cn(
                "flex h-11 items-center gap-3 rounded-sm px-3 text-sm",
                pathname === item.to
                  ? "bg-elevated text-accent"
                  : "text-muted hover:text-fg",
              )}
            >
              <item.icon className="size-4" />
              {item.label}
            </Link>
          ))}
        </nav>
      ) : null}

      <div className="mx-auto flex max-w-[1400px]">
        <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-border px-3 py-6 md:flex">
          <div className="mb-8 flex items-center gap-2 px-2">
            <span className="relative inline-flex size-8 items-center justify-center rounded-sm border border-accent/50">
              <span className="size-2.5 rounded-full bg-accent" />
            </span>
            <div>
              <div className="text-sm font-semibold tracking-tight">Orbit</div>
              <div className="text-xs text-subtle">策略指挥台</div>
            </div>
          </div>
          <nav className="flex flex-1 flex-col gap-1">
            {NAV.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  "flex h-11 items-center gap-3 rounded-sm px-3 text-sm transition-colors duration-150",
                  pathname === item.to
                    ? "bg-elevated text-accent"
                    : "text-muted hover:bg-elevated/60 hover:text-fg",
                )}
              >
                <item.icon className="size-4" />
                {item.label}
              </Link>
            ))}
          </nav>
          <p className="px-2 text-xs leading-relaxed text-subtle">
            分层架构 · 数据驱动 · 科学评估
          </p>
        </aside>
        <main className="min-w-0 flex-1 overflow-x-hidden px-4 py-6 md:px-8 md:py-8">{children}</main>
      </div>
    </div>
  );
}
