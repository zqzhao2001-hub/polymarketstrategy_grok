import { Link } from "@tanstack/react-router";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  familiesFromBoard,
  VERDICT_LABEL,
  type BacktestBoardLite,
  type FamilyViz,
} from "@/lib/quant/bt-viz";

const AXIS = { fill: "var(--color-muted)", fontSize: 12 };
const GRID = "var(--color-border)";
const TOOLTIP = {
  background: "var(--color-elevated)",
  border: "1px solid var(--color-border)",
  fontSize: 12,
  color: "var(--color-fg)",
};

function cents(n: number) {
  const sign = n > 0 ? "+" : "";
  return `${sign}${(n * 100).toFixed(1)}¢`;
}

function monthLabel(m: string) {
  return m.length >= 7 ? m.slice(5, 7) : m;
}

function combinedMonths(rows: FamilyViz[]) {
  const keys = new Set<string>();
  for (const r of rows) for (const m of r.months) if (m.n > 0) keys.add(m.month);
  const sorted = [...keys].sort();
  return sorted.map((month) => {
    const point: Record<string, string | number> = { 月: monthLabel(month) };
    for (const r of rows) {
      const hit = r.months.find((m) => m.month === month);
      if (hit && hit.n > 0) point[r.name] = Number((hit.delay * 100).toFixed(1));
    }
    return point;
  });
}

const LINE_COLORS = [
  "var(--color-accent)",
  "var(--color-warn)",
  "var(--color-ok)",
  "var(--color-fg)",
  "var(--color-danger)",
  "var(--color-muted)",
];

export function BacktestOverview({
  board,
  mode = "hash",
}: {
  board: BacktestBoardLite;
  mode?: "hash" | "page";
}) {
  const rows = familiesFromBoard(board);
  if (!rows.length) {
    return (
      <section id="overview" className="space-y-3">
        <h2 className="text-lg font-semibold tracking-tight">回测总览</h2>
        <Card>
          <p className="text-sm text-muted">还没有回测数字。到评测页跑完一家就会出现在这里。</p>
        </Card>
      </section>
    );
  }

  const bars = rows.map((r) => ({
    名: r.name,
    同秒: Number((r.same * 100).toFixed(1)),
    延迟: Number((r.delay * 100).toFixed(1)),
  }));
  const lines = combinedMonths(rows);
  const lineKeys = rows.map((r) => r.name);

  function href(id: string) {
    return mode === "page" ? `/quant#${id}` : `#${id}`;
  }

  return (
    <section id="overview" className="min-w-0 space-y-5">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs uppercase tracking-[0.18em] text-subtle">Backtests · 1m + L2 sample</p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight md:text-xl">回测总览</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            已经跑过的都在这张图上。柱是同秒 vs 60 秒后等权，线是有成交的月份。不下单。
          </p>
        </div>
        {mode === "page" ? (
          <Link to="/quant" className="text-sm text-accent hover:opacity-80">
            打开评测细表 →
          </Link>
        ) : null}
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {rows.map((r) => (
          <FamilyCard key={r.id} row={r} href={href(r.href)} />
        ))}
      </div>

      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <Card className="min-w-0">
          <h3 className="text-sm font-medium">同秒 vs 60 秒后</h3>
          <p className="mt-1 text-xs text-subtle">单位 ¢ / 份。长尾的「延迟」是滚动等权，不是 60 秒。</p>
          <div className="mt-3 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={bars} barGap={2} barSize={12}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="名" tick={AXIS} axisLine={false} tickLine={false} interval={0} />
                <YAxis tick={AXIS} axisLine={false} tickLine={false} unit="¢" />
                <Tooltip contentStyle={TOOLTIP} />
                <Bar dataKey="同秒" fill="var(--color-accent)" radius={3} />
                <Bar dataKey="延迟" fill="var(--color-warn)" radius={3} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card className="min-w-0">
          <h3 className="text-sm font-medium">按月 60 秒后</h3>
          <p className="mt-1 text-xs text-subtle">空月不连线。Maker 只有 2 月那一小时。</p>
          <div className="mt-3 h-56">
            {lines.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={lines}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="月" tick={AXIS} axisLine={false} tickLine={false} />
                  <YAxis tick={AXIS} axisLine={false} tickLine={false} unit="¢" />
                  <Tooltip contentStyle={TOOLTIP} />
                  <Legend wrapperStyle={{ fontSize: 11, color: "var(--color-muted)" }} />
                  {lineKeys.map((k, i) => (
                    <Line
                      key={k}
                      type="monotone"
                      dataKey={k}
                      stroke={LINE_COLORS[i % LINE_COLORS.length]}
                      strokeWidth={1.75}
                      dot={false}
                      connectNulls={false}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-sm text-muted">还没有按月序列。</p>
            )}
          </div>
        </Card>
      </div>
    </section>
  );
}

function FamilyCard({ row, href }: { row: FamilyViz; href: string }) {
  const inner = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs text-subtle">{row.family}</p>
          <h3 className="mt-0.5 text-sm font-medium">{row.name}</h3>
        </div>
        <Badge
          tone={row.verdict === "falsified" ? "danger" : row.verdict === "watch" ? "warn" : "default"}
        >
          {VERDICT_LABEL[row.verdict]}
        </Badge>
      </div>
      <p className={`mt-3 font-mono text-2xl tabular-nums tracking-tight ${row.delay > 0 ? "text-ok" : "text-danger"}`}>
        {cents(row.delay)}
      </p>
      <p className="mt-1 text-xs text-muted">
        {row.delayLabel} · {row.n} {row.nLabel}
        {row.survive ? ` · 存活 ${(row.survive * 100).toFixed(0)}%` : ""}
      </p>
      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-subtle">{row.note}</p>
    </>
  );

  return (
    <a href={href} className="block">
      <Card className="h-full transition-opacity hover:opacity-90">{inner}</Card>
    </a>
  );
}
