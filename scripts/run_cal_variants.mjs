#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { runNearEnd, runNothingEver } from "../src/lib/quant/cal-variants.ts";

const pg = new PGlite({ dataDir: "/workspace/.data/pglite" });
const rows = await pg.query(
  "select token_id, condition_id, question, category, resolved, volume, created_ts, closed_ts, points_json from bt_series",
);
const series = (rows.rows ?? rows).map((r) => {
  let points = [];
  try {
    points = JSON.parse(r.points_json || "[]");
  } catch {
    points = [];
  }
  return {
    tokenId: String(r.token_id),
    conditionId: String(r.condition_id),
    question: String(r.question),
    category: String(r.category || "cross"),
    resolved: Number(r.resolved),
    volume: Number(r.volume || 0),
    createdTs: Number(r.created_ts),
    closedTs: Number(r.closed_ts),
    points: (points || []).map((p) => ({ t: Number(p.t ?? p[0]), p: Number(p.p ?? p[1]) })),
  };
});
const never = runNothingEver(series);
const near = runNearEnd(series);
const doc = {
  id: "cal-variants",
  title: "校准变体",
  kicker: "模式 5",
  family: "校准",
  note: "同一套 1 分钟 + 结算。Nothing Ever = 非体育 15–85¢ 买 NO。临近结算 = 结束前 1–6 分钟 90–98¢ 买 YES。k 不扫。",
  kpis: [
    { label: "库存序列", value: String(series.length) },
    { label: "买 NO 梗", value: String(never.tradeN), hint: never.reason, tone: never.sameMean != null && never.sameMean < 0 ? "danger" : "ok" },
    { label: "临近热门", value: String(near.tradeN), hint: near.reason, tone: near.sameMean != null && near.sameMean < 0 ? "danger" : "ok" },
  ],
  table: {
    title: "变体",
    columns: [
      { key: "变体", label: "变体" },
      { key: "笔", label: "笔" },
      { key: "月", label: "月" },
      { key: "结论", label: "结论", toneFrom: true },
    ],
    rows: [
      { 变体: "Nothing Ever 买 NO", 笔: never.tradeN, 月: never.months, 结论: never.reason },
      { 变体: "临近结算买热门", 笔: near.tradeN, 月: near.months, 结论: near.reason },
    ],
  },
};
writeFileSync("/workspace/.data/viz/cal-variants.json", JSON.stringify(doc, null, 2));
console.log(JSON.stringify({ series: series.length, never, near }, null, 2));
await pg.close?.();
