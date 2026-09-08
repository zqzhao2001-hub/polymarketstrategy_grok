import { createFileRoute } from "@tanstack/react-router";
import { getSourceBoard, type ProbeStatus } from "@/lib/server/sources";
import { SOURCE_LAYERS } from "@/lib/sources/catalog";
import { WEATHER_CITIES } from "@/lib/weather-cities";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { VizShelf } from "@/components/viz-shelf";
import { vizSources } from "@/lib/quant/viz-adapters";

export const Route = createFileRoute("/sources")({
  loader: () => getSourceBoard(),
  component: SourcesPage,
});

function tone(s: ProbeStatus): "ok" | "danger" | "warn" | "accent" | "default" {
  if (s === "live") return "ok";
  if (s === "down") return "danger";
  if (s === "deprecated") return "danger";
  if (s === "auth") return "warn";
  return "default";
}

function label(s: ProbeStatus) {
  if (s === "live") return "通";
  if (s === "down") return "挂";
  if (s === "deprecated") return "停用";
  if (s === "auth") return "要密钥";
  return "未接探针";
}

function SourcesPage() {
  const { probedAt, rows } = Route.useLoaderData();
  const live = rows.filter((r) => r.status === "live").length;
  const wired = rows.filter((r) => r.wired).length;
  const dead = rows.filter((r) => r.status === "down" || r.status === "deprecated").length;

  return (
    <div className="space-y-8">
      <header>
        <p className="text-xs uppercase tracking-[0.18em] text-subtle">
          Sources · live probe
        </p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">数据源</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
          刚才实测过的接口。Gamma / CLOB / Data API 是官方三层；天气结算必须用
          resolutionSource 站点，不能用网格预报冒充观测。
        </p>
        <p className="mt-2 text-xs text-subtle">
          探测 {new Date(probedAt).toLocaleTimeString()} · 通 {live} · 已接入 {wired} ·
          挂/停用 {dead}
        </p>
      </header>

      <VizShelf
        docs={[
          vizSources({
            live,
            wired,
            dead,
            rows: rows.map((r) => ({
              name: r.name,
              status: r.status,
              detail: r.detail,
              layer: r.layer,
            })),
          }),
        ]}
      />

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card>
          <div className="text-xs text-subtle">官方可读</div>
          <div className="mt-2 font-mono text-2xl tabular-nums">{live}</div>
        </Card>
        <Card>
          <div className="text-xs text-subtle">策略已接线</div>
          <div className="mt-2 font-mono text-2xl tabular-nums">{wired}</div>
        </Card>
        <Card>
          <div className="text-xs text-subtle">要密钥 / 未探</div>
          <div className="mt-2 font-mono text-2xl tabular-nums">
            {rows.filter((r) => r.status === "auth" || r.status === "unwired").length}
          </div>
        </Card>
        <Card>
          <div className="text-xs text-subtle">禁止使用</div>
          <div className="mt-2 font-mono text-2xl tabular-nums">{dead}</div>
        </Card>
      </section>

      <Card>
        <h2 className="text-sm font-medium">天气结算站（写在合约 resolutionSource）</h2>
        <p className="mt-2 text-sm text-muted">
          Dallas 是 Love Field (KDAL) 不是 DFW；伦敦是 City (EGLC) 不是 Heathrow。观测用
          METAR 过去 18 小时最高温，预报仍用 Open-Meteo 打在同一坐标。
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead className="text-xs text-subtle">
              <tr>
                <th className="py-2 pr-3 font-medium">城市</th>
                <th className="py-2 pr-3 font-medium">ICAO</th>
                <th className="py-2 pr-3 font-medium">NWS site</th>
                <th className="py-2 font-medium">坐标</th>
              </tr>
            </thead>
            <tbody>
              {WEATHER_CITIES.map((c) => (
                <tr key={c.icao} className="border-t border-border">
                  <td className="py-2 pr-3">{c.name}</td>
                  <td className="py-2 pr-3 font-mono">{c.icao}</td>
                  <td className="py-2 pr-3 font-mono">{c.site}</td>
                  <td className="py-2 font-mono text-xs text-muted">
                    {c.lat.toFixed(3)}, {c.lon.toFixed(3)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {SOURCE_LAYERS.map((layer) => {
        const group = rows.filter((r) => r.layer === layer.key);
        if (!group.length) return null;
        return (
          <section key={layer.key} className="space-y-3">
            <div>
              <h2 className="text-sm font-medium">{layer.label}</h2>
              <p className="text-xs text-subtle">{layer.blurb}</p>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {group.map((s) => (
                <Card key={s.id}>
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-sm font-medium">{s.name}</h3>
                    <div className="flex gap-1">
                      {s.wired ? <Badge tone="ok">已接</Badge> : <Badge>目录</Badge>}
                      <Badge tone={tone(s.status)}>
                        {label(s.status)}
                        {s.ms != null ? ` ${s.ms}ms` : ""}
                      </Badge>
                    </div>
                  </div>
                  <p className="mt-3 text-sm text-muted">{s.coverage}</p>
                  <p className="mt-2 text-sm text-subtle">{s.notes}</p>
                  <p className="mt-2 text-xs text-subtle">{s.detail}</p>
                  {s.url ? (
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-3 inline-block text-xs text-accent hover:opacity-80"
                    >
                      打开
                    </a>
                  ) : null}
                </Card>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
