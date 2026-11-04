import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractNearEnd, extractNothingEver } from "./cal-variants.ts";
import type { BtSeries as Series } from "./backtest.ts";

function s(p: Partial<Series> & { p0: number; t0: number; y: 0 | 1 }): Series {
  return {
    tokenId: p.tokenId ?? "t",
    conditionId: "c",
    question: p.question ?? "q",
    category: p.category ?? "politics",
    resolved: p.y,
    volume: 1e5,
    createdTs: p.t0 - 86400,
    closedTs: p.t0 + 120,
    points: [{ t: p.t0, p: p.p0 }],
    ...p,
  };
}

describe("cal variants", () => {
  it("nothing-ever buys NO on mid-priced non-sports", () => {
    const row = s({ p0: 0.4, t0: 1_700_000_000, y: 0, points: [
      { t: 1_700_000_000, p: 0.4 },
      { t: 1_700_000_060, p: 0.41 },
    ]});
    const trades = extractNothingEver([row]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].side, "NO");
    assert.ok(trades[0].unitPnl > 0);
  });

  it("nothing-ever skips sports", () => {
    const row = s({
      p0: 0.4,
      t0: 1_700_000_000,
      y: 0,
      category: "sports",
      points: [
        { t: 1_700_000_000, p: 0.4 },
        { t: 1_700_000_060, p: 0.4 },
      ],
    });
    assert.equal(extractNothingEver([row]).length, 0);
  });

  it("near-end buys 90-98¢ YES in the last 1-6 minutes", () => {
    const t0 = 1_700_000_000;
    const row = s({
      p0: 0.95,
      t0,
      y: 1,
      closedTs: t0 + 180,
      points: [
        { t: t0, p: 0.5 },
        { t: t0 + 90, p: 0.95 },
      ],
    });
    const trades = extractNearEnd([row]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].side, "YES");
    assert.ok(trades[0].unitPnl > 0);
  });
});
