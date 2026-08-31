import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { BtSeries } from "./backtest.ts";
import { coversBuckets, extractNegRisk, runNegRisk } from "./negrisk.ts";
import { parseWxBucket } from "./weather-bt.ts";

const t0 = 1_777_000_000;

function leg(partial: {
  id: string;
  q: string;
  y: 0 | 1;
  yes: Array<{ t: number; p: number }>;
  city?: string;
  date?: string;
}): BtSeries {
  return {
    tokenId: partial.id,
    conditionId: `c-${partial.id}`,
    question: partial.q,
    category: "weather",
    resolved: partial.y,
    volume: 1e4,
    createdTs: partial.yes[0].t - 3600,
    closedTs: partial.yes[partial.yes.length - 1].t + 3600,
    points: partial.yes,
    barSec: 60,
    wxCity: partial.city ?? "NYC",
    wxDate: partial.date ?? "2026-08-30",
    wxTz: "America/New_York",
  };
}

const QS = [
  "Will the highest temperature in NYC be 73°F or below on August 30?",
  "Will the highest temperature in NYC be between 74-75°F on August 30?",
  "Will the highest temperature in NYC be between 76-77°F on August 30?",
  "Will the highest temperature in NYC be between 78-79°F on August 30?",
  "Will the highest temperature in NYC be 80°F or higher on August 30?",
];

function completeSet(date = "2026-08-30", winner = 2): BtSeries[] {
  return QS.map((q, i) =>
    leg({
      id: `${date}-${i}`,
      q,
      y: i === winner ? 1 : 0,
      date,
      yes: [
        { t: t0, p: 0.2 },
        { t: t0 + 60, p: 0.18 },
        { t: t0 + 120, p: 0.19 },
      ],
    }),
  );
}

describe("coversBuckets", () => {
  it("needs both tails and no gap", () => {
    const ok = QS.map((q) => parseWxBucket(q)!);
    assert.equal(coversBuckets(ok), true);
    assert.equal(coversBuckets(ok.slice(1)), false);
    const gap = [ok[0], ok[4]];
    assert.equal(coversBuckets(gap), false);
  });
});

describe("extractNegRisk", () => {
  it("buys a complete cheap set on the first qualifying minute", () => {
    const trades = extractNegRisk(completeSet());
    assert.equal(trades.length, 1);
    assert.ok(trades[0].sameNet >= 0.002);
    assert.ok(trades[0].delayNet != null);
    assert.equal(trades[0].legs, 5);
  });

  it("skips an incomplete event — missing bucket could be the winner", () => {
    const skip: Record<string, number> = {};
    const rows = completeSet().slice(0, 3);
    assert.equal(extractNegRisk(rows, skip).length, 0);
    assert.ok((skip.incomplete ?? 0) >= 1);
  });

  it("skips when there is no fee-after gap", () => {
    const skip: Record<string, number> = {};
    const rows = QS.map((q, i) =>
      leg({
        id: `fat-${i}`,
        q,
        y: i === 0 ? 1 : 0,
        yes: [
          { t: t0, p: 0.22 },
          { t: t0 + 60, p: 0.21 },
        ],
      }),
    );
    assert.equal(extractNegRisk(rows, skip).length, 0);
    assert.ok((skip.no_gap ?? 0) >= 1);
  });
});

describe("runNegRisk", () => {
  it("does not call a delay loser tradable", () => {
    const series: BtSeries[] = [];
    for (let i = 0; i < 12; i++) {
      const day = new Date(Date.UTC(2026, 5, 1 + i * 8));
      const date = day.toISOString().slice(0, 10);
      const t = Math.floor(day.getTime() / 1000) + 15 * 3600;
      QS.forEach((q, j) => {
        series.push(
          leg({
            id: `${date}-${j}`,
            q,
            y: j === 4 ? 1 : 0,
            date,
            city: "NYC",
            yes: [
              { t, p: 0.18 },
              { t: t + 60, p: 0.17 },
              { t: t + 120, p: 0.45 },
            ],
          }),
        );
      });
    }
    const report = runNegRisk(series);
    assert.ok(report.tradeN >= 8);
    assert.ok(report.delayMean < 0);
    assert.equal(report.tradable, false);
  });
});
