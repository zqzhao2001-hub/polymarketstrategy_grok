import { useEffect } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { VizDoc, VizTone } from "@/lib/quant/viz-doc";

const TOOLTIP = {
  background: "var(--color-elevated)",
  border: "1px solid var(--color-border)",
  fontSize: 12,
  color: "var(--color-fg)",
};

const TONE: Record<VizTone, string> = {
  ok: "text-ok",
  danger: "text-danger",
  warn: "text-warn",
  muted: "text-muted",
};

const LINE: Record<string, string> = {
  ok: "var(--color-ok)",
  danger: "var(--color-danger)",
  warn: "var(--color-warn)",
  muted: "var(--color-accent)",
};

const CELL: Record<string, string> = {
  pos: "bg-ok",
  neg: "bg-danger",
  fail: "bg-warn/70",
  pending: "bg-elevated",
  none: "bg-border/50",
  done: "bg-ok",
  skip: "bg-border/50",
};

function useLive(running: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      void router.invalidate();
    }, 20_000);
    return () => window.clearInterval(id);
  }, [running, router]);
}

export function VizShelf({ docs, compact = false }: { docs: VizDoc[]; compact?: boolean }) {
  const running = docs.some((d) => d.running);
  useLive(running);
  if (!docs.length) {
    return (
      <Card>
        <p className="text-sm text-muted">还没有可视化文档。把小时日志或 `.data/viz/*.json` 放进来就会出现。</p>
      </Card>
    );
  }
  if (compact) {
    return (
      <div className="space-y-3">
        {docs.slice(0, 4).map((d) => (
          <VizStrip key={d.id} doc={d} />
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-8">
      {docs.map((d) => (
        <VizPanel key={d.id} doc={d} />
      ))}
    </div>
  );
}

function VizStrip({ doc }: { doc: VizDoc }) {
  const pct =
    doc.progress && doc.progress.total ? Math.round((doc.progress.done / doc.progress.total) * 100) : 0;
  return (
    <Card className="min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {doc.kicker ? <p className="text-xs uppercase tracking-[0.18em] text-subtle">{doc.kicker}</p> : null}
          <h2 className="mt-1 text-lg font-semibold tracking-tight">{doc.title}</h2>
          {doc.note ? <p className="mt-1 text-sm text-muted">{doc.note}</p> : null}
        </div>
        <div className="flex items-center gap-2">
          {doc.running ? <Badge>在跑</Badge> : null}
          <Link to="/quant" hash={doc.id} className="text-sm text-accent hover:opacity-80">
            细表 →
          </Link>
        </div>
      </div>
      {doc.progress ? (
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-elevated">
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
      ) : null}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {doc.kpis.slice(0, 4).map((k) => (
          <div key={k.label}>
            <p className="text-xs text-subtle">{k.label}</p>
            <p className={`mt-1 font-mono text-base tabular-nums ${k.tone ? TONE[k.tone] : ""}`}>{k.value}</p>
          </div>
        ))}
      </div>
    </Card>
  );
}

function VizPanel({ doc }: { doc: VizDoc }) {
  const router = useRouter();
  const pct =
    doc.progress && doc.progress.total ? Math.round((doc.progress.done / doc.progress.total) * 100) : 0;
  const cols = doc.grid?.colLabels.length ?? 0;
  return (
    <section id={doc.id} className="min-w-0 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          {doc.kicker ? <p className="text-xs uppercase tracking-[0.18em] text-subtle">{doc.kicker}</p> : null}
          <h2 className="mt-1 text-lg font-semibold tracking-tight">{doc.title}</h2>
          {doc.note ? <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">{doc.note}</p> : null}
        </div>
        <div className="flex items-center gap-2">
          {doc.running ? <Badge>在跑 · 20 秒刷新</Badge> : <Badge>静默</Badge>}
          <Button variant="secondary" size="sm" onClick={() => void router.invalidate()}>
            刷新
          </Button>
        </div>
      </div>
      {doc.progress ? (
        <div className="h-1.5 overflow-hidden rounded-full bg-elevated">
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {doc.kpis.map((k) => (
          <Card key={k.label} className="min-w-0">
            <p className="text-xs text-subtle">{k.label}</p>
            <p className={`mt-1 font-mono text-lg tabular-nums tracking-tight ${k.tone ? TONE[k.tone] : ""}`}>
              {k.value}
            </p>
            {k.hint ? <p className="mt-1 text-xs text-subtle">{k.hint}</p> : null}
          </Card>
        ))}
      </div>
      {doc.grid && cols > 0 ? (
        <Card className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium">{doc.grid.title}</h3>
            <ul className="flex flex-wrap gap-3 text-xs text-subtle">
              {doc.grid.legend.map((l) => (
                <li key={l.state} className="flex items-center gap-1.5">
                  <span className={`size-2.5 rounded-sm ${CELL[l.state] ?? "bg-elevated"}`} />
                  {l.label}
                </li>
              ))}
            </ul>
          </div>
          <div className="overflow-x-auto">
            <div className="min-w-2xl">
              <div
                className="mb-1 grid gap-px text-xs text-subtle"
                style={{ gridTemplateColumns: `2rem repeat(${cols}, minmax(0, 1fr))` }}
              >
                <span />
                {doc.grid.colLabels.map((h, i) => (
                  <span key={i} className="text-center">
                    {h}
                  </span>
                ))}
              </div>
              {doc.grid.rowLabels.map((label, r) => (
                <div
                  key={label}
                  className="mb-px grid gap-px"
                  style={{ gridTemplateColumns: `2rem repeat(${cols}, minmax(0, 1fr))` }}
                >
                  <span className="text-right text-xs leading-4 text-subtle">{label}</span>
                  {Array.from({ length: cols }, (_, c) => {
                    const cell = doc.grid?.cells.find((x) => x.r === r && x.c === c);
                    return (
                      <span
                        key={c}
                        title={cell?.title ?? ""}
                        className={`h-4 rounded-xs ${CELL[cell?.state ?? "none"] ?? "bg-elevated"}`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </Card>
      ) : null}
      {(doc.series ?? []).map((s) => (
        <Card key={s.title} className="min-w-0">
          <h3 className="text-sm font-medium">{s.title}</h3>
          <div className="mt-3 h-56">
            {s.points.length ? (
              <ResponsiveContainer width="100%" height="100%">
                {s.kind === "bar" ? (
                  <BarChart data={s.points} barSize={18}>
                    <CartesianGrid stroke="var(--color-border)" vertical={false} />
                    <XAxis dataKey={s.x} tick={{ fill: "var(--color-muted)", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "var(--color-muted)", fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip contentStyle={TOOLTIP} />
                    {s.lines.map((ln) => (
                      <Bar key={ln.key} dataKey={ln.key} fill={LINE[ln.tone ?? "muted"]} radius={3} />
                    ))}
                  </BarChart>
                ) : (
                  <LineChart data={s.points}>
                    <CartesianGrid stroke="var(--color-border)" vertical={false} />
                    <XAxis dataKey={s.x} tick={{ fill: "var(--color-muted)", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "var(--color-muted)", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={TOOLTIP} />
                    {s.lines.map((ln) => (
                      <Line
                        key={ln.key}
                        type="monotone"
                        dataKey={ln.key}
                        stroke={LINE[ln.tone ?? "muted"]}
                        dot={false}
                        strokeWidth={2}
                      />
                    ))}
                  </LineChart>
                )}
              </ResponsiveContainer>
            ) : (
              <p className="text-sm text-muted">还没有点。</p>
            )}
          </div>
        </Card>
      ))}
      {doc.table && doc.table.rows.length ? (
        <Card className="min-w-0 overflow-x-auto">
          <h3 className="text-sm font-medium">{doc.table.title}</h3>
          <table className="mt-3 w-full text-left text-xs">
            <thead className="text-subtle">
              <tr>
                {doc.table.columns.map((c) => (
                  <th key={c.key} className="px-2 py-2">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {doc.table.rows.map((row, i) => (
                <tr key={i} className="border-t border-border">
                  {doc.table?.columns.map((c) => {
                    const raw = row[c.key];
                    const text = raw == null ? "—" : String(raw);
                    const neg = c.toneFrom && text.startsWith("-");
                    const pos = c.toneFrom && text.startsWith("+");
                    return (
                      <td
                        key={c.key}
                        className={`px-2 py-2 font-mono tabular-nums ${neg ? "text-danger" : pos ? "text-ok" : ""}`}
                      >
                        {text}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </section>
  );
}
