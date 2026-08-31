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
import { getBacktestBoard, runFavoriteLongshotBt } from "@/lib/server/backtest";
import { listQuantBoard } from "@/lib/server/quant";

export const Route = createFileRoute("/quant")({
  loader: async () => {
    const [rows, bt] = await Promise.all([listQuantBoard(), getBacktestBoard()]);
    return { rows, bt };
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
  const { rows, bt } = Route.useLoaderData();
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
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">量化评测</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
          十维记分卡、官方费用曲线、Kelly / Brier / 锋利度。回测只扫一个仓位比重，样本内最优不当结论。
        </p>
      </header>

      <BacktestPanel initial={bt} />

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
  initial: { run: { series_n: number; trade_n: number; notes: string } | null; report: BacktestReport | null; error?: string };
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

  return (
    <section id="backtest" className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">热门长尾反转 · 仓位比重</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            先验锁死：低价 YES（≤20¢）买 NO，高价 YES（≥80¢）买 YES。只扫 Kelly 乘数 k。
            按入场时间切 70/30，q 只用样本内。取两侧较差的收益最大的 k，不是样本内最高的那个。
          </p>
        </div>
        <Button onClick={() => void run()} disabled={busy}>
          {busy ? "采集并回测中…" : report ? "重新采集并回测" : "采集已结算盘并回测"}
        </Button>
      </div>
      {err ? <p className="text-sm text-danger">{err}</p> : null}

      {!report ? (
        <Card>
          <p className="text-sm leading-relaxed text-muted">
            还没有跑过。会去拉已结算市场的前 14 天 12 小时 K 线（已关闭盘口不提供更细的历史），
            每市场只记一笔，再扫五个 k。
          </p>
        </Card>
      ) : (
        <ReportView report={report} notes={initial.run?.notes ?? ""} />
      )}
    </section>
  );
}

function ReportView({ report, notes }: { report: BacktestReport; notes: string }) {
  const chart = report.rows.map((r) => ({
    k: r.label,
    样本内: Number((r.isReturn * 100).toFixed(2)),
    样本外: Number((r.oosReturn * 100).toFixed(2)),
    较差侧: Number((r.minReturn * 100).toFixed(2)),
  }));
  const equity = report.equity.map((p, i) => ({
    i,
    bankroll: Number(p.bankroll.toFixed(2)),
    split: p.split,
  }));
  const robustLabel = report.robustK == null ? "—" : report.robustK === 0 ? "0 空仓" : kLabel(report.robustK);
  const isBestLabel = report.isBestK == null ? "—" : kLabel(report.isBestK);
  const oosOfIsBest = report.rows.find((r) => r.k === report.isBestK)?.oosReturn;
  const lsIs = report.bins.is.find((b) => b.bin === "longshot");
  const fvIs = report.bins.is.find((b) => b.bin === "favorite");

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="稳健 k" value={robustLabel} hint={report.usable ? "两侧较差取最大" : "样本不足"} />
        <Kpi
          label="样本内最优 k"
          value={isBestLabel}
          hint={oosOfIsBest == null ? "勿使用" : `它的样本外 ${pct(oosOfIsBest)}`}
        />
        <Kpi label="成交" value={`${report.tradeN}`} hint={`内 ${report.isN} · 外 ${report.oosN}`} />
        <Kpi label="等权样本外" value={cents(report.unit.oosMean)} hint={`全样本 ${cents(report.unit.allMean)}`} />
      </div>

      <Card className={report.usable && (report.robustK ?? 0) > 0 ? "border-accent/40" : "border-warn/40"}>
        <p className="text-sm leading-relaxed text-fg">{report.reason}</p>
        {report.isBestK != null && report.robustK != null && report.isBestK !== report.robustK ? (
          <p className="mt-2 text-sm leading-relaxed text-muted">
            过拟合对照：若把样本内最优 k={kLabel(report.isBestK)} 当答案，样本外是{" "}
            {oosOfIsBest == null ? "—" : pct(oosOfIsBest)}；稳健规则选 k={robustLabel}。
          </p>
        ) : null}
        <p className="mt-2 text-xs text-subtle">{notes}</p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="text-sm font-medium">五个 k 的收益</h3>
          <p className="mt-1 text-xs text-subtle">纵轴是相对 1000 本金的收益率。较差侧才是稳健目标。</p>
          <div className="mt-3 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} barSize={14}>
                <CartesianGrid stroke="#243040" vertical={false} />
                <XAxis dataKey="k" tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} unit="%" />
                <Tooltip
                  contentStyle={{ background: "#171d27", border: "1px solid #243040", fontSize: 12 }}
                />
                <Bar dataKey="样本内" fill="#5d6a78" radius={4} />
                <Bar dataKey="样本外" fill="#5eead4" radius={4} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card>
          <h3 className="text-sm font-medium">权益曲线 · 稳健 k</h3>
          <p className="mt-1 text-xs text-subtle">样本内走完后接到样本外。中间价，没有排队，没有滑点外的费用。</p>
          <div className="mt-3 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={equity}>
                <CartesianGrid stroke="#243040" vertical={false} />
                <XAxis dataKey="i" tick={{ fill: "#8b97a6", fontSize: 12 }} axisLine={false} tickLine={false} />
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
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="bg-elevated text-subtle">
            <tr>
              <th className="px-3 py-3 font-medium">k</th>
              <th className="px-3 py-3 font-medium">样本内</th>
              <th className="px-3 py-3 font-medium">样本外</th>
              <th className="px-3 py-3 font-medium">较差侧</th>
              <th className="px-3 py-3 font-medium">样本外回撤</th>
              <th className="px-3 py-3 font-medium">标记</th>
            </tr>
          </thead>
          <tbody>
            {report.rows.map((r) => {
              const robust = r.k === report.robustK;
              const isBest = r.k === report.isBestK;
              return (
                <tr key={r.k} className="border-t border-border">
                  <td className="px-3 py-2 font-mono tabular-nums">{r.label}</td>
                  <td className="px-3 py-2 font-mono tabular-nums">{pct(r.isReturn)}</td>
                  <td className="px-3 py-2 font-mono tabular-nums">{pct(r.oosReturn)}</td>
                  <td className="px-3 py-2 font-mono tabular-nums">{pct(r.minReturn)}</td>
                  <td className="px-3 py-2 font-mono tabular-nums">{(r.oosDd * 100).toFixed(1)}%</td>
                  <td className="px-3 py-2">
                    {robust ? <Badge>稳健</Badge> : null}
                    {isBest && !robust ? (
                      <span className="text-warn">样本内最优</span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <h3 className="text-sm font-medium">样本内分箱</h3>
          <ul className="mt-3 space-y-2 text-sm text-muted">
            <li>
              长尾（买 NO）{lsIs?.n ?? 0} 笔，命中率 {((lsIs?.hitRate ?? 0) * 100).toFixed(0)}%，均价{" "}
              {((lsIs?.meanP ?? 0) * 100).toFixed(0)}¢，等权 {cents(lsIs?.meanUnit ?? 0)}
            </li>
            <li>
              热门（买 YES）{fvIs?.n ?? 0} 笔，命中率 {((fvIs?.hitRate ?? 0) * 100).toFixed(0)}%，均价{" "}
              {((fvIs?.meanP ?? 0) * 100).toFixed(0)}¢，等权 {cents(fvIs?.meanUnit ?? 0)}
            </li>
            <li>
              样本内 q_NO={report.qIs.longshot == null ? "不足" : report.qIs.longshot.toFixed(2)}，q_YES=
              {report.qIs.favorite == null ? "不足" : report.qIs.favorite.toFixed(2)}
            </li>
          </ul>
        </Card>
        <Card>
          <h3 className="text-sm font-medium">协议锁死，没有扫这些</h3>
          <ul className="mt-3 list-disc space-y-1 pl-4 text-sm text-muted">
            {report.protocol.locked.map((x) => (
              <li key={x}>{x}</li>
            ))}
            <li>跳过 5m/15m 加密短周期</li>
            <li>已结算盘口历史只有 ≥12 小时一根</li>
          </ul>
        </Card>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[720px] text-left text-xs">
          <thead className="bg-elevated text-subtle">
            <tr>
              <th className="px-3 py-3 font-medium">切分</th>
              <th className="px-3 py-3 font-medium">箱</th>
              <th className="px-3 py-3 font-medium">市场</th>
              <th className="px-3 py-3 font-medium">中间价</th>
              <th className="px-3 py-3 font-medium">结算</th>
              <th className="px-3 py-3 font-medium">等权盈亏</th>
            </tr>
          </thead>
          <tbody>
            {report.trades.slice(0, 14).map((t) => (
              <tr key={`${t.tokenId}-${t.t}`} className="border-t border-border">
                <td className="px-3 py-2">{t.split === "IS" ? "内" : "外"}</td>
                <td className="px-3 py-2">{t.bin === "longshot" ? "长尾" : "热门"}</td>
                <td className="max-w-[280px] truncate px-3 py-2">{t.question}</td>
                <td className="px-3 py-2 font-mono tabular-nums">{(t.yesMid * 100).toFixed(1)}¢</td>
                <td className="px-3 py-2">{t.y === 1 ? "YES" : "NO"}</td>
                <td className="px-3 py-2 font-mono tabular-nums">{cents(t.unitPnl)}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
