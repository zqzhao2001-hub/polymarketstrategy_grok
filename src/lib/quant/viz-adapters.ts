import { CATEGORY_LABEL, FAMILY_LABEL, STATUS_FLOW, STATUS_LABEL } from "../labels.ts";
import type { VizDoc } from "./viz-doc.ts";

export function vizDesk(input: {
  strategyN: number;
  queued: number;
  tested: number;
  blocked: number;
  kept: number;
  scanned: number;
  cash: string;
  byCategory: Array<{ category: string; n: number }>;
  byStatus: Array<{ status: string; n: number }>;
  byFamily: Array<{ family: string; n: number }>;
  harvest: Array<{ month: string; kept: number; scanned: number; spam: number; highlight?: string }>;
}): VizDoc {
  return {
    id: "desk",
    title: "指挥台",
    kicker: "Catalog",
    page: "home",
    note: "大数字是入库目录（论文/仓库），不是 69 套都能回测的核。已回测=有历史盈亏或 0.5¢ 信号统计。",
    kpis: [
      { label: "目录", value: String(input.strategyN), hint: "入库条目" },
      { label: "已回测", value: String(input.tested), tone: "ok", hint: "有数字的核" },
      { label: "缺数据", value: String(input.blocked), tone: "warn" },
      { label: "待回测", value: String(input.queued), hint: `${input.kept} 去壳入库` },
    ],
    series: [
      {
        title: "市场分布",
        kind: "bar",
        x: "名",
        lines: [{ key: "n", tone: "muted" }],
        points: input.byCategory.map((r) => ({
          名: CATEGORY_LABEL[r.category] ?? r.category,
          n: r.n,
        })),
      },
      {
        title: "按月入库",
        kind: "bar",
        x: "月",
        lines: [
          { key: "入库", tone: "ok" },
          { key: "扫描", tone: "muted" },
        ],
        points: [...input.harvest].reverse().map((h) => ({
          月: h.month.slice(2),
          入库: h.kept,
          扫描: h.scanned,
        })),
      },
    ],
    table: {
      title: "流水线",
      columns: [
        { key: "状态", label: "状态" },
        { key: "n", label: "条" },
      ],
      rows: STATUS_FLOW.map((st) => ({
        状态: STATUS_LABEL[st] ?? st,
        n: input.byStatus.find((x) => x.status === st)?.n ?? 0,
      })),
    },
  };
}

export function vizHarvest(
  harvest: Array<{
    month: string;
    channel: string;
    kept: number;
    scanned: number;
    spam: number;
    highlight?: string;
  }>,
): VizDoc {
  const kept = harvest.reduce((n, h) => n + h.kept, 0);
  const scanned = harvest.reduce((n, h) => n + h.scanned, 0);
  return {
    id: "harvest",
    title: "按月检索",
    kicker: "Pipeline",
    page: "pipeline",
    note: "新月份写入 harvest_log 就会出现在这里。",
    kpis: [
      { label: "月份", value: String(harvest.length) },
      { label: "扫描", value: String(scanned) },
      { label: "入库", value: String(kept) },
      { label: "丢掉", value: String(harvest.reduce((n, h) => n + h.spam, 0)) },
    ],
    series: [
      {
        title: "入库 vs 扫描",
        kind: "bar",
        x: "月",
        lines: [
          { key: "入库", tone: "ok" },
          { key: "扫描", tone: "muted" },
        ],
        points: [...harvest].reverse().map((h) => ({
          月: h.month.slice(2),
          入库: h.kept,
          扫描: h.scanned,
        })),
      },
    ],
    table: {
      title: "月份",
      columns: [
        { key: "月", label: "月" },
        { key: "渠道", label: "渠道" },
        { key: "入库", label: "入库" },
        { key: "扫描", label: "扫描" },
        { key: "要点", label: "要点" },
      ],
      rows: harvest.map((h) => ({
        月: h.month,
        渠道: h.channel,
        入库: h.kept,
        扫描: h.scanned,
        要点: h.highlight ?? "",
      })),
    },
  };
}

export function vizTape(input: {
  plays: number;
  live: number;
  markets: number;
  points: number;
  trades: number;
  calibration: Array<{ lo: number; n: number }>;
  coverage: Array<{ category: string; n: number }>;
  histories: Array<{ token_id: string; question: string; points: Array<{ t: number; p: number }> }>;
}): VizDoc {
  const series: VizDoc["series"] = [
    {
      title: "YES 价格十分位",
      kind: "bar",
      x: "档",
      lines: [{ key: "n", tone: "muted" }],
      points: input.calibration.map((b) => ({
        档: String(Math.round(b.lo * 100)),
        n: b.n,
      })),
    },
    {
      title: "板块覆盖",
      kind: "bar",
      x: "板块",
      lines: [{ key: "n", tone: "ok" }],
      points: input.coverage.map((c) => ({
        板块: CATEGORY_LABEL[c.category] ?? c.category,
        n: c.n,
      })),
    },
  ];
  for (const h of input.histories.slice(0, 2)) {
    series.push({
      title: h.question.slice(0, 40),
      kind: "line",
      x: "t",
      lines: [{ key: "p", tone: "muted" }],
      points: h.points.map((p) => ({ t: p.t, p: p.p })),
    });
  }
  return {
    id: "tape",
    title: "套利扫描带",
    kicker: "Arb",
    page: "arb",
    note: "活盘扫描和价格历史。新采集会改这些图。",
    kpis: [
      { label: "机制", value: String(input.plays) },
      { label: "活边", value: String(input.live) },
      { label: "市场", value: String(input.markets) },
      { label: "回测点", value: String(input.points), hint: `${input.trades} 笔成交` },
    ],
    series,
  };
}

export function vizPaper(input: {
  cash: string;
  openN: number;
  closedN: number;
  realized: string;
  positions: Array<{ question: string; side: string; status: string; shares: number }>;
}): VizDoc {
  return {
    id: "paper",
    title: "模拟盘",
    kicker: "Paper",
    page: "paper",
    note: "新开仓会进表。这是模拟，不是实盘。",
    kpis: [
      { label: "现金", value: input.cash },
      { label: "持仓", value: String(input.openN) },
      { label: "已平", value: String(input.closedN) },
      { label: "已实现", value: input.realized },
    ],
    table: {
      title: "仓位",
      columns: [
        { key: "盘", label: "盘" },
        { key: "边", label: "边" },
        { key: "状态", label: "状态" },
        { key: "份", label: "份" },
      ],
      rows: input.positions.slice(0, 24).map((p) => ({
        盘: p.question.slice(0, 48),
        边: p.side,
        状态: p.status,
        份: p.shares,
      })),
    },
  };
}

export function vizSources(input: {
  live: number;
  wired: number;
  dead: number;
  rows: Array<{ name: string; status: string; detail: string; layer?: string }>;
}): VizDoc {
  const counts = new Map<string, number>();
  for (const r of input.rows) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  return {
    id: "sources",
    title: "数据源探针",
    kicker: "Sources",
    page: "sources",
    note: "新源加进目录并探测后会出现。",
    kpis: [
      { label: "通", value: String(input.live), tone: "ok" },
      { label: "已接入", value: String(input.wired) },
      { label: "挂/停", value: String(input.dead), tone: input.dead ? "danger" : "muted" },
      { label: "目录", value: String(input.rows.length) },
    ],
    series: [
      {
        title: "探针状态",
        kind: "bar",
        x: "状态",
        lines: [{ key: "n", tone: "muted" }],
        points: [...counts.entries()].map(([状态, n]) => ({ 状态, n })),
      },
    ],
    table: {
      title: "探针",
      columns: [
        { key: "名", label: "源" },
        { key: "状态", label: "状态" },
        { key: "说明", label: "说明" },
      ],
      rows: input.rows.map((r) => ({
        名: r.name,
        状态: r.status,
        说明: r.detail,
      })),
    },
  };
}

export function vizMarkets(
  rows: Array<{ key: string; label: string; n: number }>,
): VizDoc {
  return {
    id: "markets",
    title: "板块覆盖",
    kicker: "Markets",
    page: "markets",
    note: "策略入库到某个板块，柱子就会长。",
    kpis: [
      { label: "板块", value: String(rows.length) },
      { label: "有策略", value: String(rows.filter((r) => r.n > 0).length) },
      { label: "策略", value: String(rows.reduce((n, r) => n + r.n, 0)) },
    ],
    series: [
      {
        title: "策略数",
        kind: "bar",
        x: "板块",
        lines: [{ key: "n", tone: "ok" }],
        points: rows.map((r) => ({ 板块: r.label, n: r.n })),
      },
    ],
  };
}

export function vizFamilies(rows: Array<{ family: string; n: number }>): VizDoc {
  return {
    id: "families",
    title: "策略类型",
    kicker: "Family",
    page: "home",
    kpis: rows.map((r) => ({
      label: FAMILY_LABEL[r.family] ?? r.family,
      value: String(r.n),
    })),
    series: [
      {
        title: "类型",
        kind: "bar",
        x: "类型",
        lines: [{ key: "n", tone: "muted" }],
        points: rows.map((r) => ({
          类型: FAMILY_LABEL[r.family] ?? r.family,
          n: r.n,
        })),
      },
    ],
  };
}
