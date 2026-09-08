import { createFileRoute, Link } from "@tanstack/react-router";
import { listHarvest, listStrategies } from "@/lib/server/orbit";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { VizShelf } from "@/components/viz-shelf";
import { vizHarvest } from "@/lib/quant/viz-adapters";
import { CATEGORY_LABEL, FAMILY_LABEL, STATUS_FLOW, STATUS_LABEL, STATUS_TONE } from "@/lib/labels";

export const Route = createFileRoute("/pipeline")({
  loader: async () => {
    const [strategies, harvest] = await Promise.all([listStrategies(), listHarvest()]);
    return { strategies, harvest };
  },
  component: PipelinePage,
});

function PipelinePage() {
  const { strategies: list, harvest } = Route.useLoaderData();
  const kept = harvest.reduce((n, h) => n + h.kept, 0);
  const scanned = harvest.reduce((n, h) => n + h.scanned, 0);
  const spam = harvest.reduce((n, h) => n + h.spam, 0);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">评估流水线</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          按月检索 GitHub / X / 论文，去掉 SEO 空壳后再入库。卡片可点进详情推进状态。
        </p>
        <p className="mt-2 font-mono text-xs tabular-nums text-subtle">
          {harvest.length} 个月 · 扫描 {scanned} · 入库 {kept} · 丢掉 {spam}
        </p>
      </header>

      <VizShelf docs={[vizHarvest(harvest)]} />

      <section className="flex gap-3 overflow-x-auto pb-2">
        {harvest.map((h) => (
          <Card
            key={h.id}
            className={
              h.kept === 0
                ? "w-56 shrink-0 border-dashed p-3 opacity-70"
                : "w-56 shrink-0 p-3"
            }
          >
            <div className="flex items-baseline justify-between">
              <span className="font-mono text-xs tabular-nums text-subtle">{h.month}</span>
              <span className="text-xs text-subtle">{h.channel}</span>
            </div>
            <div className="mt-2 font-mono text-lg tabular-nums tracking-tight">
              {h.kept}
              <span className="ml-1 text-xs text-subtle">/ {h.scanned}</span>
            </div>
            <p className="mt-1 text-sm leading-snug">{h.highlight}</p>
            <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted">{h.notes}</p>
            <p className="mt-2 font-mono text-xs tabular-nums text-subtle">垃圾 {h.spam}</p>
          </Card>
        ))}
      </section>

      <div className="flex gap-3 overflow-x-auto pb-4">
        {STATUS_FLOW.map((st) => {
          const items = list.filter((s) => s.status === st);
          return (
            <div key={st} className="w-64 shrink-0">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-medium">{STATUS_LABEL[st]}</span>
                <span className="font-mono text-xs tabular-nums text-subtle">
                  {items.length}
                </span>
              </div>
              <div className="space-y-2">
                {items.map((s) => (
                  <Link key={s.id} to="/strategies/$id" params={{ id: String(s.id) }}>
                    <Card className="p-3 transition-colors duration-150 hover:border-accent/40">
                      <div className="text-sm font-medium">{s.name}</div>
                      <div className="mt-1 text-xs text-subtle">
                        {CATEGORY_LABEL[s.category]} · {FAMILY_LABEL[s.family] ?? s.family}
                      </div>
                      <div className="mt-2 flex items-center justify-between">
                        <Badge tone={STATUS_TONE[st]}>P{s.priority}</Badge>
                        <span className="font-mono text-xs tabular-nums text-muted">
                          {s.confidence}
                        </span>
                      </div>
                    </Card>
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
