import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ARB_KIND_LABEL, ARB_PLAYS } from "@/lib/arb/playbook";
import { getTapeBoard, runTapeHarvest } from "@/lib/server/tape";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CATEGORY_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/labels";

export const Route = createFileRoute("/arb")({
  loader: () => getTapeBoard(),
  component: ArbPage,
});

function cents(n: number) {
  const v = n * 100;
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(1)}¢`;
}

function usd(n: number) {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}m`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(0)}k`;
  return `$${n.toFixed(0)}`;
}

function ArbPage() {
  const data = Route.useLoaderData();
  const router = useRouter();
  const [tab, setTab] = useState<"plays" | "scan" | "tape">("plays");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const bySlug = useMemo(() => {
    const m = new Map(data.strategies.map((s) => [s.slug, s]));
    return m;
  }, [data.strategies]);

  const live = data.scans.filter((s) => s.verdict === "live");
  const theoretical = data.scans.filter((s) => s.verdict === "theoretical");
  const implications = data.scans.filter((s) => s.kind === "implication");
  const maxCalib = Math.max(1, ...data.calibration.map((b) => b.n));

  async function harvest() {
    setBusy(true);
    setErr("");
    try {
      await runTapeHarvest();
      await router.invalidate();
    } catch {
      setErr("采集失败，请再试一次。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs uppercase tracking-[0.18em] text-subtle">
            Structure · live scan
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">套利台</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            先研究怎么锁定价差：互补、拆合、NegRisk 转换、蕴含、跨所。活盘扫描只记同快照；加密
            taker 互补一律标成理论值。盘口和成交会留下来，过段时间回测。
          </p>
        </div>
        <Button onClick={() => void harvest()} disabled={busy}>
          {busy ? "采集中…" : "采集并扫描"}
        </Button>
      </header>

      {data.error ? <p className="text-sm text-danger">{data.error}</p> : null}
      {err ? <p className="text-sm text-danger">{err}</p> : null}

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="机制" value={ARB_PLAYS.length} hint="入库套利族" />
        <Kpi
          label="活边"
          value={live.length}
          hint={data.run ? `本轮 ${data.run.arb_hits}` : "尚未扫描"}
        />
        <Kpi
          label="市场快照"
          value={data.markets.length}
          hint={data.run ? `${data.run.books} 本盘口` : "等采集"}
        />
        <Kpi
          label="回测点"
          value={data.run?.history_points ?? 0}
          hint={`${data.trades.length} 笔成交`}
        />
      </section>

      <div className="flex h-11 w-fit rounded-full border border-border p-1">
        {(
          [
            ["plays", "机制"],
            ["scan", "扫描"],
            ["tape", "回测带"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={
              tab === key
                ? "rounded-full bg-accent px-4 text-sm font-medium text-accent-fg"
                : "rounded-full px-4 text-sm text-muted hover:text-fg"
            }
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "plays" ? (
        <div className="grid gap-3 md:grid-cols-2">
          {ARB_PLAYS.map((p) => {
            const s = bySlug.get(p.slug);
            return (
              <Card key={p.key} className="flex flex-col">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-medium">{p.title}</h2>
                    <p className="mt-1 text-xs text-subtle">{ARB_KIND_LABEL[p.kind]}</p>
                  </div>
                  <Badge tone={p.live ? "ok" : "default"}>{p.live ? "可扫描" : "研究"}</Badge>
                </div>
                <p className="mt-3 flex-1 text-sm leading-relaxed text-muted">{p.oneLiner}</p>
                <p className="mt-2 font-mono text-xs text-subtle">{p.formula}</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">{p.caveat}</p>
                {s ? (
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <Link
                      to="/strategies/$id"
                      params={{ id: String(s.id) }}
                      className="text-sm hover:text-accent"
                    >
                      {s.name}
                    </Link>
                    <Badge tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Badge>
                  </div>
                ) : (
                  <p className="mt-4 text-xs text-subtle">目录待同步</p>
                )}
              </Card>
            );
          })}
        </div>
      ) : null}

      {tab === "scan" ? (
        <div className="space-y-4">
          <p className="text-sm text-muted">
            {theoretical.length
              ? `${theoretical.length} 条加密互补标成理论值（1 秒延迟常翻负）。`
              : "同快照扫描。活边才值得看深度。"}
            {implications.length ? ` 蕴含 ${implications.length} 对。` : ""}
          </p>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-elevated text-xs text-subtle">
                <tr>
                  <th className="px-4 py-3 font-medium">类型</th>
                  <th className="px-4 py-3 font-medium">市场</th>
                  <th className="px-4 py-3 font-medium">板块</th>
                  <th className="px-4 py-3 font-medium">毛边</th>
                  <th className="px-4 py-3 font-medium">费后</th>
                  <th className="px-4 py-3 font-medium">判定</th>
                </tr>
              </thead>
              <tbody>
                {data.scans.length ? (
                  data.scans.map((s) => (
                    <tr key={s.id} className="border-t border-border align-top">
                      <td className="px-4 py-3">
                        <Badge>{s.kind}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <div className="max-w-sm font-medium leading-snug">{s.title}</div>
                        <p className="mt-1 text-xs leading-relaxed text-subtle">{s.reason}</p>
                      </td>
                      <td className="px-4 py-3 text-muted">
                        {CATEGORY_LABEL[s.category] ?? s.category}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">{cents(s.gross)}</td>
                      <td className="px-4 py-3 font-mono tabular-nums">{cents(s.net)}</td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            s.verdict === "live"
                              ? "ok"
                              : s.verdict === "theoretical"
                                ? "warn"
                                : "default"
                          }
                        >
                          {s.verdict === "live"
                            ? "活边"
                            : s.verdict === "theoretical"
                              ? "理论"
                              : "跳过"}
                        </Badge>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td className="px-4 py-8 text-sm text-muted" colSpan={6}>
                      还没有扫描结果。点右上角采集。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === "tape" ? (
        <div className="space-y-6">
          <p className="text-sm text-muted">
            官方三层：Gamma 发现市场，CLOB 记盘口和价格历史，Data API 记成交。没有队列，不能当
            L3 回放。加密短周期尤其如此。
          </p>
          {data.run ? (
            <p className="font-mono text-xs tabular-nums text-subtle">
              最近一次 {new Date(data.run.started_at).toLocaleString()} · 事件 {data.run.events} ·
              市场 {data.run.markets} · 盘口 {data.run.books} · 成交 {data.run.trades} · 点{" "}
              {data.run.history_points}
            </p>
          ) : null}

          {data.coverage.length ? (
            <div className="flex flex-wrap gap-2">
              {data.coverage.map((c) => (
                <Badge key={c.category}>
                  {CATEGORY_LABEL[c.category] ?? c.category} {c.n}
                </Badge>
              ))}
            </div>
          ) : null}

          {data.calibration.some((b) => b.n) ? (
            <Card>
              <h2 className="text-sm font-medium">YES 价格十分位</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                favorite-longshot 对照：低价 YES 是否偏多。这是快照分布，不是已实现收益。仓位回测在评测页。
              </p>
              <div className="mt-4 flex h-28 items-end gap-1">
                {data.calibration.map((b) => (
                  <div key={b.lo} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                    <div
                      className="w-full rounded-sm bg-accent"
                      style={{ height: `${Math.max(4, (b.n / maxCalib) * 100)}%` }}
                    />
                    <span className="font-mono text-[11px] tabular-nums text-subtle">
                      {Math.round(b.lo * 100)}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}

          {data.histories.length ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {data.histories.slice(0, 2).map((h) => (
                <Card key={h.token_id}>
                  <h2 className="text-sm font-medium">价格历史</h2>
                  <p className="mt-1 line-clamp-2 text-xs text-subtle">{h.question}</p>
                  <div className="mt-3 h-48">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={h.points}>
                        <XAxis dataKey="t" hide />
                        <YAxis
                          domain={[0, 1]}
                          tick={{ fill: "#8b97a6", fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          width={32}
                        />
                        <Tooltip
                          contentStyle={{
                            background: "#10151c",
                            border: "1px solid #243040",
                            borderRadius: 8,
                            color: "#e8edf2",
                          }}
                        />
                        <Line
                          type="monotone"
                          dataKey="p"
                          stroke="#5eead4"
                          dot={false}
                          strokeWidth={2}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
              ))}
            </div>
          ) : null}

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-elevated text-xs text-subtle">
                <tr>
                  <th className="px-4 py-3 font-medium">市场</th>
                  <th className="px-4 py-3 font-medium">板块</th>
                  <th className="px-4 py-3 font-medium">YES</th>
                  <th className="px-4 py-3 font-medium">24h</th>
                  <th className="px-4 py-3 font-medium">结构</th>
                </tr>
              </thead>
              <tbody>
                {data.markets.map((m) => (
                  <tr key={m.condition_id} className="border-t border-border">
                    <td className="px-4 py-3">
                      <div className="max-w-sm leading-snug">{m.question}</div>
                      <p className="mt-1 text-xs text-subtle">{m.event_title}</p>
                    </td>
                    <td className="px-4 py-3 text-muted">
                      {CATEGORY_LABEL[m.category] ?? m.category}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums">
                      {m.yes_price != null ? m.yes_price.toFixed(3) : "—"}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums">{usd(m.volume24)}</td>
                    <td className="px-4 py-3">
                      {m.neg_risk ? <Badge tone="accent">NegRisk</Badge> : <Badge>二元</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-elevated text-xs text-subtle">
                <tr>
                  <th className="px-4 py-3 font-medium">成交</th>
                  <th className="px-4 py-3 font-medium">结果</th>
                  <th className="px-4 py-3 font-medium">方向</th>
                  <th className="px-4 py-3 font-medium">价</th>
                  <th className="px-4 py-3 font-medium">量</th>
                </tr>
              </thead>
              <tbody>
                {data.trades.map((t) => (
                  <tr key={t.id} className="border-t border-border">
                    <td className="px-4 py-3">
                      <div className="max-w-sm leading-snug">{t.title || "—"}</div>
                    </td>
                    <td className="px-4 py-3 text-muted">{t.outcome}</td>
                    <td className="px-4 py-3 text-muted">{t.side}</td>
                    <td className="px-4 py-3 font-mono tabular-nums">
                      {t.price != null ? t.price.toFixed(3) : "—"}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums">
                      {t.size != null ? t.size.toFixed(1) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Kpi({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <Card>
      <div className="text-xs text-subtle">{label}</div>
      <div className="mt-1 font-mono text-2xl tabular-nums">{value}</div>
      {hint ? <div className="mt-1 text-xs text-subtle">{hint}</div> : null}
    </Card>
  );
}
