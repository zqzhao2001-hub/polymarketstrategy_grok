import { useRouter } from "@tanstack/react-router";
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
  if (state === "none" || state === "skip") return "bg-border/60";
  if (maker60 == null) return "bg-accent/40";
  if (maker60 > 0.02) return "bg-ok";
  if (maker60 > 0) return "bg-ok/50";
  return "bg-danger/80";
}

export function PmxtMonthBoard({ progress, compact = false }: { progress: PmxtMonthProgress; compact?: boolean }) {
  const router = useRouter();
  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const byKey = new Map(progress.cells.map((c) => [c.hour, c]));
  const line = progress.hours
    .filter((h) => !h.skip)
    .map((h) => ({
      时: h.hour.slice(8),
      Maker1ms: h.maker1ms != null ? Number((h.maker1ms * 100).toFixed(2)) : null,
      Maker75: h.maker75 != null ? Number((h.maker75 * 100).toFixed(2)) : null,
      Maker60: h.maker60 != null ? Number((h.maker60 * 100).toFixed(2)) : null,
      Taker60: h.taker60 != null ? Number((h.taker60 * 100).toFixed(2)) : null,
    }));
  const pct = progress.archiveHours ? Math.round((progress.doneHours / progress.archiveHours) * 100) : 0;

  return (
    <section id="pmxt-month" className="min-w-0 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs uppercase tracking-[0.18em] text-subtle">August 2026 · 1ms L2</p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight">8 月整月回测进度</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            每天 24 小时。公开档案到 08-10T00，共 {progress.archiveHours} 小时。后面格子是 404，不是没跑。
            不成交。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge>{progress.running ? "在跑" : "停着"}</Badge>
          <Button
            variant="secondary"
            onClick={() => {
              void router.invalidate();
            }}
          >
            刷新进度
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="已解码" value={`${progress.doneHours}/${progress.archiveHours}`} hint={`${pct}% · 日历 ${progress.calendarHours}`} />
        <Kpi label="配对" value={String(progress.pairN)} hint={progress.lastHour ?? "还没有"} />
        <Kpi label="Maker 1ms" value={cents(progress.maker1ms)} hint="齐边买一" />
        <Kpi label="Maker 60s" value={cents(progress.maker60)} hint={`75ms ${cents(progress.maker75)}`} />
        <Kpi label="Taker 60s" value={cents(progress.taker60)} hint="吃两边卖一" />
      </div>

      <Card className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">8 月小时格子</h3>
          <p className="text-xs text-subtle">绿 = Maker 60s 正 · 红 = 负 · 暗 = 待跑 · 灰 = 无档案</p>
        </div>
        <div className="overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="mb-1 grid grid-cols-[2rem_repeat(24,minmax(0,1fr))] gap-0.5 text-[10px] text-subtle">
              <span />
              {hours.map((h) => (
                <span key={h} className="text-center">
                  {h}
                </span>
              ))}
            </div>
            {days.map((d) => (
              <div key={d} className="mb-0.5 grid grid-cols-[2rem_repeat(24,minmax(0,1fr))] gap-0.5">
                <span className="text-right text-[10px] leading-4 text-subtle">{d}</span>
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
                      className={`h-4 rounded-[2px] ${cellColor(cell?.state ?? "none", cell?.maker60 ?? null)}`}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </Card>

      {!compact && line.length > 0 ? (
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
      ) : null}

      {!compact && progress.hours.filter((h) => !h.skip).length > 0 ? (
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
              {progress.hours
                .filter((h) => !h.skip)
                .slice(-48)
                .map((h) => (
                  <tr key={h.hour} className="border-t border-border">
                    <td className="px-2 py-2 font-mono">{h.hour.slice(8)}</td>
                    <td className="px-2 py-2 font-mono">{h.pairN}</td>
                    <td className="px-2 py-2 font-mono">{cents(h.maker1ms)}</td>
                    <td className="px-2 py-2 font-mono">{cents(h.maker75)}</td>
                    <td className={`px-2 py-2 font-mono ${(h.maker60 ?? 0) > 0 ? "text-ok" : "text-danger"}`}>
                      {cents(h.maker60)}
                    </td>
                    <td className="px-2 py-2 font-mono text-danger">{cents(h.taker60)}</td>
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
      <p className="mt-1 font-mono text-lg tracking-tight">{value}</p>
      {hint ? <p className="mt-1 text-xs text-subtle">{hint}</p> : null}
    </Card>
  );
}
