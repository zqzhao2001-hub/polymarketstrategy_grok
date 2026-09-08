import { createFileRoute, Link } from "@tanstack/react-router";
import { listStrategies } from "@/lib/server/orbit";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { FAMILY_LABEL } from "@/lib/labels";
import { MARKETS } from "@/lib/taxonomy";
import { VizShelf } from "@/components/viz-shelf";
import { vizMarkets } from "@/lib/quant/viz-adapters";

export const Route = createFileRoute("/markets")({
  loader: () => listStrategies(),
  component: MarketsPage,
});

function MarketsPage() {
  const list = Route.useLoaderData();
  const venue = MARKETS.filter((m) => m.kind === "venue");
  const support = MARKETS.filter((m) => m.kind === "support");

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">细分市场</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          按 Polymarket 浏览栏对齐：政治、体育、天气、加密、金融、文娱、科学、科技、国际。策略类型挂在每个板块下面。
        </p>
      </header>

      <VizShelf
        docs={[
          vizMarkets(
            MARKETS.filter((m) => m.kind === "venue").map((m) => ({
              key: m.key,
              label: m.label,
              n: list.filter((s) => s.category === m.key).length,
            })),
          ),
        ]}
      />

      <section className="space-y-3">
        <h2 className="text-sm font-medium">交易板块</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {venue.map((m) => {
            const items = list.filter((s) => s.category === m.key);
            return (
              <Card key={m.key} className="flex flex-col">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-medium">{m.label}</h3>
                    <p className="mt-1 text-xs text-subtle">{m.poly}</p>
                  </div>
                  <Badge tone={items.length ? "accent" : "default"}>
                    {items.length ? `${items.length} 条策略` : "待覆盖"}
                  </Badge>
                </div>
                <p className="mt-3 flex-1 text-sm leading-relaxed text-muted">{m.body}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {m.fits.map((f) => (
                    <Badge key={f}>{FAMILY_LABEL[f]}</Badge>
                  ))}
                </div>
                {items.length ? (
                  <ul className="mt-4 space-y-2">
                    {items.map((s) => (
                      <li key={s.id} className="flex items-baseline justify-between gap-3">
                        <Link
                          to="/strategies/$id"
                          params={{ id: String(s.id) }}
                          className="text-sm hover:text-accent"
                        >
                          {s.name}
                        </Link>
                        <span className="shrink-0 text-xs text-subtle">
                          {FAMILY_LABEL[s.family] ?? s.family}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-4 text-xs text-subtle">还没有入库策略。结构套利和新闻窗口可先作扫描模板。</p>
                )}
              </Card>
            );
          })}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">底座（不是盘口）</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {support.map((m) => {
            const items = list.filter((s) => s.category === m.key);
            return (
              <Card key={m.key}>
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-medium">{m.label}</h3>
                  <Badge>{items.length} 条</Badge>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-muted">{m.body}</p>
                <ul className="mt-4 space-y-2">
                  {items.map((s) => (
                    <li key={s.id}>
                      <Link
                        to="/strategies/$id"
                        params={{ id: String(s.id) }}
                        className="text-sm hover:text-accent"
                      >
                        {s.name}
                      </Link>
                      <span className="ml-2 text-xs text-subtle">
                        {FAMILY_LABEL[s.family] ?? s.family}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}
