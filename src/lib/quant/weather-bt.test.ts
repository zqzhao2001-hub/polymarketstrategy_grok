import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractTrades, type BtSeries } from "./backtest.ts";
import {
  cToWholeF,
  extractNowcast,
  parseWxBucket,
  runNowcast,
  ymdInZone,
  zoneMidnightUnix,
} from "./weather-bt.ts";

function wx(partial: {
  id: string;
  q: string;
  y: 0 | 1;
  yes: Array<{ t: number; p: number }>;
  no?: Array<{ t: number; p: number }>;
  obs: Array<{ t: number; p: number }>;
  city?: string;
  date?: string;
  tz?: string;
  created?: number;
  closed?: number;
}): BtSeries {
  const created = partial.created ?? partial.yes[0].t - 3600;
  const closed = partial.closed ?? partial.yes[partial.yes.length - 1].t + 3600;
  return {
    tokenId: partial.id,
    conditionId: `c-${partial.id}`,
    question: partial.q,
    category: "weather",
    resolved: partial.y,
    volume: 1e4,
    createdTs: created,
    closedTs: closed,
    points: partial.yes,
    barSec: 60,
    noTokenId: partial.no ? `n-${partial.id}` : undefined,
    noPoints: partial.no,
    wxCity: partial.city ?? "NYC",
    wxDate: partial.date ?? "2026-08-30",
    wxTz: partial.tz ?? "America/New_York",
    wxObs: partial.obs,
  };
}

describe("parseWxBucket", () => {
  it("reads F or higher / or below", () => {
    const hi = parseWxBucket("Will the highest temperature in NYC be 92°F or higher on August 30?");
    assert.equal(hi?.kind, "or_above");
    assert.equal(hi?.lo, 92);
    const lo = parseWxBucket("Will the highest temperature in London be 64°F or below on July 15?");
    assert.equal(lo?.kind, "or_below");
    assert.equal(lo?.hi, 64);
  });

  it("converts C tails to whole F", () => {
    const hi = parseWxBucket("Highest temperature in NYC be 32°C or higher");
    assert.equal(hi?.kind, "or_above");
    assert.equal(hi?.lo, cToWholeF(32));
  });

  it("reads London exact °C buckets", () => {
    const x = parseWxBucket("Will the highest temperature in London be 18°C on August 30?");
    assert.equal(x?.kind, "exact");
    assert.equal(x?.lo, cToWholeF(18));
    assert.equal(x?.hi, cToWholeF(18));
  });
});

describe("zone midnight", () => {
  it("NYC Aug 30 2026 midnight is 04:00 UTC (EDT)", () => {
    const t = zoneMidnightUnix("2026-08-30", "America/New_York");
    assert.equal(ymdInZone(t, "America/New_York"), "2026-08-30");
    const utcHour = new Date(t * 1000).getUTCHours();
    assert.equal(utcHour, 4);
  });
});

describe("extractNowcast", () => {
  const t0 = zoneMidnightUnix("2026-08-30", "America/New_York") + 15 * 3600;

  it("locks or-higher on first crossing METAR", () => {
    const trades = extractNowcast([
      wx({
        id: "lock",
        q: "Will the highest temperature in NYC be 92°F or higher on August 30?",
        y: 1,
        yes: [
          { t: t0 - 120, p: 0.4 },
          { t: t0, p: 0.45 },
          { t: t0 + 60, p: 0.7 },
        ],
        obs: [
          { t: t0 - 3600, p: 80 },
          { t: t0, p: 92 },
        ],
        created: t0 - 7200,
        closed: t0 + 10 * 3600,
      }),
    ]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].bin, "lock");
    assert.equal(trades[0].side, "YES");
    assert.equal(trades[0].fillPx, 0.45);
    assert.ok(trades[0].unitPnl > 0);
    assert.equal(trades[0].delayPx, 0.7);
  });

  it("does not reconstruct NO as 1-p; dead needs a real NO mid", () => {
    const skip: Record<string, number> = {};
    const none = extractNowcast(
      [
        wx({
          id: "dead-no-leg",
          q: "Will the highest temperature in NYC be 73°F or below on August 30?",
          y: 1,
          yes: [
            { t: t0 - 60, p: 0.2 },
            { t: t0, p: 0.18 },
          ],
          obs: [
            { t: t0 - 3600, p: 70 },
            { t: t0, p: 80 },
          ],
          created: t0 - 7200,
          closed: t0 + 10 * 3600,
        }),
      ],
      skip,
    );
    assert.equal(none.length, 0);
    assert.ok((skip.no_no_leg ?? 0) >= 1);

    const trades = extractNowcast([
      wx({
        id: "dead",
        q: "Will the highest temperature in NYC be 73°F or below on August 30?",
        y: 1,
        yes: [
          { t: t0 - 60, p: 0.2 },
          { t: t0, p: 0.18 },
        ],
        no: [
          { t: t0 - 60, p: 0.79 },
          { t: t0, p: 0.81 },
          { t: t0 + 60, p: 0.9 },
        ],
        obs: [
          { t: t0 - 3600, p: 70 },
          { t: t0, p: 80 },
        ],
        created: t0 - 7200,
        closed: t0 + 10 * 3600,
      }),
    ]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].bin, "dead");
    assert.equal(trades[0].side, "NO");
    assert.equal(trades[0].fillPx, 0.81);
    assert.equal(trades[0].y, 0);
  });

  it("dead-buckets interior between bands when max already passed", () => {
    const trades = extractNowcast([
      wx({
        id: "band",
        q: "Will the highest temperature in NYC be between 74-75°F on August 30?",
        y: 1,
        yes: [
          { t: t0 - 60, p: 0.15 },
          { t: t0, p: 0.12 },
        ],
        no: [
          { t: t0 - 60, p: 0.84 },
          { t: t0, p: 0.86 },
          { t: t0 + 60, p: 0.9 },
        ],
        obs: [
          { t: t0 - 3600, p: 70 },
          { t: t0, p: 80 },
        ],
        created: t0 - 7200,
        closed: t0 + 10 * 3600,
      }),
    ]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].bin, "dead");
  });

  it("dead-buckets exact °C when max already passed", () => {
    const trades = extractNowcast([
      wx({
        id: "c-exact",
        q: "Will the highest temperature in London be 18°C on August 30?",
        y: 1,
        city: "London",
        tz: "Europe/London",
        yes: [
          { t: t0 - 60, p: 0.2 },
          { t: t0, p: 0.16 },
        ],
        no: [
          { t: t0 - 60, p: 0.79 },
          { t: t0, p: 0.83 },
          { t: t0 + 60, p: 0.91 },
        ],
        obs: [
          { t: t0 - 3600, p: 60 },
          { t: t0, p: 70 },
        ],
        created: t0 - 7200,
        closed: t0 + 10 * 3600,
      }),
    ]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].bin, "dead");
    assert.equal(trades[0].city, "London");
  });

  it("skips weather in favorite-longshot", () => {
    const skip: Record<string, number> = {};
    const trades = extractTrades(
      [
        wx({
          id: "wx",
          q: "Will the highest temperature in NYC be 92°F or higher on August 30?",
          y: 1,
          yes: [
            { t: t0, p: 0.1 },
            { t: t0 + 60, p: 0.1 },
          ],
          obs: [{ t: t0, p: 92 }],
        }),
      ],
      skip,
    );
    assert.equal(trades.length, 0);
    assert.equal(skip.weather_separate, 1);
  });
});

describe("runNowcast", () => {
  it("does not call a 60s-delay loser tradable", () => {
    const t0 = zoneMidnightUnix("2026-08-30", "America/New_York") + 16 * 3600;
    const series: BtSeries[] = [];
    for (let i = 0; i < 14; i++) {
      const t = t0 + i * 86400 * 20;
      series.push(
        wx({
          id: `m${i}`,
          q: "Will the highest temperature in NYC be 92°F or higher on August 30?",
          y: 0,
          yes: [
            { t: t - 60, p: 0.4 },
            { t, p: 0.42 },
            { t: t + 60, p: 0.95 },
          ],
          obs: [
            { t: t - 3600, p: 80 },
            { t, p: 92 },
          ],
          created: t - 7200,
          closed: t + 8 * 3600,
        }),
      );
    }
    const report = runNowcast(series);
    assert.equal(report.tradeN, 14);
    assert.equal(report.tradable, false);
    assert.ok(report.delayMean < 0);
  });

  it("summer-only edge is not tradable", () => {
    const series: BtSeries[] = [];
    const days = ["2026-06-15", "2026-07-15", "2026-08-15"];
    for (const day of days) {
      const t = zoneMidnightUnix(day, "America/New_York") + 15 * 3600;
      for (let i = 0; i < 5; i++) {
        series.push(
          wx({
            id: `${day}-${i}`,
            q: "Will the highest temperature in NYC be 73°F or below on August 30?",
            y: 0,
            date: day,
            yes: [
              { t: t - 60, p: 0.2 },
              { t, p: 0.18 },
            ],
            no: [
              { t: t - 60, p: 0.2 },
              { t, p: 0.22 },
              { t: t + 60, p: 0.21 },
            ],
            obs: [
              { t: t - 3600, p: 70 },
              { t, p: 80 },
            ],
            created: t - 7200,
            closed: t + 10 * 3600,
          }),
        );
      }
    }
    const report = runNowcast(series);
    assert.ok(report.tradeN >= 12);
    assert.ok(report.delayMean > 0);
    assert.equal(report.tradable, false);
    assert.equal(report.seasons.find((s) => s.season === "JJA")?.n, 15);
    assert.equal(report.seasons.find((s) => s.season === "DJF")?.n, 0);
  });
});
