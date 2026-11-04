import { createFileRoute, Link } from "@tanstack/react-router";
import { getDashboard } from "@/lib/server/orbit";
import { getPaperBook } from "@/lib/server/paper";
import { getVizDocs } from "@/lib/server/viz-store";
import { VizShelf } from "@/components/viz-shelf";
import { Badge } from "@/components/ui/badge";
import { LAB_QUEUE } from "@/lib/quant/lab-queue";
import { vizDesk, vizFamilies } from "@/lib/quant/viz-adapters";
import { CATEGORY_LABEL, FAMILY_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/labels";

export const Route = createFileRoute("/")({
  loader: async () => {
    const [dash, paper, viz] = await Promise.all([getDashboard(), getPaperBook(), getVizDocs()]);
    return { ...dash, paper, viz };
  },
  component: Home,
});

function Home() {
  const { strategies, events, byCategory, byStatus, byFamily, paper, harvest, viz } =
    Route.useLoaderData();

  const queued = strategies.filter((s) => s.status === "queued_backtest").length;
  const tested = LAB_QUEUE.filter((r) => r.status === "tested").length;
  const blocked = LAB_QUEUE.filter((r) => r.status === "blocked").length;
  const keptTotal = (harvest ?? []).reduce((n, h) => n + h.kept, 0);
  const scannedTotal = (harvest ?? []).reduce((n, h) => n + h.scanned, 0);
  const live = viz.filter((d) => d.progress || d.running);
  const weather = viz
    .filter((d) => d.family === "天气")
    .sort((a, b) => {
      const order = ["weather-desk", "weather-oracle", "iem-metar", "weather-nowcast", "weather-ladder"];
      return order.indexOf(a.id) - order.indexOf(b.id);
    });
  const desk = [
    vizDesk({
      strategyN: strategies.length,
      queued,
      tested,
      blocked,
      kept: keptTotal,
      scanned: scannedTotal,
      cash: `$${(paper.cashCents / 100).toFixed(0)}`,
      byCategory,
      byStatus,
      byFamily: byFamily ?? [],
      harvest: harvest ?? [],
    }),
    vizFamilies(byFamily ?? []),
  ];

  return (
    <div className="space-y-8">
      <header>
        <p className="text-xs uppercase tracking-[0.18em] text-subtle">
          Polymarket · Production research
        </p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight md:text-4xl">
          策略指挥台
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
          69 是入库目录（GitHub/论文），不是 69 套都能跑的回测核。已回测的在回测页；缺 Kalshi/赔率/新闻的标未测。不下单。
        </p>
        <p className="mt-4 flex flex-wrap gap-x-4 gap-y-2">
          <Link to="/arb" className="text-sm text-accent hover:opacity-80">
            套利台：活盘扫描 + 回测带采集 →
          </Link>
          <Link to="/quant" className="text-sm text-accent hover:opacity-80">
            回测细表 →
          </Link>
        </p>
      </header>

      <VizShelf docs={weather.filter((d) => d.id === "weather-desk" || d.id === "weather-oracle" || d.id === "iem-metar")} />

      <VizShelf docs={[...live, ...desk]} compact />

      <section>
        <div className="mb-3 flex items-end justify-between">
          <h2 className="text-sm font-medium">优先队列</h2>
          <Link to="/quant" className="text-xs text-accent hover:opacity-80">
            回测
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
