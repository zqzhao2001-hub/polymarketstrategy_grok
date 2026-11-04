/** Shared backtest visualization document.
 *
 * Drop a JSON file in `.data/viz/*.json` or a `pmxt-*.jsonl` hour log
 * and the site renders it. New months / families should not need new React.
 */

export type VizTone = "ok" | "danger" | "warn" | "muted";

export type VizKpi = {
  label: string;
  value: string;
  hint?: string;
  tone?: VizTone;
};

export type VizSeries = {
  title: string;
  unit?: string;
  x: string;
  kind?: "line" | "bar";
  lines: Array<{ key: string; tone?: VizTone }>;
  points: Array<Record<string, string | number | null>>;
};

export type VizGridCell = {
  r: number;
  c: number;
  state: string;
  value?: number | null;
  title?: string;
};

export type VizGrid = {
  title: string;
  rowLabels: string[];
  colLabels: string[];
  cells: VizGridCell[];
  legend: Array<{ state: string; label: string }>;
};

export type VizTable = {
  title: string;
  columns: Array<{ key: string; label: string; toneFrom?: boolean }>;
  rows: Array<Record<string, string | number | null>>;
};

export type VizDoc = {
  id: string;
  title: string;
  kicker?: string;
  note?: string;
  family?: string;
  page?: string;
  running?: boolean;
  updatedAt?: string;
  progress?: { done: number; total: number; label?: string };
  kpis: VizKpi[];
  series?: VizSeries[];
  grid?: VizGrid;
  table?: VizTable;
};

export function cents(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${(n * 100).toFixed(1)}¢`;
}

export function toneOf(n: number | null | undefined): VizTone | undefined {
  if (n == null) return "muted";
  if (n > 0) return "ok";
  if (n < 0) return "danger";
  return "muted";
}

export function normalizeVizDoc(raw: unknown): VizDoc | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Partial<VizDoc>;
  if (!d.id || !d.title || !Array.isArray(d.kpis)) return null;
  return {
    id: String(d.id),
    title: String(d.title),
    kicker: d.kicker,
    note: d.note,
    family: d.family,
    page: d.page,
    running: Boolean(d.running),
    updatedAt: d.updatedAt,
    progress: d.progress,
    kpis: d.kpis,
    series: d.series,
    grid: d.grid,
    table: d.table,
  };
}

type HourRow = {
  hour: string;
  pairN?: number;
  maker1ms?: number | null;
  maker75?: number | null;
  maker60?: number | null;
  taker1ms?: number | null;
  taker60?: number | null;
  merge1ms?: number | null;
  merge75?: number | null;
  merge60?: number | null;
  nrSet1ms?: number | null;
  nrSet60?: number | null;
  nrSigN?: number | null;
  nrSig60?: number | null;
  convert60?: number | null;
  convertSig60?: number | null;
  impl60?: number | null;
  implSig60?: number | null;
  makerSig60?: number | null;
  bytes?: number;
  bytes?: number;
  skip?: string | null;
};

const HOUR_EDGES: Array<{ key: keyof HourRow; label: string; line?: string; tone?: VizTone }> = [
  { key: "maker1ms", label: "Maker 1ms", line: "Maker1ms", tone: "muted" },
  { key: "maker60", label: "Maker 60s", line: "Maker60", tone: "ok" },
  { key: "merge1ms", label: "Merge 1ms" },
  { key: "merge60", label: "Merge 60s", line: "Merge60", tone: "warn" },
  { key: "taker1ms", label: "Mint 1ms" },
  { key: "taker60", label: "Mint 60s", line: "Taker60", tone: "danger" },
  { key: "nrSet1ms", label: "买齐 1ms" },
  { key: "nrSet60", label: "买齐 60s", line: "NegRisk60", tone: "ok" },
  { key: "nrSig60", label: "买齐信号", line: "NrSig60", tone: "ok" },
  { key: "convert60", label: "转换 60s", line: "Convert60", tone: "warn" },
  { key: "convertSig60", label: "转换信号", line: "CvSig60", tone: "warn" },
  { key: "impl60", label: "蕴含 60s", line: "Impl60", tone: "muted" },
  { key: "implSig60", label: "蕴含信号", line: "ImplSig60", tone: "muted" },
  { key: "makerSig60", label: "Maker 信号", line: "MakerSig60", tone: "ok" },
];

function failed(r: HourRow): boolean {
  return Boolean(r.skip) || !r.pairN;
}

function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function daysInMonth(ym: string): number {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Turn any PMXT-style hourly jsonl into a viz document. */
export function vizFromHourLog(
  id: string,
  title: string,
  rows: HourRow[],
  opts: { running?: boolean; archiveLast?: string; note?: string } = {},
): VizDoc {
  const first = rows[0]?.hour ?? "";
  const ym = first.slice(0, 7) || id.replace(/^pmxt-/, "").replace(/(\d{4})-?(\d{2}).*/, "$1-$2");
  const days = daysInMonth(ym || "2026-01");
  const byHour = new Map(rows.map((r) => [r.hour, r]));
  const done = rows.filter((r) => !failed(r));
  const lastArchive = opts.archiveLast;
  const cells: VizGridCell[] = [];
  const rowLabels: string[] = [];
  for (let d = 1; d <= days; d++) {
    rowLabels.push(String(d));
    for (let h = 0; h < 24; h++) {
      const hour = `${ym}-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}`;
      const hit = byHour.get(hour);
      let state = "none";
      if (hit && !failed(hit)) state = (hit.maker60 ?? 0) >= 0 ? "pos" : "neg";
      else if (hit && failed(hit)) state = "fail";
      else if (lastArchive && hour <= lastArchive) state = "pending";
      else if (!lastArchive && hour <= (rows.at(-1)?.hour ?? "")) state = "pending";
      cells.push({ r: d - 1, c: h, state, value: hit?.maker60 ?? null, title: hour });
    }
  }
  const maker75 = mean(done.map((r) => r.maker75).filter((x): x is number => x != null));
  const total = lastArchive
    ? rowsUntil(ym, lastArchive)
    : days * 24;
  const edgeKpis: VizKpi[] = HOUR_EDGES.filter(
    (e) => e.label.endsWith("60s") || e.key === "maker1ms" || String(e.key).endsWith("Sig60"),
  )
    .map((e) => {
      const v = mean(done.map((r) => r[e.key] as number | null | undefined).filter((x): x is number => x != null));
      if (v == null && e.key !== "maker1ms" && e.key !== "maker60" && e.key !== "taker60") return null;
      return {
        label: e.label,
        value: cents(v),
        hint: e.key === "maker60" ? `75ms ${cents(maker75)}` : undefined,
        tone: toneOf(v),
      } satisfies VizKpi;
    })
    .filter((x): x is VizKpi => x != null);
  const lineDefs = HOUR_EDGES.filter((e) => e.line);
  const presentLines = lineDefs.filter((e) =>
    done.some((r) => r[e.key] != null),
  );
  return {
    id,
    title,
    kicker: `${ym} · 1ms L2`,
    family: "套利",
    note: opts.note ?? "小时日志自动画图。Maker / mint / merge 同 tape。不成交。",
    running: opts.running,
    progress: { done: done.length, total, label: "小时" },
    kpis: [
      { label: "已解码", value: `${done.length}/${total}`, hint: `失败 ${rows.length - done.length}` },
      { label: "配对", value: String(done.reduce((n, r) => n + (r.pairN || 0), 0)), hint: rows.at(-1)?.hour },
      ...edgeKpis,
    ],
    grid: {
      title: `${ym} 小时格子`,
      rowLabels,
      colLabels: Array.from({ length: 24 }, (_, i) => (i % 3 === 0 ? String(i) : "")),
      cells,
      legend: [
        { state: "pos", label: "正边" },
        { state: "neg", label: "负边" },
        { state: "fail", label: "失败" },
        { state: "pending", label: "待跑" },
        { state: "none", label: "无档案" },
      ],
    },
    series: [
      {
        title: "已跑小时 · ¢",
        unit: "¢",
        x: "时",
        lines: presentLines.map((e) => ({ key: e.line as string, tone: e.tone })),
        points: done.map((h) => {
          const pt: Record<string, string | number | null> = { 时: h.hour.slice(8) };
          for (const e of presentLines) {
            const v = h[e.key];
            pt[e.line as string] = typeof v === "number" ? Number((v * 100).toFixed(2)) : null;
          }
          return pt;
        }),
      },
    ],
    table: {
      title: "逐小时",
      columns: [
        { key: "时", label: "小时" },
        { key: "对", label: "对" },
        { key: "Maker", label: "Maker 60s", toneFrom: true },
        { key: "Merge", label: "Merge 60s" },
        { key: "Mint", label: "Mint 60s" },
      ],
      rows: done.slice(-48).map((h) => ({
        时: h.hour.slice(8),
        对: h.pairN ?? 0,
        Maker: cents(h.maker60),
        Merge: cents(h.merge60),
        Mint: cents(h.taker60),
      })),
    },
  };
}

function rowsUntil(ym: string, last: string): number {
  let n = 0;
  const days = daysInMonth(ym);
  for (let d = 1; d <= days; d++) {
    for (let h = 0; h < 24; h++) {
      n += 1;
      if (`${ym}-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}` === last) return n;
    }
  }
  return n;
}

export type FamilyLike = {
  id: string;
  name: string;
  family: string;
  n: number;
  nLabel: string;
  same: number;
  delay: number;
  delayLabel: string;
  verdict: string;
  note: string;
  months: Array<{ month: string; delay: number; same: number; n: number }>;
};

export function vizFromFamily(row: FamilyLike): VizDoc {
  return {
    id: `family-${row.id}`,
    title: row.name,
    kicker: row.family,
    family: row.family,
    note: row.note,
    kpis: [
      { label: row.nLabel, value: String(row.n) },
      { label: "同秒", value: cents(row.same), tone: toneOf(row.same) },
      { label: row.delayLabel, value: cents(row.delay), tone: toneOf(row.delay) },
      { label: "结论", value: row.verdict },
    ],
    series: [
      {
        title: "按月",
        unit: "¢",
        x: "月",
        lines: [
          { key: "同秒", tone: "muted" },
          { key: "延迟", tone: "ok" },
        ],
        points: row.months.map((m) => ({
          月: m.month.slice(2),
          同秒: Number((m.same * 100).toFixed(1)),
          延迟: Number((m.delay * 100).toFixed(1)),
        })),
      },
    ],
    table: {
      title: "按月",
      columns: [
        { key: "月", label: "月" },
        { key: "n", label: "样本" },
        { key: "延迟", label: "延迟", toneFrom: true },
      ],
      rows: row.months.map((m) => ({
        月: m.month,
        n: m.n,
        延迟: cents(m.delay),
      })),
    },
  };
}
