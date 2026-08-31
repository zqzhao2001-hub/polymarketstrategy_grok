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
  formatMonth,
  monthGrid,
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

function combinedMonths(rows: FamilyViz[]) {
  const { months, lookup } = monthGrid(rows);
  return months.map((month) => {
    const point: Record<string, string | number> = { 月: formatMonth(month) };
    for (const r of rows) {
      const hit = lookup[r.id]?.[month];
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

export function BacktestCorner({ families }: { families: FamilyViz[] }) {
  const rows = families;
  const { recent, lookup } = monthGrid(rows);
  const last = recent.at(-1);
  return (
    <aside id="bt-corner" className="lg:sticky lg:top-6">
      <Card className="rounded-2xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs uppercase tracking-[0.18em] text-subtle">Backtest</p>
            <h2 className="mt-1 text-sm font-semibold tracking-tight">回测</h2>
          </div>
          <Link to="/quant" hash="overview" className="text-xs text-accent hover:opacity-80">
            细表 →
          </Link>
        </div>
        {!rows.length ? (
          <p className="mt-3 text-sm text-muted">还没有数字。</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {rows.map((r) => (
              <li key={r.id} className="flex items-baseline justify-between gap-2 text-sm">
                <span className="min-w-0 truncate text-muted">{r.name}</span>
                <span className="flex shrink-0 items-baseline gap-2">
                  <span
                    className={`font-mono tabular-nums ${r.delay > 0 ? "text-ok" : "text-danger"}`}
                  >
                    {cents(r.delay)}
                  </span>
                  <Badge
                    tone={r.verdict === "falsified" ? "danger" : r.verdict === "watch" ? "warn" : "default"}
                  >
                    {VERDICT_LABEL[r.verdict]}
                  </Badge>
                </span>
              </li>
            ))}
          </ul>
        )}
        {last ? (
          <p className="mt-3 text-xs text-subtle">
            最近月 {formatMonth(last)}
            {rows.some((r) => (lookup[r.id]?.[last]?.n ?? 0) > 0)
              ? " · 已结算"
              : ""}
          </p>
        ) : null}
      </Card>
    </aside>
  );
}

export function BacktestOverview({
  board,
  families,
  mode = "hash",
  chrome = "full",
}: {
  board?: BacktestBoardLite;
  families?: FamilyViz[];
  mode?: "hash" | "page";
  chrome?: "full" | "body";
}) {
  const rows = families ?? familiesFromBoard(board ?? {});
  if (!rows.length) {
    if (chrome === "body") return null;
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
    <section id="overview" className="min-w-0 max-w-full space-y-5 overflow-x-hidden">
      {chrome === "full" ? (
        <>
          <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs uppercase tracking-[0.18em] text-subtle">Backtests · 1m + L2 sample</p>
              <h2 className="mt-1 text-lg font-semibold tracking-tight md:text-xl">回测总览</h2>
              <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
                已经跑过的都在这张图上。下面按日历月摊开，空格就是没成交。最近四个月加了底。不下单。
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
        </>
      ) : null}

      <RecentMonths rows={rows} />
      <MonthTable rows={rows} />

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
          <h3 className="text-sm font-medium">按月延迟</h3>
          <p className="mt-1 text-xs text-subtle">横轴是日历月。空月不连线。</p>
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

function RecentMonths({ rows }: { rows: FamilyViz[] }) {
  const { recent, lookup } = monthGrid(rows);
  if (recent.length < 2) return null;
  return (
    <Card className="min-w-0">
      <h3 className="text-sm font-medium">最近四个月 · Polymarket 已结算</h3>
      <p className="mt-1 text-xs text-subtle">只看刚结束的日历月。数字是延迟等权，右边是笔数。</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <thead>
            <tr className="border-b border-border text-subtle">
              <th className="px-2 py-2 font-medium">策略</th>
              {recent.map((m) => (
                <th key={m} className="px-2 py-2 font-mono font-medium text-accent">
                  {formatMonth(m)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-border">
                <td className="px-2 py-2">{r.name}</td>
                {recent.map((m) => {
                  const cell = lookup[r.id]?.[m];
                  if (!cell || cell.n <= 0) {
                    return (
                      <td key={m} className="px-2 py-2 font-mono text-subtle">
                        —
                      </td>
                    );
                  }
                  const v = cell.delay * 100;
                  const tone = v > 0 ? "text-ok" : "text-danger";
                  return (
                    <td key={m} className={`px-2 py-2 font-mono tabular-nums ${tone}`}>
                      {`${v > 0 ? "+" : ""}${v.toFixed(1)}¢`}
                      <span className="ml-1 text-xs text-subtle">{cell.n}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function MonthTable({ rows }: { rows: FamilyViz[] }) {
  const { months, recent, lookup } = monthGrid(rows);
  if (!months.length) return null;
  const recentSet = new Set(recent);
  return (
    <Card className="min-w-0">
      <h3 className="text-sm font-medium">按月明细</h3>
      <p className="mt-1 text-xs text-subtle">格子里是延迟等权（¢）和笔数。空格 = 该月没有信号。最近四个月着色。</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-max min-w-full text-left text-xs">
          <thead>
            <tr className="border-b border-border text-subtle">
              <th className="sticky left-0 z-10 bg-surface px-2 py-2 font-medium">策略</th>
              {months.map((m) => (
                <th
                  key={m}
                  className={`px-2 py-2 font-mono font-medium ${recentSet.has(m) ? "text-accent" : ""}`}
                >
                  {formatMonth(m)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-border">
                <td className="sticky left-0 z-10 bg-surface px-2 py-2 text-fg">{r.name}</td>
                {months.map((m) => {
                  const cell = lookup[r.id]?.[m];
                  if (!cell || cell.n <= 0) {
                    return (
                      <td key={m} className="px-2 py-2 font-mono text-subtle">
                        ·
                      </td>
                    );
                  }
                  const v = cell.delay * 100;
                  const tone = v > 0 ? "text-ok" : v < 0 ? "text-danger" : "text-muted";
                  return (
                    <td key={m} className={`px-2 py-2 font-mono tabular-nums ${tone}`}>
                      <span>{`${v > 0 ? "+" : ""}${v.toFixed(1)}`}</span>
                      <span className="ml-1 text-subtle">{cell.n}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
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
