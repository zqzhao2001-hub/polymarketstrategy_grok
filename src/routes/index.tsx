import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getDashboard } from "@/lib/server/orbit";
import { getPaperBook } from "@/lib/server/paper";
import { getBtOverview } from "@/lib/server/backtest";
import type { FamilyViz } from "@/lib/quant/bt-viz";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { BacktestCorner, BacktestOverview } from "@/components/bt-overview";
import { CATEGORY_LABEL, FAMILY_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/labels";

export const Route = createFileRoute("/")({
  loader: async () => {
    const [dash, paper, overview] = await Promise.all([
      getDashboard(),
      getPaperBook(),
      getBtOverview().catch((): FamilyViz[] => []),
    ]);
    return { ...dash, paper, overview };
  },
  component: Home,
});

function Home() {
  const { strategies, events, byCategory, byStatus, byFamily, paper, harvest, overview } =
    Route.useLoaderData();

  const queued = strategies.filter((s) => s.status === "queued_backtest").length;
  const keptTotal = (harvest ?? []).reduce((n, h) => n + h.kept, 0);
  const scannedTotal = (harvest ?? []).reduce((n, h) => n + h.scanned, 0);
  const chart = byCategory.map((r) => ({
    name: CATEGORY_LABEL[r.category] ?? r.category,
    n: r.n,
  }));

  return (
    <div className="space-y-8">
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <header>
          <p className="text-xs uppercase tracking-[0.18em] text-subtle">
            Polymarket · Production research
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight md:text-4xl">
            策略指挥台
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            按月检索 GitHub / X / 论文，去掉 SEO 空壳后再入库。前端展示，不直接实盘。
          </p>
          <p className="mt-4 flex flex-wrap gap-x-4 gap-y-2">
            <Link to="/arb" className="text-sm text-accent hover:opacity-80">
              套利台：活盘扫描 + 回测带采集 →
            </Link>
            <Link to="/quant" className="text-sm text-accent hover:opacity-80">
              评测细表 →
            </Link>
          </p>
        </header>
        <BacktestCorner families={overview} />
      </div>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="策略总数" value={strategies.length} />
        <Kpi label="待回测" value={queued} hint="优先队列" />
        <Kpi label="去壳入库" value={keptTotal} hint={`${scannedTotal} 扫描`} />
        <Kpi label="模拟现金" value={`$${(paper.cashCents / 100).toFixed(0)}`} hint="Paper 账本" />
      </section>

      <BacktestOverview families={overview} mode="page" chrome="body" />

      <section className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <h2 className="text-sm font-medium">市场分布</h2>
          <div className="mt-4 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} barSize={28}>
                <CartesianGrid stroke="#243040" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fill: "#8b97a6", fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: "#8b97a6", fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  width={28}
                />
                <Tooltip
                  cursor={{ fill: "#171d27" }}
                  contentStyle={{
                    background: "#10151c",
                    border: "1px solid #243040",
                    borderRadius: 8,
                    color: "#e8edf2",
                  }}
                />
                <Bar dataKey="n" fill="#5eead4" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card className="lg:col-span-2">
          <h2 className="text-sm font-medium">流水线漏斗</h2>
          <ul className="mt-4 space-y-3">
            {["catalogued", "ai_reading", "evaluated", "queued_backtest", "paper"].map(
              (st) => {
                const n = byStatus.find((x) => x.status === st)?.n ?? 0;
                const pct = strategies.length
                  ? Math.round((n / strategies.length) * 100)
                  : 0;
                return (
                  <li key={st}>
                    <div className="mb-1 flex justify-between text-xs text-muted">
                      <span>{STATUS_LABEL[st]}</span>
                      <span className="font-mono tabular-nums">{n}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-elevated">
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </li>
                );
              },
            )}
          </ul>
        </Card>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium">策略类型</h2>
        <div className="flex flex-wrap gap-2">
          {(byFamily ?? []).map((r) => (
            <span
              key={r.family}
              className="inline-flex h-11 items-center gap-2 rounded-full border border-border px-3 text-xs"
            >
              <span>{FAMILY_LABEL[r.family] ?? r.family}</span>
              <span className="font-mono tabular-nums text-subtle">{r.n}</span>
            </span>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-end justify-between">
          <h2 className="text-sm font-medium">按月检索</h2>
          <Link to="/pipeline" className="text-xs text-accent hover:opacity-80">
            流水线时间线
          </Link>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-2">
          {(harvest ?? []).map((h) => (
            <div
              key={h.id}
              className="w-36 shrink-0 rounded-xl border border-border bg-surface p-3"
            >
              <div className="font-mono text-xs tabular-nums text-subtle">{h.month}</div>
              <div className="mt-1 flex items-baseline gap-1">
                <span className="font-mono text-lg tabular-nums">{h.kept}</span>
                <span className="text-xs text-subtle">入库</span>
              </div>
              <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">
                {h.kept === 0 ? "零入库" : h.highlight}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-end justify-between">
          <h2 className="text-sm font-medium">优先队列</h2>
          <Link to="/quant" className="text-xs text-accent hover:opacity-80">
            量化评测
          </Link>
        </div>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-elevated text-xs text-subtle">
              <tr>
                <th className="px-4 py-3 font-medium">策略</th>
                <th className="px-4 py-3 font-medium">市场</th>
                <th className="px-4 py-3 font-medium">类型</th>
                <th className="px-4 py-3 font-medium">状态</th>
                <th className="px-4 py-3 font-medium">P</th>
                <th className="px-4 py-3 font-medium">置信</th>
              </tr>
            </thead>
            <tbody>
              {strategies.slice(0, 8).map((s) => (
                <tr key={s.id} className="border-t border-border">
                  <td className="px-4 py-3">
                    <Link
                      to="/strategies/$id"
                      params={{ id: String(s.id) }}
                      className="font-medium hover:text-accent"
                    >
                      {s.name}
                    </Link>
                    <div className="text-xs text-subtle">{s.edge_type}</div>
                  </td>
                  <td className="px-4 py-3 text-muted">
                    {CATEGORY_LABEL[s.category] ?? s.category}
                  </td>
                  <td className="px-4 py-3 text-muted">
                    {FAMILY_LABEL[s.family] ?? s.family}
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Badge>
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-muted">
                    {s.priority}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums">{s.confidence}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium">最近流水线事件</h2>
        <ul className="space-y-2">
          {events.map((e) => (
            <li
              key={e.id}
              className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <span className="text-sm">{e.name}</span>
                <span className="ml-2 text-xs text-subtle">{e.detail}</span>
              </div>
              <Badge tone={STATUS_TONE[e.event_type] ?? "default"}>
                {STATUS_LABEL[e.event_type] ?? e.event_type}
              </Badge>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Kpi({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <Card>
      <div className="text-xs text-subtle">{label}</div>
      <div className="mt-2 font-mono text-2xl tabular-nums tracking-tight">
        {value}
      </div>
      {hint ? <div className="mt-1 text-xs text-subtle">{hint}</div> : null}
    </Card>
  );
}
