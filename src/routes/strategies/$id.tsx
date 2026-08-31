import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
} from "recharts";
import { addNote, getStrategy, updateStrategyStatus } from "@/lib/server/orbit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  CATEGORY_LABEL,
  FAMILY_LABEL,
  PRIORITY_LABEL,
  STATUS_FLOW,
  STATUS_LABEL,
  STATUS_TONE,
} from "@/lib/labels";
import { DIMS } from "@/lib/quant/dims";

export const Route = createFileRoute("/strategies/$id")({
  loader: ({ params }) => getStrategy({ data: { id: Number(params.id) } }),
  component: StrategyDetail,
});

function StrategyDetail() {
  const data = Route.useLoaderData();
  const router = useRouter();
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!data) return <p className="text-danger">未找到该策略。</p>;
  const { strategy: s, notes, evaluations, events, scores, orbit, kernel } = data;
  const currentStatus = status || s.status;
  const currentPriority = status ? priority : s.priority;
  const radar = scores
    ? DIMS.map((d) => ({ dim: d.label, v: scores[d.key] }))
    : [];

  async function saveStatus() {
    setBusy(true);
    setError("");
    try {
      await updateStrategyStatus({
        data: {
          id: s.id,
          status: currentStatus as
            | "catalogued"
            | "ai_reading"
            | "evaluated"
            | "queued_backtest"
            | "paper"
            | "archived",
          priority: currentPriority,
        },
      });
      await router.invalidate();
    } catch {
      setError("保存失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  async function saveNote() {
    if (!note.trim()) return;
    setBusy(true);
    setError("");
    try {
      await addNote({ data: { id: s.id, body: note.trim() } });
      setNote("");
      await router.invalidate();
    } catch {
      setError("笔记写入失败。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <Link to="/strategies" className="text-xs text-muted hover:text-accent">
        ← 返回策略池
      </Link>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="accent">{CATEGORY_LABEL[s.category]}</Badge>
          <Badge>{FAMILY_LABEL[s.family] ?? s.family}</Badge>
          <Badge tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Badge>
          <span className="text-xs text-subtle">{PRIORITY_LABEL[s.priority]}</span>
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">{s.name}</h1>
        <p className="text-sm text-muted">{s.name_en}</p>
      </header>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <div className="text-xs text-subtle">Orbit 分</div>
          <div className="mt-1 font-mono text-2xl tabular-nums">{orbit}</div>
          <div className="text-xs text-subtle">十维加权</div>
        </Card>
        <Card>
          <div className="text-xs text-subtle">置信 / Stars</div>
          <div className="mt-1 font-mono text-2xl tabular-nums">{s.confidence}</div>
          <div className="text-xs text-subtle">
            {s.stars} · {s.source_lang} · {s.source_date}
          </div>
        </Card>
        <Card>
          <div className="text-xs text-subtle">Orbit 层</div>
          <div className="mt-2 text-sm">{s.orbit_layer}</div>
        </Card>
      </div>

      {scores ? (
        <section className="grid gap-4 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <h2 className="text-sm font-medium">量化画像</h2>
            <div className="mt-2 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radar}>
                  <PolarGrid stroke="#243040" />
                  <PolarAngleAxis
                    dataKey="dim"
                    tick={{ fill: "#8b97a6", fontSize: 10 }}
                  />
                  <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                  <Radar dataKey="v" stroke="#5eead4" fill="#5eead4" fillOpacity={0.25} />
                </RadarChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted">{scores.note}</p>
          </Card>
          <Card className="lg:col-span-3">
            <h2 className="text-sm font-medium">十维</h2>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {DIMS.map((d) => (
                <li key={d.key}>
                  <div className="mb-1 flex justify-between text-xs text-muted">
                    <span>{d.label}</span>
                    <span className="font-mono tabular-nums">{scores[d.key]}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-elevated">
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{ width: `${scores[d.key]}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ) : null}

      {kernel ? (
        <Card>
          <h2 className="text-sm font-medium">决策内核</h2>
          <pre className="mt-3 overflow-x-auto font-mono text-[11px] leading-relaxed text-muted">
            {kernel}
          </pre>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="text-sm font-medium">摘要</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">{s.summary}</p>
          <h3 className="mt-5 text-sm font-medium">机制</h3>
          <p className="mt-2 text-sm leading-relaxed text-muted">{s.mechanism}</p>
        </Card>
        <Card>
          <h2 className="text-sm font-medium">风险</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">{s.risks}</p>
          <h3 className="mt-5 text-sm font-medium">下一步</h3>
          <p className="mt-2 text-sm leading-relaxed text-accent">{s.next_action}</p>
          {s.github_url ? (
            <a
              href={s.github_url}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-block text-xs text-muted underline decoration-border underline-offset-4 hover:text-accent"
            >
              打开源码仓库
            </a>
          ) : null}
        </Card>
      </div>

      <Card>
        <h2 className="text-sm font-medium">推进状态</h2>
        <p className="mt-1 text-xs text-subtle">写入独立数据库，供后续回测队列使用。</p>
        <div className="mt-4 flex flex-col gap-3 md:flex-row">
          <select
            className="h-11 rounded-sm border border-border bg-elevated px-3 text-sm"
            value={currentStatus}
            onChange={(e) => {
              setStatus(e.target.value);
              setPriority(s.priority);
            }}
          >
            {STATUS_FLOW.map((st) => (
              <option key={st} value={st}>
                {STATUS_LABEL[st]}
              </option>
            ))}
          </select>
          <select
            className="h-11 rounded-sm border border-border bg-elevated px-3 text-sm"
            value={currentPriority}
            onChange={(e) => {
              setStatus(currentStatus);
              setPriority(Number(e.target.value));
            }}
          >
            {[1, 2, 3, 4, 5].map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
          <Button onClick={() => void saveStatus()} disabled={busy}>
            保存到数据库
          </Button>
        </div>
        {error ? <p className="mt-2 text-xs text-danger">{error}</p> : null}
      </Card>

      <Card>
        <h2 className="text-sm font-medium">评估笔记</h2>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          className="mt-3 w-full rounded-md border border-border bg-elevated p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          placeholder="记录 AI 解释后的人工判断…"
        />
        <Button
          className="mt-3"
          size="sm"
          disabled={!note.trim() || busy}
          onClick={() => void saveNote()}
        >
          追加笔记
        </Button>
        <ul className="mt-5 space-y-3">
          {evaluations.map((ev) => (
            <li key={`e-${ev.id}`} className="rounded-md border border-border bg-elevated p-3">
              <div className="text-xs text-accent">
                {ev.verdict} · {ev.score}
              </div>
              <p className="mt-1 text-sm text-muted">{ev.body}</p>
            </li>
          ))}
          {notes.map((n) => (
            <li key={`n-${n.id}`} className="rounded-md border border-border p-3 text-sm text-muted">
              {n.body}
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <h2 className="text-sm font-medium">事件</h2>
        <ul className="mt-3 space-y-2 text-sm text-muted">
          {events.map((e) => (
            <li key={e.id}>
              {STATUS_LABEL[e.event_type] ?? e.event_type} · {e.detail}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
