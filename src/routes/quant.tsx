import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DIMS, QUANT_WEIGHTS } from "@/lib/quant/dims";
import { evaluateQuote, FEE_RATE, peakFeePerShare } from "@/lib/quant/engine";
import { kLabel, type BacktestReport } from "@/lib/quant/backtest";
import { KERNEL_CODE } from "@/lib/quant/kernels";
import { CATEGORY_LABEL, FAMILY_LABEL } from "@/lib/labels";
import { getBacktestBoard, runComplementBt, runDataFillBt, runFavoriteLongshotBt, runFocusBt, runNegRiskBt, runNowcastBt, runPmxtBt } from "@/lib/server/backtest";
import { getVizDocs } from "@/lib/server/viz-store";
import type { PmxtReport } from "@/lib/quant/pmxt";
import { PMXT_LOCKED_HOURS, PMXT_PLAN } from "@/lib/quant/pmxt";
import { listQuantBoard } from "@/lib/server/quant";
import type { ComplementReport } from "@/lib/quant/complement";
import type { NowcastReport } from "@/lib/quant/weather-bt";
import type { NegRiskReport } from "@/lib/quant/negrisk";
import type { LadderReport } from "@/lib/quant/ladder-bt";
import type { OracleReport } from "@/lib/quant/weather-oracle-bt";
import { WX_PROTOCOLS, protocolStatusLabel } from "@/lib/quant/weather-climate";
import { LAB_QUEUE, type LabStatus } from "@/lib/quant/lab-queue";
import { BacktestOverview } from "@/components/bt-overview";
import { VizShelf } from "@/components/viz-shelf";

export const Route = createFileRoute("/quant")({
  loader: async () => {
    const [rows, bt, viz] = await Promise.all([listQuantBoard(), getBacktestBoard(), getVizDocs()]);
    return { rows, bt, viz };
  },
  component: QuantPage,
});

function pct(n: number) {
  const sign = n > 0 ? "+" : "";
  return `${sign}${(n * 100).toFixed(1)}%`;
}

function cents(n: number) {
  const sign = n > 0 ? "+" : "";
  return `${sign}${(n * 100).toFixed(1)}¢`;
}

function QuantPage() {
  const { rows, bt, viz } = Route.useLoaderData();
  const top = rows[0];
  const radar = DIMS.map((d) => ({
    dim: d.label,
    v: top?.scores[d.key] ?? 0,
  }));

  return (
    <div className="space-y-8">
      <header>
        <p className="text-xs uppercase tracking-[0.18em] text-subtle">
          Scoring · prediction markets
        </p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">回测</h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
          已经跑过的回测按月摊开。下面是各家细表。不下单。
        </p>
      </header>

      <BacktestOverview board={bt} mode="hash" />

      <VizShelf
        docs={[
          ...viz.filter((d) => d.family === "天气"),
          ...viz.filter((d) => d.family !== "天气" && (d.grid || d.progress || d.running)),
        ]}
      />

      <LabQueue
        longshot={bt.report}
        complement={bt.complement}
        nowcast={bt.nowcast}
        negrisk={bt.negrisk}
        ladder={bt.ladder}
        oracle={bt.oracle}
        pmxt={bt.pmxt}
      />

      <BacktestPanel initial={bt} />
      <ComplementPanel initial={bt} />
      <WeatherPanel initial={bt} />
      <LadderPanel initial={bt} />
      <OraclePanel initial={bt} />
      <NegRiskPanel initial={bt} />
      <PmxtPanel initial={bt} />

      <Card>
        <h2 className="text-sm font-medium">三层数字，不要混</h2>
        <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
          <li>
            <span className="text-fg">理论上界</span>
            — 同快照 YES+NO 费后缺口。证明盘口出现过，不证明能成交。
          </li>
          <li>
            <span className="text-fg">研究估计</span>
            — BTC/ETH 5m/15m taker 互补，1 秒延迟后 −6%～−10%。短周期 taker 双吃已关闭。
          </li>
          <li>
            <span className="text-fg">可实盘</span>
            — 无。仓位比重是纸面扫描，不是下单。
          </li>
        </ul>
      </Card>

      <Calculator />

      <section className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <h2 className="text-sm font-medium">权重</h2>
          <ul className="mt-4 space-y-2">
            {DIMS.map((d) => (
              <li key={d.key} className="flex items-center justify-between text-sm">
                <span>{d.label}</span>
                <span className="font-mono tabular-nums text-muted">
                  {(QUANT_WEIGHTS[d.key] * 100).toFixed(0)}%
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="lg:col-span-3">
          <h2 className="text-sm font-medium">
            领先画像{top ? ` · ${top.name}` : ""}
          </h2>
          <div className="mt-2 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radar}>
                <PolarGrid stroke="#243040" />
                <PolarAngleAxis dataKey="dim" tick={{ fill: "#8b97a6", fontSize: 11 }} />
                <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                <Radar dataKey="v" stroke="#5eead4" fill="#5eead4" fillOpacity={0.25} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium">记分卡</h2>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[960px] text-left text-xs">
            <thead className="bg-elevated text-subtle">
              <tr>
                <th className="px-3 py-3 font-medium">策略</th>
                <th className="px-3 py-3 font-medium">Orbit</th>
                {DIMS.map((d) => (
                  <th key={d.key} className="px-2 py-3 font-medium">
                    {d.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className="border-t border-border">
                  <td className="px-3 py-2">
                    <Link
                      to="/strategies/$id"
                      params={{ id: String(s.id) }}
                      className="text-sm font-medium hover:text-accent"
                    >
                      {s.name}
                    </Link>
                    <div className="text-xs text-subtle">
                      {CATEGORY_LABEL[s.category]} · {FAMILY_LABEL[s.family] ?? s.family}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-mono text-sm tabular-nums">{s.orbit}</td>
                  {DIMS.map((d) => (
                    <td key={d.key} className="px-2 py-2">
                      <Heat v={s.scores[d.key]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        {DIMS.map((d) => (
          <Card key={d.key}>
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-sm font-medium">{d.label}</h3>
              <span className="font-mono text-xs text-subtle">
                w={(QUANT_WEIGHTS[d.key] * 100).toFixed(0)}%
              </span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-muted">{d.help}</p>
          </Card>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">决策内核</h2>
        {Object.entries(KERNEL_CODE).map(([k, code]) => (
          <Card key={k}>
            <div className="mb-2 flex items-center gap-2">
              <Badge>{FAMILY_LABEL[k] ?? k}</Badge>
            </div>
            <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-muted">
              {code}
            </pre>
          </Card>
        ))}
      </section>
    </div>
  );
}

function BacktestPanel({
  initial,
}: {
  initial: {
    run: { series_n: number; trade_n: number; notes: string } | null;
    report: BacktestReport | null;
    complement?: ComplementReport | null;
    error?: string;
  };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(initial.error ?? "");
  const report = initial.report;

  async function run() {
    setBusy(true);
    setErr("");
    try {
      const board = await runFavoriteLongshotBt();
      if (board?.error) setErr(board.error);
      await router.invalidate();
    } catch {
      setErr("回测失败，请再试一次。");
    } finally {
      setBusy(false);
    }
  }

  async function runFocus() {
    setBusy(true);
    setErr("");
    try {
      const board = await runFocusBt();
      if (board?.error) setErr(board.error);
      await router.invalidate();
    } catch {
      setErr("加样本失败，请再试一次。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="backtest" className="min-w-0 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">热门长尾反转 · 按月回测</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            先验锁死 20¢/80¢。主带是 1 分钟中间价，成交打印只作对照。
            q 与 k 按板块单独估，混合样本不作结论。金融是目前唯一 k 为正的账本，加样本只验证这一本，不改 20¢/80¢。
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:items-end">
          <Button onClick={() => void run()} disabled={busy}>
            {busy ? "采集并回测中…" : report ? "升级到 1 分钟并回测" : "采集已结算盘并按月回测"}
          </Button>
          {report ? (
            <Button variant="secondary" onClick={() => void runFocus()} disabled={busy}>
              {busy ? "采集并回测中…" : "加金融样本"}
            </Button>
          ) : null}
        </div>
      </div>
      {err ? <p className="text-sm text-danger">{err}</p> : null}

      {!report ? (
        <Card>
          <p className="text-sm leading-relaxed text-muted">
            还没有跑过。会拉已结算市场前 14 天的 1 分钟中间价。
          </p>
        </Card>
      ) : (
        <ReportView report={report} notes={initial.run?.notes ?? ""} />
      )}
    </section>
  );
}

function ComplementPanel({
  initial,
}: {
  initial: {
    complement?: ComplementReport | null;
    error?: string;
  };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const report = initial.complement ?? null;

  async function run() {
    setBusy(true);
    setErr("");
    try {
      const board = await runComplementBt();
      if (board?.error) setErr(board.error);
      await router.invalidate();
    } catch {
      setErr("互补回测失败，请再试一次。");
    } finally {
      setBusy(false);
    }
  }

  const cats = report?.categories ?? [];
  const catChart = cats.map((c) => ({
    板块: CATEGORY_LABEL[c.category] ?? c.category,
    同分钟: Number((c.sameMean * 100).toFixed(2)),
    "60秒": Number((c.delayMean * 100).toFixed(2)),
  }));
  const monthChart = (report?.months ?? []).map((m) => ({
    month: m.month.slice(2),
    同分钟: Number((m.sameMean * 100).toFixed(2)),
    "60秒": Number((m.delayMean * 100).toFixed(2)),
    笔数: m.n,
  }));

  return (
    <section id="complement" className="min-w-0 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">YES+NO 互补 · 1 分钟两边</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            同一市场的 YES、NO 各拉一根 1 分钟中间价，禁止用 1−p 当另一边。
            同分钟是理论上界；60 秒后再看还在不在。加密只记理论。规模 1 份，不是 Kelly。
          </p>
        </div>
        <Button onClick={() => void run()} disabled={busy}>
          {busy ? "采集并回测中…" : "采 NO 腿并回测互补"}
        </Button>
      </div>
      {err ? <p className="text-sm text-danger">{err}</p> : null}

      {!report || report.pairN === 0 ? (
        <Card>
          <p className="text-sm leading-relaxed text-muted">
            还没有 NO 腿。会按 CLOB 市场接口取真实 NO token，再拉 14 天 1 分钟中间价。
            {report ? ` 库存 ${report.seriesN} 条 YES。` : ""}
          </p>
        </Card>
      ) : (
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi
              label="两边齐"
              value={`${report.pairN}/${report.seriesN}`}
              hint="YES 与 NO 都是 1 分钟"
            />
            <Kpi
              label="同分钟等权"
              value={cents(report.liveN ? report.liveSameMean : report.sameMean)}
              hint={`信号 ${report.signalN} · 非加密 ${report.liveN}`}
            />
            <Kpi
              label="60 秒后"
              value={cents(report.liveN ? report.liveDelayMean : report.delayMean)}
              hint={`非加密存活 ${(report.liveSurviveRate * 100).toFixed(0)}%`}
            />
            <Kpi
              label="可下单"
              value={report.tradable ? "观察" : "否"}
              hint={report.tradable ? "深度未知，仍不是实盘" : "延迟后不存活或样本不够"}
            />
          </div>

          <Card className={report.tradable ? "border-accent/40" : "border-warn/40"}>
            <p className="text-sm leading-relaxed text-fg">{report.reason}</p>
            <p className="mt-2 text-xs text-subtle">
              阈值 {(report.protocol.minNet * 100).toFixed(1)}¢ · 延迟 {report.protocol.delaySec}s ·
              扫过 {report.protocol.swept}
            </p>
          </Card>

          {report.merge ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Kpi
                label="合 · 同分钟"
                value={cents(report.merge.liveN ? report.merge.liveSameMean : report.merge.sameMean)}
                hint={`卖两边 ${report.merge.signalN} 笔 · 非加密 ${report.merge.liveN}`}
              />
              <Kpi
                label="合 · 60 秒后"
                value={cents(report.merge.liveN ? report.merge.liveDelayMean : report.merge.delayMean)}
                hint={`存活 ${(report.merge.liveSurviveRate * 100).toFixed(0)}%`}
              />
              <Kpi
                label="合 · 可下单"
                value={report.merge.tradable ? "观察" : "否"}
                hint={report.merge.tradable ? "中间价当买一，偏乐观" : "延迟后不存活或样本不够"}
              />
              <Kpi
                label="合 · 最差月"
                value={report.merge.worstMonth == null ? "—" : cents(report.merge.worstMonth)}
                hint={report.merge.worstMonthKey || "无"}
              />
            </div>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <h3 className="text-sm font-medium">按板块 · 同分钟 vs 60 秒</h3>
              <p className="mt-1 text-xs text-subtle">加密柱只作理论。正负不能混成一个仓位。</p>
              <div className="mt-3 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={catChart} barSize={14}>
                    <CartesianGrid stroke="#243040" vertical={false} />
                    <XAxis dataKey="板块" tick={{ fill: "#8b97a6", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis
                      tick={{ fill: "#8b97a6", fontSize: 12 }}
                      axisLine={false}
                      tickLine={false}
                      unit="¢"
                      domain={[
                        (min: number) => Math.min(0, Math.floor(min - 5)),
                        (max: number) => Math.max(0, Math.ceil(max + 5)),
                      ]}
                    />
                    <Tooltip
                      contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }}
                    />
                    <Bar dataKey="同分钟" fill="#5d6a78" radius={4} />
                    <Bar dataKey="60秒" fill="#5eead4" radius={4} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card>
              <h3 className="text-sm font-medium">板块明细</h3>
              <p className="mt-1 text-xs text-subtle">存活 = 60 秒后净边仍 ≥ 0 的比例。</p>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-xs">
                  <thead className="text-subtle">
                    <tr>
                      <th className="pb-2 font-medium">板块</th>
                      <th className="pb-2 font-medium">笔数</th>
                      <th className="pb-2 font-medium">同分钟</th>
                      <th className="pb-2 font-medium">60 秒</th>
                      <th className="pb-2 font-medium">存活</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cats.map((c) => (
                      <tr key={c.category} className="border-t border-border">
                        <td className="py-2">
                          {CATEGORY_LABEL[c.category] ?? c.category}
                          {c.theoreticalOnly ? <span className="ml-2 text-subtle">仅理论</span> : null}
                        </td>
                        <td className="py-2 font-mono tabular-nums">{c.n}</td>
                        <td className={`py-2 font-mono tabular-nums ${c.sameMean < 0 ? "text-danger" : "text-ok"}`}>
                          {cents(c.sameMean)}
                        </td>
                        <td className={`py-2 font-mono tabular-nums ${c.delayMean < 0 ? "text-danger" : "text-ok"}`}>
                          {cents(c.delayMean)}
                        </td>
                        <td className="py-2 font-mono tabular-nums text-subtle">
                          {(c.surviveRate * 100).toFixed(0)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <Card>
            <h3 className="text-sm font-medium">每月同分钟 vs 60 秒</h3>
            <p className="mt-1 text-xs text-subtle">入场月份连续。空月 n=0 仍留在轴上。</p>
            <div className="mt-3 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthChart} barSize={8}>
                  <CartesianGrid stroke="#243040" vertical={false} />
                  <XAxis dataKey="month" tick={{ fill: "#8b97a6", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis
                    tick={{ fill: "#8b97a6", fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                    unit="¢"
                    domain={[
                      (min: number) => Math.min(0, Math.floor(min - 5)),
                      (max: number) => Math.max(0, Math.ceil(max + 5)),
                    ]}
                  />
                  <Tooltip
                    contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }}
                  />
                  <Bar dataKey="同分钟" fill="#5d6a78" radius={4} />
                  <Bar dataKey="60秒" fill="#5eead4" radius={4} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-elevated text-subtle">
                <tr>
                  <th className="px-3 py-3 font-medium">月份</th>
                  <th className="px-3 py-3 font-medium">笔数</th>
                  <th className="px-3 py-3 font-medium">非加密</th>
                  <th className="px-3 py-3 font-medium">同分钟</th>
                  <th className="px-3 py-3 font-medium">60 秒</th>
                  <th className="px-3 py-3 font-medium">存活</th>
                </tr>
              </thead>
              <tbody>
                {(report.months ?? []).map((m) => (
                  <tr key={m.month} className="border-t border-border">
                    <td className="px-3 py-2 font-mono tabular-nums">{m.month}</td>
                    <td className="px-3 py-2 font-mono tabular-nums">{m.n}</td>
                    <td className="px-3 py-2 font-mono tabular-nums">{m.n === 0 ? "—" : m.liveN}</td>
                    <td className={`px-3 py-2 font-mono tabular-nums ${m.n === 0 ? "text-subtle" : m.sameMean < 0 ? "text-danger" : "text-ok"}`}>
                      {m.n === 0 ? "—" : cents(m.sameMean)}
                    </td>
                    <td className={`px-3 py-2 font-mono tabular-nums ${m.n === 0 ? "text-subtle" : m.delayMean < 0 ? "text-danger" : "text-ok"}`}>
                      {m.n === 0 ? "—" : cents(m.delayMean)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums text-subtle">
                      {m.n === 0 ? "—" : `${m.surviveN}/${m.n}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Card>
            <h3 className="text-sm font-medium">协议锁死，没有扫这些</h3>
            <ul className="mt-3 list-disc space-y-1 pl-4 text-sm text-muted">
              {report.protocol.locked.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </section>
  );
}

function WeatherPanel({
  initial,
}: {
  initial: {
    nowcast?: NowcastReport | null;
    error?: string;
  };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const report = initial.nowcast ?? null;

  async function run() {
    setBusy(true);
    setErr("");
    try {
      const board = await runNowcastBt();
      if (board?.error) setErr(board.error);
      await router.invalidate();
    } catch {
      setErr("天气回测失败，请再试一次。");
    } finally {
      setBusy(false);
    }
  }

  async function fill() {
    setBusy(true);
    setErr("");
    try {
      const board = await runDataFillBt();
      if (board?.error) setErr(board.error);
      await router.invalidate();
    } catch {
      setErr("补数据失败，请再试一次。");
    } finally {
      setBusy(false);
    }
  }

  const cityChart = (report?.cities ?? []).map((c) => ({
    城市: c.city,
    同分钟: Number((c.sameMean * 100).toFixed(2)),
    "60秒": Number((c.delayMean * 100).toFixed(2)),
  }));
  const seasonChart = (report?.seasons ?? [])
    .filter((s) => s.n > 0)
    .map((s) => ({
      季: s.season,
      同分钟: Number((s.sameMean * 100).toFixed(2)),
      "60秒": Number((s.delayMean * 100).toFixed(2)),
      笔数: s.n,
    }));
  const monthChart = (report?.months ?? []).map((m) => ({
    month: m.month.slice(2),
    同分钟: Number((m.sameMean * 100).toFixed(2)),
    "60秒": Number((m.delayMean * 100).toFixed(2)),
    笔数: m.n,
  }));

  return (
    <section id="nowcast" className="min-w-0 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">天气 nowcast · METAR 锁仓</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            热门长尾已经走完。这里用 IEM 小时观测的当日最高温，对 1 分钟中间价。
            越过「°F or higher」买 YES；地板档已被越过则买真实 NO。3¢ 不扫。
            夏季边不能直接当全年，冬春要单独看。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void run()} disabled={busy}>
            {busy ? "采集并回测中…" : "采天气并回测 nowcast"}
          </Button>
          <Button variant="ghost" onClick={() => void fill()} disabled={busy}>
            补观测并回测
          </Button>
        </div>
      </div>
      {err ? <p className="text-sm text-danger">{err}</p> : null}

      {!report || report.seriesN === 0 ? (
        <Card>
          <p className="text-sm leading-relaxed text-muted">
            {report?.reason ||
              "还没有天气序列。会拉 NYC / Chicago / Miami / London 已结算的日最高温尾档，并对 LaGuardia 等站点的 IEM ASOS。"}
          </p>
        </Card>
      ) : (
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="天气序列" value={`${report.tapeN}/${report.seriesN}`} hint={`昨日最高 ${report.persistN ?? 0}`} />
            <Kpi
              label="同分钟等权"
              value={cents(report.sameMean)}
              hint={`锁 ${report.lockN} · 死档 ${report.deadN}`}
            />
            <Kpi
              label="60 秒后"
              value={cents(report.delayMean)}
              hint={`存活 ${(report.surviveRate * 100).toFixed(0)}%`}
            />
            <Kpi
              label="可下单"
              value={report.tradable ? "观察" : "否"}
              hint={report.tradable ? "规模 1 份，不是 Kelly" : "延迟后不存活或样本不够"}
            />
          </div>

          <Card className={report.tradable ? "border-accent/40" : "border-warn/40"}>
            <p className="text-sm leading-relaxed text-fg">{report.reason}</p>
            <p className="mt-2 text-xs text-subtle">
              最小边 {(report.protocol.minEdge * 100).toFixed(0)}¢ · 延迟 {report.protocol.delaySec}s ·
              扫过 {report.protocol.swept}
              {report.worstMonthKey ? ` · 最差月 ${report.worstMonthKey} ${cents(report.worstMonth ?? 0)}` : ""}
            </p>
            {report.skipped && Object.keys(report.skipped).length ? (
              <p className="mt-1 text-xs text-subtle">
                跳过 {Object.entries(report.skipped)
                  .map(([k, n]) => `${k} ${n}`)
                  .join(" · ")}
              </p>
            ) : null}
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <h3 className="text-sm font-medium">按城市 · 同分钟 vs 60 秒</h3>
              <p className="mt-1 text-xs text-subtle">观测是 IEM 整 °F，不是 Open-Meteo 网格。</p>
              <div className="mt-3 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={cityChart} barSize={14}>
                    <CartesianGrid stroke="#243040" vertical={false} />
                    <XAxis dataKey="城市" tick={{ fill: "#8b97a6", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} unit="¢" />
                    <Tooltip contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }} />
                    <Bar dataKey="同分钟" fill="#5d6a78" radius={4} />
                    <Bar dataKey="60秒" fill="#5eead4" radius={4} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card>
              <h3 className="text-sm font-medium">按季节</h3>
              <p className="mt-1 text-xs text-subtle">DJF 冬 / MAM 春 / JJA 夏 / SON 秋。夏季正边不能外推。</p>
              <div className="mt-3 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={seasonChart} barSize={18}>
                    <CartesianGrid stroke="#243040" vertical={false} />
                    <XAxis dataKey="季" tick={{ fill: "#8b97a6", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} unit="¢" />
                    <Tooltip contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }} />
                    <Bar dataKey="60秒" fill="#5eead4" radius={4} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>
          <Card>
            <h3 className="text-sm font-medium">按月</h3>
            <p className="mt-1 text-xs text-subtle">空月是当天没有锁仓信号，不是没采到盘。</p>
            <div className="mt-3 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthChart} barSize={10}>
                  <CartesianGrid stroke="#243040" vertical={false} />
                  <XAxis dataKey="month" tick={{ fill: "#8b97a6", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} unit="¢" />
                  <Tooltip contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }} />
                  <Bar dataKey="60秒" fill="#5eead4" radius={4} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="bg-elevated text-subtle">
                <tr>
                  <th className="px-3 py-3 font-medium">城市</th>
                  <th className="px-3 py-3 font-medium">笔数</th>
                  <th className="px-3 py-3 font-medium">同分钟</th>
                  <th className="px-3 py-3 font-medium">60 秒</th>
                  <th className="px-3 py-3 font-medium">存活</th>
                </tr>
              </thead>
              <tbody>
                {(report.cities ?? []).map((c) => (
                  <tr key={c.city} className="border-t border-border">
                    <td className="px-3 py-2">{c.city}</td>
                    <td className="px-3 py-2 font-mono tabular-nums">{c.n}</td>
                    <td className={`px-3 py-2 font-mono tabular-nums ${c.sameMean < 0 ? "text-danger" : "text-ok"}`}>
                      {cents(c.sameMean)}
                    </td>
                    <td className={`px-3 py-2 font-mono tabular-nums ${c.delayMean < 0 ? "text-danger" : "text-ok"}`}>
                      {cents(c.delayMean)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums text-subtle">
                      {(c.surviveRate * 100).toFixed(0)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Card>
            <h3 className="text-sm font-medium">协议锁死，没有扫这些</h3>
            <ul className="mt-3 list-disc space-y-1 pl-4 text-sm text-muted">
              {report.protocol.locked.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </section>
  );
}

function LabQueue({
  longshot,
  complement,
  nowcast,
  negrisk,
  ladder,
  oracle,
  pmxt,
}: {
  longshot: BacktestReport | null | undefined;
  complement: ComplementReport | null | undefined;
  nowcast: NowcastReport | null | undefined;
  negrisk: NegRiskReport | null | undefined;
  ladder: LadderReport | null | undefined;
  oracle: OracleReport | null | undefined;
  pmxt: PmxtReport | null | undefined;
}) {
  const live: Record<string, { status?: LabStatus; note: string }> = {};
  if (longshot) {
    const fin = longshot.categories.find((c) => c.category === "finance");
    live["favorite-longshot"] = {
      status: "tested",
      note: fin
        ? `金融稳健 k=${fin.walk.robustK == null || fin.walk.robustK === 0 ? "0" : kLabel(fin.walk.robustK)}，等权 ${cents(fin.unitMean)}`
        : `稳健 k=${longshot.robustK == null || longshot.robustK === 0 ? "0" : kLabel(longshot.robustK)}`,
    };
  }
  if (complement) {
    live["complement_taker"] = {
      status: "tested",
      note: complement.tradable
        ? `可观察 ${cents(complement.liveDelayMean)}`
        : `60 秒后 ${cents(complement.liveDelayMean)}，不可下单`,
    };
  }
  if (nowcast) {
    live["weather-nowcast"] = {
      status: "tested",
      note: nowcast.tradable
        ? `观察 ${cents(nowcast.delayMean)} · ${nowcast.tradeN} 笔`
        : nowcast.reason.slice(0, 72),
    };
  }
  if (negrisk) {
    live["negrisk-weather"] = {
      status: "tested",
      note: `完整集合 ${negrisk.completeN}/${negrisk.eventN} · 缺口 ${negrisk.tradeN}。费后贴 $1，不是缺档。`,
    };
  }
  if (ladder) {
    live["weather-ladder"] = {
      status: "tested",
      note: ladder.tradable
        ? `观察 ${cents(ladder.delayMean)} · ${ladder.tradeN} 套`
        : ladder.reason.slice(0, 72),
    };
  }
  if (oracle) {
    live["weather-oracle"] = {
      status: "tested",
      note: oracle.tradable
        ? `观察 ${cents(oracle.delayMean)} · ${oracle.tradeN} 笔`
        : oracle.reason.slice(0, 72),
    };
  }
  if (pmxt && pmxt.pairN > 0) {
    live["maker-complement"] = {
      status: "tested",
      note: `Maker 60s ${cents(pmxt.makerDelayMean)} · ${pmxt.pairN} 对 · ${pmxt.sampleHour ?? ""}（不成交）`,
    };
  }
  const tone = (s: LabStatus) =>
    s === "tested" ? "text-ok" : s === "next" ? "text-accent" : "text-subtle";
  const label = (s: LabStatus) => (s === "tested" ? "已回测" : s === "next" ? "这一刀" : "缺数据");

  return (
    <section className="min-w-0 space-y-3">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">实验室队列</h2>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
          Kolberg/PMXT 只给 Polymarket 小时 L2。Kalshi 1 分钟、GDELT 15 分钟、StatsBomb 分钟事件、成交延迟是另接的。体育去水历史仍缺。
        </p>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="bg-elevated text-subtle">
            <tr>
              <th className="px-3 py-3 font-medium">策略</th>
              <th className="px-3 py-3 font-medium">家族</th>
              <th className="px-3 py-3 font-medium">状态</th>
              <th className="px-3 py-3 font-medium">数据</th>
              <th className="px-3 py-3 font-medium">说明</th>
            </tr>
          </thead>
          <tbody>
            {LAB_QUEUE.map((row) => {
              const overlay = live[row.id];
              const status = overlay?.status ?? row.status;
              return (
                <tr key={row.id} className="border-t border-border">
                  <td className="px-3 py-2 text-fg">{row.name}</td>
                  <td className="px-3 py-2 text-muted">{row.family}</td>
                  <td className={`px-3 py-2 font-medium ${tone(status)}`}>{label(status)}</td>
                  <td className="px-3 py-2 text-subtle">{row.tape}</td>
                  <td className="px-3 py-2 text-muted">{overlay?.note ?? row.note}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function LadderPanel({
  initial,
}: {
  initial: { ladder?: LadderReport | null };
}) {
  const report = initial.ladder ?? null;
  const monthRows = (report?.months ?? []).map((m) => ({
    月: m.month.slice(5),
    同分钟: Number((m.sameMean * 100).toFixed(1)),
    延迟: Number((m.delayMean * 100).toFixed(1)),
  }));
  const cityRows = (report?.cities ?? []).map((c) => ({
    城: c.city,
    同分钟: Number((c.sameMean * 100).toFixed(1)),
    延迟: Number((c.delayMean * 100).toFixed(1)),
  }));

  return (
    <section id="ladder" className="min-w-0 space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">天气阶梯 · 昨日最高温</h2>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
          预报是结算站昨天的最高温，零点就知道。不是当日观测，也还不是 GFS。
          RMSE 2.7°F，带宽 ±4°F，只买内档集合。本地 08:00–12:00 第一根对齐的 1 分钟，延迟 60 秒。
        </p>
      </div>
      {!report ? (
        <Card>
          <p className="text-sm text-muted">还没有阶梯结果。先补昨日最高温。</p>
        </Card>
      ) : (
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="事件 / 有预报" value={`${report.eventN}`} hint={`昨日最高 ${report.persistN}`} />
            <Kpi label="同分钟等权" value={cents(report.sameMean)} hint={`${report.tradeN} 套`} />
            <Kpi label="60 秒后" value={cents(report.delayMean)} hint={`存活 ${(report.surviveRate * 100).toFixed(0)}%`} />
            <Kpi label="回测" value={`${report.tradeN} 套`} hint="2 个月样本，不下单" />
          </div>
          <Card className="border-warn/40">
            <p className="text-sm leading-relaxed text-fg">{report.reason}</p>
            <p className="mt-2 text-xs text-subtle">
              RMSE {report.protocol.rmseF}°F · 带宽 ±{report.protocol.bandF}°F · 成本上限 ${report.protocol.maxCost} · 扫过 {report.protocol.swept}
            </p>
          </Card>
          {monthRows.length ? (
            <Card>
              <h3 className="text-sm font-medium">按月 · 同分钟 vs 60 秒</h3>
              <div className="mt-3 h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthRows} barGap={2} barSize={12}>
                    <CartesianGrid stroke="#243040" vertical={false} />
                    <XAxis dataKey="月" tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} unit="¢" />
                    <Tooltip contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }} />
                    <Bar dataKey="同分钟" fill="#5eead4" radius={3} />
                    <Bar dataKey="延迟" fill="#fbbf24" radius={3} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          ) : null}
          {cityRows.length ? (
            <Card>
              <h3 className="text-sm font-medium">按城市</h3>
              <div className="mt-3 h-40">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={cityRows} barGap={2} barSize={14}>
                    <CartesianGrid stroke="#243040" vertical={false} />
                    <XAxis dataKey="城" tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} unit="¢" />
                    <Tooltip contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }} />
                    <Bar dataKey="同分钟" fill="#5eead4" radius={3} />
                    <Bar dataKey="延迟" fill="#fbbf24" radius={3} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          ) : null}
          <Card>
            <h3 className="text-sm font-medium">跳过</h3>
            <p className="mt-2 text-sm text-muted">
              {Object.entries(report.skipped)
                .map(([k, n]) => `${k} ${n}`)
                .join(" · ") || "无"}
            </p>
          </Card>
        </div>
      )}
    </section>
  );
}

function OraclePanel({
  initial,
}: {
  initial: { oracle?: OracleReport | null };
}) {
  const report = initial.oracle ?? null;
  const monthRows = (report?.months ?? []).map((m) => ({
    月: m.month.slice(5),
    同分钟: Number((m.sameMean * 100).toFixed(1)),
    延迟: Number((m.delayMean * 100).toFixed(1)),
  }));
  const cityRows = (report?.cities ?? []).map((c) => ({
    城: c.city,
    RMSE: Number(c.rmse.toFixed(1)),
    延迟: Number((c.delayMean * 100).toFixed(1)),
  }));

  return (
    <section id="oracle" className="min-w-0 space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">天气预报偏差 · 预言机 vs 盘口</h2>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
          预言机是结算站昨天的最高温，以及 Open-Meteo 的日最高预报（网格均值，不是成员工）。
          两台都有时必须同侧，q 取更靠近 0.5 的那个，再和 08:00 的 1 分钟中间价比。只做占优侧。
          观测已经锁死的档归 nowcast。可测雨用湿日频率，英寸总量不编。不成交。
        </p>
      </div>
      <Card>
        <h3 className="text-sm font-medium">气候协议</h3>
        <p className="mt-1 text-xs text-subtle">加轴或换预言机改这一表，可视化会跟上。</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead className="text-subtle">
              <tr>
                <th className="px-2 py-2 font-medium">协议</th>
                <th className="px-2 py-2 font-medium">轴</th>
                <th className="px-2 py-2 font-medium">预言机</th>
                <th className="px-2 py-2 font-medium">状态</th>
              </tr>
            </thead>
            <tbody>
              {WX_PROTOCOLS.map((p) => (
                <tr key={p.id} className="border-t border-border">
                  <td className="px-2 py-2 text-fg">{p.title}</td>
                  <td className="px-2 py-2 text-muted">{p.axis === "temp" ? "温度" : "降雨"}</td>
                  <td className="px-2 py-2 text-muted">{p.oracleLabel}</td>
                  <td className="px-2 py-2 text-subtle">{protocolStatusLabel(p.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {!report ? (
        <Card>
          <p className="text-sm text-muted">还没有预报偏差结果。先补昨日最高温，再开回测页会自动算。</p>
        </Card>
      ) : (
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="天气 / 有预报" value={`${report.seriesN}`} hint={`昨日 ${report.persistN} · GFS ${report.gfsN ?? 0}`} />
            <Kpi label="同分钟等权" value={cents(report.sameMean)} hint={`YES ${report.yesN} · NO ${report.noN}`} />
            <Kpi label="60 秒后" value={cents(report.delayMean)} hint={`存活 ${(report.surviveRate * 100).toFixed(0)}%`} />
            <Kpi label="回测" value={`${report.tradeN} 笔`} hint={report.tradable ? "可观察" : "样本不足"} />
          </div>
          <Card className="border-warn/40">
            <p className="text-sm leading-relaxed text-fg">{report.reason}</p>
            <p className="mt-2 text-xs text-subtle">
              RMSE 缺样本用 {report.protocol.defaultRmseF}°F · 08:00 开 · 3¢ · 扫过 {report.protocol.swept}
            </p>
          </Card>
          {monthRows.length ? (
            <Card>
              <h3 className="text-sm font-medium">按月 · 同分钟 vs 60 秒</h3>
              <div className="mt-3 h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthRows} barGap={2} barSize={12}>
                    <CartesianGrid stroke="#243040" vertical={false} />
                    <XAxis dataKey="月" tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} unit="¢" />
                    <Tooltip contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }} />
                    <Bar dataKey="同分钟" fill="#5eead4" radius={3} />
                    <Bar dataKey="延迟" fill="#fbbf24" radius={3} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          ) : null}
          {cityRows.length ? (
            <Card>
              <h3 className="text-sm font-medium">按城市 RMSE</h3>
              <div className="mt-3 h-40">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={cityRows} barGap={2} barSize={14}>
                    <CartesianGrid stroke="#243040" vertical={false} />
                    <XAxis dataKey="城" tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }} />
                    <Bar dataKey="RMSE" fill="#5eead4" radius={3} />
                    <Bar dataKey="延迟" fill="#fbbf24" radius={3} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          ) : null}
          <Card>
            <h3 className="text-sm font-medium">跳过</h3>
            <p className="mt-2 text-sm text-muted">
              {Object.entries(report.skipped)
                .map(([k, n]) => `${k} ${n}`)
                .join(" · ") || "无"}
            </p>
          </Card>
        </div>
      )}
    </section>
  );
}

function NegRiskPanel({
  initial,
}: {
  initial: {
    negrisk?: NegRiskReport | null;
    error?: string;
  };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const report = initial.negrisk ?? null;

  async function run() {
    setBusy(true);
    setErr("");
    try {
      const board = await runNegRiskBt();
      if (board?.error) setErr(board.error);
      await router.invalidate();
    } catch {
      setErr("完整集合回测失败，请再试一次。");
    } finally {
      setBusy(false);
    }
  }

  const monthChart = (report?.months ?? []).map((m) => ({
    month: m.month.slice(2),
    同分钟: Number((m.sameMean * 100).toFixed(2)),
    "60秒": Number((m.delayMean * 100).toFixed(2)),
  }));

  return (
    <section id="negrisk" className="min-w-0 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">NegRisk · 完整温度档</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            同一天、同一座城市的最高温档互斥。所有 YES 中间价加费后仍小于 $1，就买齐一套。
            缺一档就不做——缺的可能是赢家。0.2¢ 不扫。
          </p>
        </div>
        <Button onClick={() => void run()} disabled={busy}>
          {busy ? "采集并回测中…" : "补齐档位并回测集合"}
        </Button>
      </div>
      {err ? <p className="text-sm text-danger">{err}</p> : null}

      {!report || report.eventN === 0 ? (
        <Card>
          <p className="text-sm leading-relaxed text-muted">
            {report?.reason || "还没有按日成组的天气档。点按钮把同一天缺的温度档补齐。"}
          </p>
        </Card>
      ) : (
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="完整集合" value={`${report.completeN}/${report.eventN}`} hint={`${report.seriesN} 条天气`} />
            <Kpi label="同分钟等权" value={cents(report.sameMean)} hint={`${report.tradeN} 笔缺口`} />
            <Kpi
              label="60 秒后"
              value={cents(report.delayMean)}
              hint={`存活 ${(report.surviveRate * 100).toFixed(0)}%`}
            />
            <Kpi
              label="可下单"
              value={report.tradable ? "观察" : "否"}
              hint={report.tradable ? "规模 1 套，不是 Kelly" : "延迟后不存活或集合不齐"}
            />
          </div>
          <Card className={report.tradable ? "border-accent/40" : "border-warn/40"}>
            <p className="text-sm leading-relaxed text-fg">{report.reason}</p>
            <p className="mt-2 text-xs text-subtle">
              最小边 {(report.protocol.minNet * 100).toFixed(1)}¢ · 延迟 {report.protocol.delaySec}s · 扫过{" "}
              {report.protocol.swept}
              {report.worstMonthKey ? ` · 最差月 ${report.worstMonthKey} ${cents(report.worstMonth ?? 0)}` : ""}
            </p>
            {report.skipped && Object.keys(report.skipped).length ? (
              <p className="mt-1 text-xs text-subtle">
                跳过 {Object.entries(report.skipped).map(([k, n]) => `${k} ${n}`).join(" · ")}
              </p>
            ) : null}
          </Card>
          <Card>
            <h3 className="text-sm font-medium">按月 · 同分钟 vs 60 秒</h3>
            <div className="mt-3 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthChart} barSize={10}>
                  <CartesianGrid stroke="#243040" vertical={false} />
                  <XAxis dataKey="month" tick={{ fill: "#8b97a6", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} unit="¢" />
                  <Tooltip contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }} />
                  <Bar dataKey="同分钟" fill="#5d6a78" radius={4} />
                  <Bar dataKey="60秒" fill="#5eead4" radius={4} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card>
            <h3 className="text-sm font-medium">协议锁死，没有扫这些</h3>
            <ul className="mt-3 list-disc space-y-1 pl-4 text-sm text-muted">
              {report.protocol.locked.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </section>
  );
}

function PmxtPanel({
  initial,
}: {
  initial: {
    pmxt?: PmxtReport | null;
    error?: string;
  };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const report = initial.pmxt ?? null;

  async function run() {
    setBusy(true);
    setErr("");
    try {
      const board = await runPmxtBt();
      if (board?.error) setErr(board.error);
      await router.invalidate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "PMXT 接入失败，请再试一次。");
    } finally {
      setBusy(false);
    }
  }

  const cover = (report?.probed ?? []).map((p) => ({
    小时: p.hour.slice(5),
    MB: p.bytes != null ? Number((p.bytes / 1_048_576).toFixed(0)) : 0,
    通: p.ok ? 1 : 0,
  }));

  return (
    <section id="pmxt" className="min-w-0 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">旧月历抽样 · 每月 1 日一小时</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            下面是早期「每月抽 1 号」那套。整月进度在本页上方，新月份会自己多一块。这两种日历不要混着看。
          </p>
        </div>
        <Button onClick={() => void run()} disabled={busy}>
          {busy ? "按月下载 L2…" : "按月历跑 L2"}
        </Button>
      </div>
      {err ? <p className="text-sm text-danger">{err}</p> : null}

      <Card>
        <h3 className="text-sm font-medium">L2 回测计划（锁死）</h3>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          {PMXT_PLAN.window}。{PMXT_PLAN.calendar}。单小时上限 {PMXT_PLAN.capMb}MB。有多少测多少。
        </p>
        <ol className="mt-3 list-decimal space-y-1 pl-4 text-sm text-muted">
          {PMXT_LOCKED_HOURS.map((h) => (
            <li key={h.hour} className="font-mono text-xs">
              {h.hour} · {h.host}
            </li>
          ))}
        </ol>
        <ul className="mt-3 list-disc space-y-1 pl-4 text-sm text-muted">
          {PMXT_PLAN.families.map((x) => (
            <li key={x}>{x}</li>
          ))}
          {PMXT_PLAN.rules.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </Card>
      {!report ? (
        <Card>
          <p className="text-sm leading-relaxed text-muted">
            还没有跑过月历。点按钮按 2–8 月每月 1 日整点下载 L2，按 1 毫秒 tick 对齐。
          </p>
        </Card>
      ) : (
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="配对" value={String(report.pairN ?? 0)} hint={`${report.sampleHour ?? ""}`} />
            <Kpi label="Maker 1ms" value={cents(report.makerSameMean ?? 0)} hint="齐边 ≤1ms 买一+买一" />
            <Kpi label="Maker 60s" value={cents(report.makerDelayMean ?? 0)} hint={`存活 ${((report.makerSurvive ?? 0) * 100).toFixed(0)}%`} />
            <Kpi label="Taker 60s" value={cents(report.takerDelayMean ?? 0)} hint={`1ms ${cents(report.takerSameMean ?? 0)}`} />
          </div>
          <Card className="border-warn/40">
            <p className="text-sm leading-relaxed text-fg">{report.reason}</p>
            <p className="mt-2 text-xs text-subtle">延迟 {report.protocol.latencyMs}ms · 扫过 {report.protocol.swept}</p>
          </Card>
          <Card>
            <h3 className="text-sm font-medium">按月 L2</h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-subtle">
                  <tr>
                    <th className="px-2 py-2">月</th>
                    <th className="px-2 py-2">小时</th>
                    <th className="px-2 py-2">对</th>
                    <th className="px-2 py-2">Maker 60s</th>
                    <th className="px-2 py-2">Taker 60s</th>
                    <th className="px-2 py-2">说明</th>
                  </tr>
                </thead>
                <tbody>
                  {(report.months ?? []).map((m) => (
                    <tr key={m.hour} className="border-t border-border">
                      <td className="px-2 py-2 font-mono">{m.month.slice(2)}</td>
                      <td className="px-2 py-2 font-mono">{m.hour.slice(8)}</td>
                      <td className="px-2 py-2 font-mono">{m.pairN}</td>
                      <td className={`px-2 py-2 font-mono ${m.skipped ? "text-subtle" : m.makerDelay > 0 ? "text-ok" : "text-danger"}`}>
                        {m.skipped ? "—" : cents(m.makerDelay)}
                      </td>
                      <td className={`px-2 py-2 font-mono ${m.skipped ? "text-subtle" : m.takerDelay > 0 ? "text-ok" : "text-danger"}`}>
                        {m.skipped ? "—" : cents(m.takerDelay)}
                      </td>
                      <td className="px-2 py-2 text-subtle">
                        {m.skipped ?? `${(m.bytes / 1_048_576).toFixed(0)}MB`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card>
            <h3 className="text-sm font-medium">小时覆盖（HEAD）</h3>
            <div className="mt-3 h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={cover} barSize={16}>
                  <CartesianGrid stroke="#243040" vertical={false} />
                  <XAxis dataKey="小时" tick={{ fill: "#8b97a6", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} unit="MB" />
                  <Tooltip contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }} />
                  <Bar dataKey="MB" fill="#5eead4" radius={4} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card>
            <h3 className="text-sm font-medium">协议锁死，没有扫这些</h3>
            <ul className="mt-3 list-disc space-y-1 pl-4 text-sm text-muted">
              {report.protocol.locked.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </section>
  );
}

function ReportView({ report, notes }: { report: BacktestReport; notes: string }) {
  const walk = report.walk;
  const monthChart = (walk?.months ?? []).map((m) => ({
    month: m.month.slice(2),
    等权: Number((m.unitMean * 100).toFixed(2)),
    笔数: m.n,
  }));
  const walkEquity = (walk?.equity ?? []).map((p) => ({
    month: p.month.slice(2),
    bankroll: Number(p.bankroll.toFixed(2)),
  }));
  const splitChart = report.rows.map((r) => ({
    k: r.label,
    样本内: Number((r.isReturn * 100).toFixed(2)),
    样本外: Number((r.oosReturn * 100).toFixed(2)),
  }));
  const robustLabel = report.robustK == null ? "—" : report.robustK === 0 ? "0 空仓" : kLabel(report.robustK);
  const pathBest = walk?.pathBestK == null ? "—" : walk.pathBestK === 0 ? "0" : kLabel(walk.pathBestK);
  const isBestLabel = report.isBestK == null ? "—" : kLabel(report.isBestK);
  const oosOfIsBest = report.rows.find((r) => r.k === report.isBestK)?.oosReturn;
  const lsIs = report.bins.is.find((b) => b.bin === "longshot");
  const fvIs = report.bins.is.find((b) => b.bin === "favorite");
  const kLabels = report.rows.map((r) => r.label);
  const cats = report.categories ?? [];
  const catChart = cats.map((c) => ({
    板块: CATEGORY_LABEL[c.category] ?? c.category,
    等权: Number((c.walk.unitAfterFirst * 100).toFixed(2)),
  }));
  const printTape = report.printTape;
  const printK =
    printTape?.walk.robustK == null
      ? "—"
      : printTape.walk.robustK === 0
        ? "0 空仓"
        : kLabel(printTape.walk.robustK);
  const liveCats = cats.filter((c) => c.walk.usable && (c.walk.robustK ?? 0) > 0);
  const liveCatN = liveCats.length;
  const finance = cats.find((c) => c.category === "finance") ?? null;
  const financeK =
    finance == null || finance.walk.robustK == null
      ? "—"
      : finance.walk.robustK === 0
        ? "0 空仓"
        : kLabel(finance.walk.robustK);
  const financeChart = (finance?.walk.months ?? []).map((m) => ({
    month: m.month.slice(2),
    等权: Number((m.unitMean * 100).toFixed(2)),
    笔数: m.n,
  }));
  const financeEquity = (finance?.walk.equity ?? []).map((p) => ({
    month: p.month.slice(2),
    bankroll: Number(p.bankroll.toFixed(2)),
  }));

  return (
    <div className="min-w-0 space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi
          label="滚动稳健 k"
          value={robustLabel}
          hint="混合样本，不作板块结论"
        />
        <Kpi
          label="路径最优 k"
          value={pathBest}
          hint="整段收益最高，勿用"
        />
        <Kpi
          label="日历月"
          value={`${walk?.months.length ?? 0}`}
          hint={`有成交 ${walk?.tradedMonths ?? 0} · 空月 ${(walk?.months ?? []).filter((m) => m.n === 0).length}`}
        />
        <Kpi
          label="滚动等权"
          value={cents(walk?.unitAfterFirst ?? 0)}
          hint="去掉无先验的首月"
        />
      </div>

      {liveCats.length ? (
        <Card className="border-accent/40">
          <h3 className="text-sm font-medium">候选账本（未改 20¢/80¢）</h3>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            混盘 k 仍是 0。下面这些板块自己的稳健 k 为正，只当观察：
            {liveCats
              .map((c) => `${CATEGORY_LABEL[c.category] ?? c.category} k=${kLabel(c.walk.robustK as number)} · ${c.n} 笔 · ${c.walk.tradedMonths} 个月`)
              .join("；")}
            。加金融样本是为了看 k 会不会在更大 n 上塌掉，不是把混盘改成它的 k。
          </p>
        </Card>
      ) : null}

      {finance ? (
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="金融稳健 k" value={financeK} hint="只在金融账本上估" />
            <Kpi
              label="金融滚动等权"
              value={cents(finance.walk.unitAfterFirst)}
              hint="去掉该板块无先验的首月"
            />
            <Kpi
              label="金融笔数"
              value={`${finance.n}`}
              hint={`${finance.longshotN} 尾 / ${finance.favoriteN} 热`}
            />
            <Kpi
              label="金融成交月"
              value={`${finance.walk.tradedMonths}`}
              hint={`日历月 ${finance.walk.months.length}`}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <h3 className="text-sm font-medium">候选账本 · 金融每月等权</h3>
              <p className="mt-1 text-xs text-subtle">空月仍留在轴上。这不是混盘。</p>
              <div className="mt-3 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={financeChart} barSize={10}>
                    <CartesianGrid stroke="#243040" vertical={false} />
                    <XAxis dataKey="month" tick={{ fill: "#8b97a6", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} unit="¢" />
                    <Tooltip contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }} />
                    <Bar dataKey="等权" fill="#5eead4" radius={4} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card>
              <h3 className="text-sm font-medium">金融滚动权益 · 稳健 k</h3>
              <p className="mt-1 text-xs text-subtle">{finance.walk.reason}</p>
              <div className="mt-3 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={financeEquity}>
                    <CartesianGrid stroke="#243040" vertical={false} />
                    <XAxis dataKey="month" tick={{ fill: "#8b97a6", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }} />
                    <Line type="monotone" dataKey="bankroll" stroke="#5eead4" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-elevated text-subtle">
                <tr>
                  <th className="px-3 py-3 font-medium">金融月份</th>
                  <th className="px-3 py-3 font-medium">笔数</th>
                  <th className="px-3 py-3 font-medium">命中</th>
                  <th className="px-3 py-3 font-medium">等权</th>
                  <th className="px-3 py-3 font-medium">先验</th>
                  {kLabels.map((lab) => (
                    <th key={`f-${lab}`} className="px-3 py-3 font-medium">
                      k={lab}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {finance.walk.months.map((m) => (
                  <tr key={`fin-${m.month}`} className="border-t border-border">
                    <td className="px-3 py-2 font-mono tabular-nums">{m.month}</td>
                    <td className="px-3 py-2 font-mono tabular-nums">{m.n}</td>
                    <td className="px-3 py-2 font-mono tabular-nums">
                      {m.n === 0 ? "—" : `${((m.hitRate ?? 0) * 100).toFixed(0)}%`}
                    </td>
                    <td
                      className={`px-3 py-2 font-mono tabular-nums ${m.n === 0 ? "text-subtle" : m.unitMean < 0 ? "text-danger" : "text-ok"}`}
                    >
                      {m.n === 0 ? "—" : cents(m.unitMean)}
                    </td>
                    <td className="px-3 py-2 text-subtle">
                      {m.n === 0 ? "无成交" : m.traded ? `前 ${m.priorN} 笔` : "先验不足"}
                    </td>
                    {m.kRet.map((v, i) => (
                      <td
                        key={`fin-${m.month}-${kLabels[i]}`}
                        className={`px-3 py-2 font-mono tabular-nums ${!m.traded ? "text-subtle" : v < 0 ? "text-danger" : ""}`}
                      >
                        {m.n === 0 ? "0" : m.traded ? pct(v) : "—"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <Card className={report.usable && (report.robustK ?? 0) > 0 ? "border-accent/40" : "border-warn/40"}>
        <p className="text-sm leading-relaxed text-fg">{report.reason}</p>
        {walk?.pathBestK != null && report.robustK != null && walk.pathBestK !== report.robustK ? (
          <p className="mt-2 text-sm leading-relaxed text-muted">
            过拟合对照：路径最优 k={pathBest} 把整段收益抬高，稳健规则看最差月份，选 k={robustLabel}。
          </p>
        ) : null}
        <p className="mt-2 text-xs text-subtle">{notes}</p>
      </Card>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi
          label="行情级别"
          value={report.protocol.tapeLevel === "1m" ? "1 分钟中间价" : "12h 中间价"}
          hint={`${report.minuteN ?? 0}/${report.seriesN} 已升到 1m`}
        />
        <Kpi
          label="成交打印"
          value={printTape ? `${printTape.tradeN} 笔` : "未采"}
          hint={printTape ? `稳健 k ${printK}` : "Data API taker，点按钮补"}
        />
        <Kpi label="板块" value={`${cats.length}`} hint="q 与 k 分开估" />
        <Kpi label="可下单板块" value={`${liveCatN}`} hint="稳健 k 为正" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="text-sm font-medium">按板块等权</h3>
          <p className="mt-1 text-xs text-subtle">去掉该板块无先验的首月。正负不能混成一个 k。</p>
          <div className="mt-3 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={catChart} barSize={18}>
                <CartesianGrid stroke="#243040" vertical={false} />
                <XAxis dataKey="板块" tick={{ fill: "#8b97a6", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fill: "#8b97a6", fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  unit="¢"
                  domain={[
                    (min: number) => Math.min(0, Math.floor(min - 5)),
                    (max: number) => Math.max(0, Math.ceil(max + 5)),
                  ]}
                />
                <Tooltip
                  contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }}
                />
                <Bar dataKey="等权" fill="#5eead4" radius={4} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card>
          <h3 className="text-sm font-medium">板块滚动</h3>
          <p className="mt-1 text-xs text-subtle">每个板块自己的先验。k 为正仍只是该板块观察，不是混盘通行证。</p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[420px] text-left text-xs">
              <thead className="text-subtle">
                <tr>
                  <th className="pb-2 font-medium">板块</th>
                  <th className="pb-2 font-medium">笔数</th>
                  <th className="pb-2 font-medium">滚动等权</th>
                  <th className="pb-2 font-medium">稳健 k</th>
                  <th className="pb-2 font-medium">有成交月</th>
                </tr>
              </thead>
              <tbody>
                {cats.map((c) => {
                  const k =
                    c.walk.robustK == null ? "—" : c.walk.robustK === 0 ? "0" : kLabel(c.walk.robustK);
                  const unit = c.walk.tradedMonths ? c.walk.unitAfterFirst : c.unitMean;
                  return (
                    <tr key={c.category} className="border-t border-border">
                      <td className="py-2">{CATEGORY_LABEL[c.category] ?? c.category}</td>
                      <td className="py-2 font-mono tabular-nums">
                        {c.n}
                        <span className="ml-1 text-subtle">
                          {c.longshotN}尾/{c.favoriteN}热
                        </span>
                      </td>
                      <td className={`py-2 font-mono tabular-nums ${unit < 0 ? "text-danger" : "text-ok"}`}>
                        {cents(unit)}
                      </td>
                      <td className="py-2 font-mono tabular-nums">{k}</td>
                      <td className="py-2 font-mono tabular-nums text-subtle">{c.walk.tradedMonths}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {printTape ? (
        <Card>
          <h3 className="text-sm font-medium">1 分钟中间价 vs 成交打印</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            同一协议、同一 20¢/80¢。1 分钟是 CLOB mid，成交级是 taker 成交价，都不是盘口。
            主带等权 {cents(walk?.unitAfterFirst ?? 0)}，成交级等权 {cents(printTape.walk.unitAfterFirst)}，
            成交级稳健 k={printK}。
          </p>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="text-sm font-medium">每月等权盈亏</h3>
          <p className="mt-1 text-xs text-subtle">首月到末月连续。空月先补采集，补不上才是 0。</p>
          <div className="mt-3 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthChart} barSize={8}>
                <CartesianGrid stroke="#243040" vertical={false} />
                <XAxis dataKey="month" tick={{ fill: "#8b97a6", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fill: "#8b97a6", fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  unit="¢"
                  domain={[
                    (min: number) => Math.min(0, Math.floor(min - 5)),
                    (max: number) => Math.max(0, Math.ceil(max + 5)),
                  ]}
                />
                <Tooltip
                  contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }}
                />
                <Bar dataKey="等权" fill="#5eead4" radius={4} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card>
          <h3 className="text-sm font-medium">滚动权益 · 稳健 k</h3>
          <p className="mt-1 text-xs text-subtle">k=0 时本金不动。横轴是入场月份。</p>
          <div className="mt-3 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={walkEquity}>
                <CartesianGrid stroke="#243040" vertical={false} />
                <XAxis dataKey="month" tick={{ fill: "#8b97a6", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }}
                />
                <Line type="monotone" dataKey="bankroll" stroke="#5eead4" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[860px] text-left text-xs">
          <thead className="bg-elevated text-subtle">
            <tr>
              <th className="px-3 py-3 font-medium">月份</th>
              <th className="px-3 py-3 font-medium">笔数</th>
              <th className="px-3 py-3 font-medium">命中</th>
              <th className="px-3 py-3 font-medium">等权</th>
              <th className="px-3 py-3 font-medium">先验</th>
              {kLabels.map((lab) => (
                <th key={lab} className="px-3 py-3 font-medium">
                  k={lab}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(walk?.months ?? []).map((m) => (
              <tr key={m.month} className="border-t border-border">
                <td className="px-3 py-2 font-mono tabular-nums">{m.month}</td>
                <td className="px-3 py-2 font-mono tabular-nums">{m.n}</td>
                <td className="px-3 py-2 font-mono tabular-nums">
                  {m.n === 0 ? "—" : `${((m.hitRate ?? 0) * 100).toFixed(0)}%`}
                </td>
                <td className={`px-3 py-2 font-mono tabular-nums ${m.n === 0 ? "text-subtle" : m.unitMean < 0 ? "text-danger" : "text-ok"}`}>
                  {m.n === 0 ? "—" : cents(m.unitMean)}
                </td>
                <td className="px-3 py-2 text-subtle">
                  {m.n === 0 ? "无成交" : m.traded ? `前 ${m.priorN} 笔` : "先验不足"}
                </td>
                {m.kRet.map((v, i) => (
                  <td
                    key={kLabels[i]}
                    className={`px-3 py-2 font-mono tabular-nums ${!m.traded ? "text-subtle" : v < 0 ? "text-danger" : ""}`}
                  >
                    {m.n === 0 ? "0" : m.traded ? pct(v) : "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="bg-elevated text-subtle">
            <tr>
              <th className="px-3 py-3 font-medium">k</th>
              <th className="px-3 py-3 font-medium">滚动收益</th>
              <th className="px-3 py-3 font-medium">最差月</th>
              <th className="px-3 py-3 font-medium">哪个月</th>
              <th className="px-3 py-3 font-medium">回撤</th>
              <th className="px-3 py-3 font-medium">标记</th>
            </tr>
          </thead>
          <tbody>
            {(walk?.kRows ?? []).map((r) => {
              const robust = r.k === report.robustK;
              const pathBestRow = r.k === walk?.pathBestK;
              return (
                <tr key={r.k} className="border-t border-border">
                  <td className="px-3 py-2 font-mono tabular-nums">{r.label}</td>
                  <td className="px-3 py-2 font-mono tabular-nums">{pct(r.totalReturn)}</td>
                  <td className="px-3 py-2 font-mono tabular-nums">{pct(r.worstMonth)}</td>
                  <td className="px-3 py-2 font-mono tabular-nums">{r.worstMonthKey || "—"}</td>
                  <td className="px-3 py-2 font-mono tabular-nums">{(r.dd * 100).toFixed(1)}%</td>
                  <td className="px-3 py-2">
                    {robust ? <Badge>稳健</Badge> : null}
                    {pathBestRow && !robust ? <span className="text-warn">路径最优</span> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <h3 className="text-sm font-medium">协议锁死，没有扫这些</h3>
          <ul className="mt-3 list-disc space-y-1 pl-4 text-sm text-muted">
            {report.protocol.locked.map((x) => (
              <li key={x}>{x}</li>
            ))}
            <li>跳过 5m/15m 加密短周期</li>
            <li>主带 1 分钟中间价；未升级的库存暂用 12h</li>
          </ul>
        </Card>
        <Card>
          <h3 className="text-sm font-medium">单次 70/30 对照</h3>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            样本内最优 k={isBestLabel}
            {oosOfIsBest == null ? "" : `，它的样本外 ${pct(oosOfIsBest)}`}
            。长尾 {lsIs?.n ?? 0} 笔等权 {cents(lsIs?.meanUnit ?? 0)}；热门 {fvIs?.n ?? 0} 笔等权{" "}
            {cents(fvIs?.meanUnit ?? 0)}。这一刀不作结论。
          </p>
          <div className="mt-3 h-40">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={splitChart} barSize={12}>
                <CartesianGrid stroke="#243040" vertical={false} />
                <XAxis dataKey="k" tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} unit="%" />
                <Bar dataKey="样本内" fill="#5d6a78" radius={4} />
                <Bar dataKey="样本外" fill="#5eead4" radius={4} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>
    </div>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <div className="text-xs text-subtle">{label}</div>
      <div className="mt-1 font-mono text-xl tabular-nums tracking-tight">{value}</div>
      {hint ? <div className="mt-1 text-xs text-subtle">{hint}</div> : null}
    </div>
  );
}

function Heat({ v }: { v: number }) {
  const op = Math.max(0.12, v / 100);
  return (
    <span
      className="inline-flex h-8 min-w-10 items-center justify-center rounded-sm font-mono tabular-nums"
      style={{
        background: `rgb(94 234 212 / ${op})`,
        color: v > 55 ? "var(--color-accent-fg)" : "var(--color-fg)",
      }}
    >
      {v}
    </span>
  );
}

function Calculator() {
  const [category, setCategory] = useState("weather");
  const [p, setP] = useState(0.42);
  const [q, setQ] = useState(0.55);
  const [shares, setShares] = useState(100);
  const out = useMemo(
    () => evaluateQuote({ category, p, q, shares }),
    [category, p, q, shares],
  );

  return (
    <Card>
      <h2 className="text-sm font-medium">报价实验室</h2>
      <p className="mt-1 text-xs text-subtle">
        fee = C × feeRate × p × (1 − p)。Crypto 0.07，体育/天气 0.05，政治/金融 0.04。峰值在 50¢。
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs text-subtle">
          板块
          <select
            className="mt-1 h-11 w-full rounded-sm border border-border bg-elevated px-3 text-sm text-fg"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            {Object.keys(FEE_RATE).map((k) => (
              <option key={k} value={k}>
                {CATEGORY_LABEL[k] ?? k} · {FEE_RATE[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-subtle">
          市场价 p
          <Input
            type="number"
            step="0.01"
            min={0.01}
            max={0.99}
            value={p}
            onChange={(e) => setP(Number(e.target.value))}
            className="mt-1"
          />
        </label>
        <label className="text-xs text-subtle">
          模型概率 q
          <Input
            type="number"
            step="0.01"
            min={0.01}
            max={0.99}
            value={q}
            onChange={(e) => setQ(Number(e.target.value))}
            className="mt-1"
          />
        </label>
        <label className="text-xs text-subtle">
          份数 C
          <Input
            type="number"
            min={1}
            value={shares}
            onChange={(e) => setShares(Number(e.target.value) || 1)}
            className="mt-1"
          />
        </label>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat k="taker 费" v={`$${out.fee.toFixed(4)}`} />
        <Stat k="费后净边" v={`${(out.net * 100).toFixed(2)}¢`} />
        <Stat k="半 Kelly" v={`${(out.halfKelly * 100).toFixed(1)}%`} />
        <Stat k="锋利度" v={out.sharpness.toFixed(3)} />
        <Stat k="盈亏平衡 q" v={out.breakeven.toFixed(3)} />
        <Stat k="Brier|发生" v={out.brierIfYes.toFixed(3)} />
        <Stat k="信息比" v={out.infoRatio.toFixed(2)} />
        <Stat
          k="50¢ 峰值/份"
          v={`$${peakFeePerShare(out.feeRate).toFixed(4)}`}
        />
      </div>
    </Card>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-lg border border-border bg-elevated px-3 py-2">
      <div className="text-xs text-subtle">{k}</div>
      <div className="mt-1 font-mono text-sm tabular-nums">{v}</div>
    </div>
  );
}
