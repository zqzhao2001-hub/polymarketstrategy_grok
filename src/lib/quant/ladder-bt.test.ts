import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { BtSeries } from "./backtest.ts";
import { extractLadder, runLadder } from "./ladder-bt.ts";
import { zoneMidnightUnix as zmid } from "./weather-bt.ts";

function series(partial: {
  id: string;
  q: string;
  y: 0 | 1;
  persist: number;
  obsMax: number;
  yes: number;
  date?: string;
}): BtSeries {
  const date = partial.date ?? "2026-08-10";
  const tz = "America/New_York";
  const open = zmid(date, tz) + 8 * 3600;
  return {
    tokenId: partial.id,
    conditionId: `c-${partial.id}`,
    question: partial.q,
    category: "weather",
    resolved: partial.y,
    volume: 1e4,
    createdTs: open - 3600,
    closedTs: open + 12 * 3600,
    points: [
      { t: open - 120, p: partial.yes },
      { t: open, p: partial.yes },
      { t: open + 60, p: partial.yes },
      { t: open + 120, p: partial.yes },
    ],
    barSec: 60,
    wxCity: "NYC",
    wxDate: date,
    wxTz: tz,
    wxObs: [{ t: open + 6 * 3600, p: partial.obsMax }],
    wxPersistF: partial.persist,
  };
}

describe("weather ladder persist", () => {
  it("buys the interior band around yesterday's high and pays 1 if it hits", () => {
    const trades = extractLadder([
      series({
        id: "a",
        q: "Will the highest temperature in NYC be between 78-80°F on August 10?",
        y: 0,
        persist: 80,
        obsMax: 81,
        yes: 0.22,
      }),
      series({
        id: "b",
        q: "Will the highest temperature in NYC be between 81-83°F on August 10?",
        y: 1,
        persist: 80,
        obsMax: 81,
        yes: 0.22,
      }),
      series({
        id: "c",
        q: "Will the highest temperature in NYC be 92°F or higher on August 10?",
        y: 0,
        persist: 80,
        obsMax: 81,
        yes: 0.05,
      }),
    ]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].y, 1);
    assert.equal(trades[0].legs, 2);
    assert.ok(trades[0].unitPnl > 0);
    assert.ok(trades[0].delayUnit != null);
  });

  it("does not use today's observation as the forecast", () => {
    const report = runLadder([
      series({
        id: "a",
        q: "Will the highest temperature in NYC be between 60-62°F on August 10?",
        y: 0,
        persist: 80,
        obsMax: 61,
        yes: 0.2,
      }),
    ]);
    assert.equal(report.tradable, false);
    assert.ok(report.protocol.forecast.includes("yesterday"));
  });
});
