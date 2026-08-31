import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DIMS, QUANT_WEIGHTS } from "@/lib/quant/dims";
import { evaluateQuote, FEE_RATE, peakFeePerShare } from "@/lib/quant/engine";
import { KERNEL_CODE } from "@/lib/quant/kernels";
import { CATEGORY_LABEL, FAMILY_LABEL } from "@/lib/labels";
import { listQuantBoard } from "@/lib/server/quant";

export const Route = createFileRoute("/quant")({
  loader: () => listQuantBoard(),
  component: QuantPage,
});

function QuantPage() {
  const rows = Route.useLoaderData();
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
          十维记分卡、官方费用曲线、Kelly / Brier / 锋利度，以及每类策略的决策内核。权重写在引擎里，不是拍脑袋排序。
        </p>
      </header>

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
            — 无。当前只跑天气内核的零资金模拟盘，参数锁死 30 天。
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
                    <div className="text-[11px] text-subtle">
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
            <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-muted">
              {code}
            </pre>
          </Card>
        ))}
      </section>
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
      <div className="text-[11px] text-subtle">{k}</div>
      <div className="mt-1 font-mono text-sm tabular-nums">{v}</div>
    </div>
  );
}
