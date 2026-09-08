import { useEffect } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { PmxtMonthProgress } from "@/lib/quant/pmxt-month";

const TOOLTIP = {
  background: "var(--color-elevated)",
  border: "1px solid var(--color-border)",
  fontSize: 12,
  color: "var(--color-fg)",
};

function cents(n: number | null | undefined) {
  if (n == null) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${(n * 100).toFixed(1)}¢`;
}

function cellColor(state: string, maker60: number | null) {
  if (state === "pending") return "bg-elevated";
  if (state === "none") return "bg-border/50";
  if (state === "fail") return "bg-warn/70";
  if (maker60 == null) return "bg-accent/50";
  if (maker60 > 0) return "bg-ok";
  return "bg-danger";
}

function useLiveRefresh(running: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      void router.invalidate();
    }, 20_000);
    return () => window.clearInterval(id);
  }, [running, router]);
}

export function PmxtMonthBoard({ progress, compact = false }: { progress: PmxtMonthProgress; compact?: boolean }) {
  useLiveRefresh(progress.running);
  const router = useRouter();
  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const byKey = new Map(progress.cells.map((c) => [c.hour, c]));
  const decoded = progress.hours.filter((h) => !h.skip && h.pairN > 0);
  const line = decoded.map((h) => ({
    时: h.hour.slice(8),
    Maker1ms: h.maker1ms != null ? Number((h.maker1ms * 100).toFixed(2)) : null,
    Maker60: h.maker60 != null ? Number((h.maker60 * 100).toFixed(2)) : null,
    Taker60: h.taker60 != null ? Number((h.taker60 * 100).toFixed(2)) : null,
  }));
  const pct = progress.archiveHours ? Math.round((progress.doneHours / progress.archiveHours) * 100) : 0;

  if (compact) {
    return (
      <Card className="min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-[0.18em] text-subtle">August · 1ms L2</p>
            <h2 className="mt-1 text-lg font-semibold tracking-tight">8 月整月回测</h2>
            <p className="mt-1 text-sm text-muted">
              {progress.doneHours}/{progress.archiveHours} 小时已解码
              {progress.lastHour ? ` · 最近 ${progress.lastHour.slice(8)}` : ""}
              。不成交。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge>{progress.running ? "在跑" : "停着"}</Badge>
            <Link to="/quant" hash="pmxt-month" className="text-sm text-accent hover:opacity-80">
              格子与曲线 →
            </Link>
          </div>
        </div>
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-elevated">
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Mini label="配对" value={String(progress.pairN)} />
          <Mini label="Maker 1ms" value={cents(progress.maker1ms)} ok={(progress.maker1ms ?? 0) > 0} />
          <Mini label="Maker 60s" value={cents(progress.maker60)} ok={(progress.maker60 ?? 0) > 0} />
          <Mini label="Taker 60s" value={cents(progress.taker60)} ok={(progress.taker60 ?? 0) > 0} />
        </div>
      </Card>
    );
  }

  return (
    <section id="pmxt-month" className="min-w-0 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs uppercase tracking-[0.18em] text-subtle">August 2026 · 1ms L2</p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight">8 月整月回测进度</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            每天 24 小时。档案到 08-10T00，共 {progress.archiveHours} 小时。灰格是没有文件，黄格是解码被杀，可以后补。
            不成交。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge>{progress.running ? "在跑 · 20 秒刷新" : "停着"}</Badge>
          <Button variant="secondary" size="sm" onClick={() => void router.invalidate()}>
            立刻刷新
          </Button>
        </div>
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-elevated">
        <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, pct)}%` }} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="已解码" value={`${progress.doneHours}/${progress.archiveHours}`} hint={`${pct}% · 失败 ${progress.skipHours}`} />
        <Kpi label="配对" value={String(progress.pairN)} hint={progress.lastHour ?? "还没有"} />
        <Kpi label="Maker 1ms" value={cents(progress.maker1ms)} hint="齐边买一" />
        <Kpi label="Maker 60s" value={cents(progress.maker60)} hint={`75ms ${cents(progress.maker75)}`} />
        <Kpi label="Taker 60s" value={cents(progress.taker60)} hint="吃两边卖一" />
      </div>

      <Card className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">8 月小时格子</h3>
          <ul className="flex flex-wrap gap-3 text-xs text-subtle">
            <li className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm bg-ok" />正边
            </li>
            <li className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm bg-danger" />负边
            </li>
            <li className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm bg-warn/70" />解码失败
            </li>
            <li className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm bg-elevated" />待跑
            </li>
            <li className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm bg-border/50" />无档案
            </li>
          </ul>
        </div>
        <div className="overflow-x-auto">
          <div className="min-w-2xl">
            <div className="mb-1 grid grid-cols-[2rem_repeat(24,minmax(0,1fr))] gap-px text-xs text-subtle">
              <span />
              {hours.map((h) => (
                <span key={h} className="text-center">
                  {h % 3 === 0 ? h : ""}
                </span>
              ))}
            </div>
            {days.map((d) => (
              <div key={d} className="mb-px grid grid-cols-[2rem_repeat(24,minmax(0,1fr))] gap-px">
                <span className="text-right text-xs leading-4 text-subtle">{d}</span>
                {hours.map((h) => {
                  const cell = byKey.get(
                    `2026-08-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}`,
                  );
                  const title = cell
                    ? `${cell.hour} ${cell.state}${cell.maker60 != null ? ` ${cents(cell.maker60)}` : ""}`
                    : "";
                  return (
                    <span
                      key={h}
                      title={title}
                      className={`h-4 rounded-xs ${cellColor(cell?.state ?? "none", cell?.maker60 ?? null)}`}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </Card>

      {line.length > 0 ? (
        <Card className="min-w-0">
          <h3 className="text-sm font-medium">已跑小时 · ¢</h3>
          <div className="mt-3 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={line}>
                <CartesianGrid stroke="var(--color-border)" vertical={false} />
                <XAxis dataKey="时" tick={{ fill: "var(--color-muted)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: "var(--color-muted)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP} />
                <Line type="monotone" dataKey="Maker1ms" stroke="var(--color-accent)" dot={false} strokeWidth={2} />
                <Line type="monotone" dataKey="Maker60" stroke="var(--color-ok)" dot={false} strokeWidth={2} />
                <Line type="monotone" dataKey="Taker60" stroke="var(--color-danger)" dot={false} strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      ) : (
        <Card>
          <p className="text-sm text-muted">还只有格子。第一小时解完会出现曲线。</p>
        </Card>
      )}

      {decoded.length > 0 ? (
        <Card className="min-w-0 overflow-x-auto">
          <h3 className="text-sm font-medium">逐小时</h3>
          <table className="mt-3 w-full text-left text-xs">
            <thead className="text-subtle">
              <tr>
                <th className="px-2 py-2">小时</th>
                <th className="px-2 py-2">对</th>
                <th className="px-2 py-2">1ms</th>
                <th className="px-2 py-2">75ms</th>
                <th className="px-2 py-2">60s</th>
                <th className="px-2 py-2">Taker 60s</th>
              </tr>
            </thead>
            <tbody>
              {decoded.slice(-48).map((h) => (
                <tr key={h.hour} className="border-t border-border">
                  <td className="px-2 py-2 font-mono tabular-nums">{h.hour.slice(8)}</td>
                  <td className="px-2 py-2 font-mono tabular-nums">{h.pairN}</td>
                  <td className="px-2 py-2 font-mono tabular-nums">{cents(h.maker1ms)}</td>
                  <td className="px-2 py-2 font-mono tabular-nums">{cents(h.maker75)}</td>
                  <td className={`px-2 py-2 font-mono tabular-nums ${(h.maker60 ?? 0) > 0 ? "text-ok" : "text-danger"}`}>
                    {cents(h.maker60)}
                  </td>
                  <td className="px-2 py-2 font-mono tabular-nums text-danger">{cents(h.taker60)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </section>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="min-w-0">
      <p className="text-xs text-subtle">{label}</p>
      <p className="mt-1 font-mono text-lg tabular-nums tracking-tight">{value}</p>
      {hint ? <p className="mt-1 text-xs text-subtle">{hint}</p> : null}
    </Card>
  );
}

function Mini({ label, value, ok }: { label: string; value: string; ok?: boolean }) {
  return (
    <div>
      <p className="text-xs text-subtle">{label}</p>
      <p className={`mt-1 font-mono text-base tabular-nums ${ok == null ? "" : ok ? "text-ok" : "text-danger"}`}>
        {value}
      </p>
    </div>
  );
}
