import { cents, toneOf, type VizDoc, type VizSeries } from "./viz-doc.ts";
import {
  axisLabel,
  protocolStatusLabel,
  type WxProtocol,
  type WxStatSlice,
  WX_PROTOCOLS,
} from "./weather-climate.ts";

/** Shared weather report → viz doc. New climate axes drop in as this shape. */
export function vizWeatherReport(input: WxStatSlice): VizDoc {
  const series: VizSeries[] = [
    {
      title: "按月 ¢",
      unit: "¢",
      x: "月",
      kind: "bar",
      lines: [
        { key: "同分钟", tone: "muted" },
        { key: "延迟", tone: "ok" },
      ],
      points: input.months.map((m) => ({
        月: m.month.slice(2),
        同分钟: Number((m.sameMean * 100).toFixed(1)),
        延迟: Number((m.delayMean * 100).toFixed(1)),
      })),
    },
  ];
  const rel = (input.reliability ?? []).filter((b) => b.n > 0);
  if (rel.length) {
    series.push({
      title: "校准 q vs 命中",
      unit: "",
      x: "档",
      kind: "bar",
      lines: [
        { key: "q", tone: "muted" },
        { key: "命中", tone: "ok" },
      ],
      points: rel.map((b) => ({
        档: `${Math.round(b.lo * 100)}–${Math.round(b.hi * 100)}`,
        q: Number((b.meanQ * 100).toFixed(0)),
        命中: Number((b.hit * 100).toFixed(0)),
        n: b.n,
      })),
    });
  }
  return {
    id: input.id,
    title: input.title,
    kicker: input.kicker ?? "天气",
    family: "天气",
    page: "quant",
    note: input.note,
    kpis: [
      { label: "笔", value: String(input.tradeN) },
      { label: "同分钟", value: cents(input.sameMean), tone: toneOf(input.sameMean) },
      { label: "60 秒后", value: cents(input.delayMean), tone: toneOf(input.delayMean) },
      {
        label: "结论",
        value: input.tradable ? "观察" : "样本不足",
        tone: input.tradable ? "warn" : "muted",
      },
    ],
    series,
    table: {
      title: input.cities?.length ? "城市" : "按月",
      columns: input.cities?.length
        ? [
            { key: "城", label: "城" },
            { key: "n", label: "笔" },
            { key: "延迟", label: "60s", toneFrom: true },
          ]
        : [
            { key: "月", label: "月" },
            { key: "n", label: "笔" },
            { key: "延迟", label: "60s", toneFrom: true },
          ],
      rows: input.cities?.length
        ? input.cities.map((c) => ({
            城: c.city,
            n: c.n,
            延迟: cents(c.delayMean),
          }))
        : input.months.map((m) => ({
            月: m.month,
            n: m.n,
            延迟: cents(m.delayMean),
          })),
    },
  };
}

export function vizWxDesk(protocols: WxProtocol[] = WX_PROTOCOLS): VizDoc {
  const runnable = protocols.filter((p) => p.status === "tested" || p.status === "runnable").length;
  const blocked = protocols.filter((p) => p.status === "blocked" || p.status === "no_markets").length;
  return {
    id: "weather-desk",
    title: "天气预言机",
    kicker: "气候轴",
    family: "天气",
    page: "quant",
    note: "新气候量或新预言机加一行协议就会出现。GFS 日最高是均值，不是成员工。不和 L2 混算。",
    kpis: [
      { label: "协议", value: String(protocols.length) },
      { label: "可跑", value: String(runnable), tone: "ok" },
      { label: "缺盘/缺源", value: String(blocked), tone: "warn" },
      { label: "轴", value: "温度 · 降雨" },
    ],
    table: {
      title: "协议",
      columns: [
        { key: "协议", label: "协议" },
        { key: "轴", label: "轴" },
        { key: "预言机", label: "预言机" },
        { key: "状态", label: "状态" },
        { key: "说明", label: "说明" },
      ],
      rows: protocols.map((p) => ({
        协议: p.title,
        轴: axisLabel(p.axis),
        预言机: p.oracleLabel,
        状态: protocolStatusLabel(p.status),
        说明: p.note,
      })),
    },
  };
}
