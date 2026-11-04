import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { BtSeries } from "./backtest.ts";
import { zoneMidnightUnix as zmid } from "./weather-bt.ts";
import {
  gaussianBucketProb,
  parseClimateBucket,
  parseRainCity,
  conservativeQ,
  climatologyMean,
  wetDayProb,
  walkForwardRmse,
  WX_DEFAULT_RMSE_F,
} from "./weather-climate.ts";
import { extractOracle, runOracle } from "./weather-oracle-bt.ts";

function wx(partial: {
  id: string;
  q: string;
  y: 0 | 1;
  persist: number;
  obsMax: number;
  yes: number;
  no?: number;
  date?: string;
  city?: string;
  obsEarly?: number;
  gfs?: number;
  precipIn?: number;
  pop?: number;
}): BtSeries {
  const date = partial.date ?? "2026-08-10";
  const tz = "America/New_York";
  const open = zmid(date, tz) + 8 * 3600;
  const city = partial.city ?? "NYC";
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
    ],
    barSec: 60,
    noTokenId: partial.no != null ? `n-${partial.id}` : undefined,
    noPoints:
      partial.no != null
        ? [
            { t: open - 120, p: partial.no },
            { t: open, p: partial.no },
            { t: open + 60, p: partial.no },
          ]
        : undefined,
    wxCity: city,
    wxDate: date,
    wxTz: tz,
    wxObs: [
      { t: open - 2 * 3600, p: partial.obsEarly ?? 70 },
      { t: open + 6 * 3600, p: partial.obsMax },
    ],
    wxPersistF: partial.persist,
    wxFcstF: partial.gfs,
    wxPrecipIn: partial.precipIn,
    wxPop: partial.pop,
  };
}

describe("parseClimateBucket", () => {
  it("keeps temperature buckets on the temp axis", () => {
    const b = parseClimateBucket("Will the highest temperature in NYC be 92°F or higher on August 30?");
    assert.equal(b?.axis, "temp");
    assert.equal(b?.kind, "or_above");
    assert.equal(b?.lo, 92);
  });

  it("reads measurable rain and inch totals", () => {
    const rain = parseClimateBucket("Will it rain in NYC on August 30?");
    assert.equal(rain?.axis, "precip");
    assert.equal(rain?.kind, "rain_yes");
    const inch = parseClimateBucket("Will NYC receive 1 inch or more of rain on August 30?");
    assert.equal(inch?.axis, "precip");
    assert.equal(inch?.kind, "or_above");
    assert.equal(inch?.lo, 1);
  });

  it("does not treat a temperature question as rain", () => {
    const b = parseClimateBucket("Highest temperature in London be 18°C");
    assert.equal(b?.axis, "temp");
  });

  it("maps rain cities we have stations for", () => {
    assert.equal(parseRainCity("Will it rain in New York, NY on August 10?")?.city, "NYC");
    assert.equal(parseRainCity("Will it rain in Chicago, IL on August 10?")?.station, "ORD");
    assert.equal(parseRainCity("Highest temperature in NYC be 92°F"), null);
  });
});

describe("gaussianBucketProb", () => {
  it("gives an open tail, not a clipped +40° band", () => {
    const bucket = parseClimateBucket("Will the highest temperature in NYC be 92°F or higher?")!;
    const q = gaussianBucketProb(80, 2.7, bucket);
    assert.ok(q < 0.01);
    const near = gaussianBucketProb(91, 2.7, bucket);
    assert.ok(near > 0.4);
  });

  it("does not invent a rain probability from a temperature Gaussian", () => {
    const rain = parseClimateBucket("Will it rain in NYC on August 30?")!;
    assert.ok(Number.isNaN(gaussianBucketProb(0.2, 0.3, rain)));
  });
});

describe("walkForwardRmse", () => {
  it("does not peek at the same day or later days", () => {
    const days = [];
    for (let i = 1; i <= 20; i++) {
      days.push({
        city: "NYC",
        date: `2026-07-${String(i).padStart(2, "0")}`,
        persist: 80,
        settle: 80,
      });
    }
    days.push({ city: "NYC", date: "2026-08-10", persist: 80, settle: 100 });
    const rmse = walkForwardRmse(days, "NYC", "2026-08-10");
    assert.ok(rmse < 1);
    assert.equal(walkForwardRmse(days.slice(0, 5), "NYC", "2026-08-10"), WX_DEFAULT_RMSE_F);
  });
});

describe("extractOracle", () => {
  const interior = "Will the highest temperature in NYC be between 76-82°F on August 10?";
  const tail = "Will the highest temperature in NYC be 92°F or higher on August 10?";

  it("buys YES when the market underprices the persistence band", () => {
    const trades = extractOracle([
      wx({
        id: "cheap-mid",
        q: interior,
        y: 1,
        persist: 79,
        obsMax: 79,
        yes: 0.18,
      }),
    ]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].side, "YES");
    assert.ok(trades[0].q > 0.5);
    assert.ok(trades[0].unitPnl > 0);
  });

  it("buys NO when the market overprices a far tail", () => {
    const trades = extractOracle([
      wx({
        id: "fat-tail",
        q: tail,
        y: 0,
        persist: 88,
        obsMax: 89,
        yes: 0.28,
        no: 0.7,
      }),
    ]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].side, "NO");
    assert.ok(trades[0].q < 0.5);
    assert.equal(trades[0].y, 1);
  });

  it("leaves already-crossed or-higher buckets to nowcast", () => {
    const skip: Record<string, number> = {};
    const trades = extractOracle(
      [
        wx({
          id: "locked",
          q: tail,
          y: 1,
          persist: 80,
          obsMax: 93,
          obsEarly: 93,
          yes: 0.45,
        }),
      ],
      skip,
    );
    assert.equal(trades.length, 0);
    assert.ok((skip.nowcast_owns ?? 0) >= 1);
  });

  it("does not invent rain trades from temperature series", () => {
    const skip: Record<string, number> = {};
    const trades = extractOracle(
      [
        wx({
          id: "rain",
          q: "Will it rain in NYC on August 10?",
          y: 1,
          persist: 80,
          obsMax: 81,
          yes: 0.4,
        }),
      ],
      skip,
    );
    assert.equal(trades.length, 0);
    assert.ok((skip.precip_no_series ?? 0) >= 1);
  });

  it("summer-only edge is not tradable", () => {
    const series: BtSeries[] = [];
    const days = ["2026-06-15", "2026-07-15", "2026-08-15"];
    for (const day of days) {
      for (let i = 0; i < 5; i++) {
        series.push(
          wx({
            id: `${day}-${i}`,
            q: interior,
            y: 1,
            persist: 79,
            obsMax: 79,
            yes: 0.18,
            date: day,
          }),
        );
      }
    }
    const report = runOracle(series);
    assert.ok(report.tradeN >= 12);
    assert.ok(report.delayMean > 0);
    assert.equal(report.tradable, false);
    assert.equal(report.protocol.oracle.includes("yesterday"), true);
  });
});

describe("low-risk consensus", () => {
  const interior = "Will the highest temperature in NYC be between 76-82°F on August 10?";
  const tail = "Will the highest temperature in NYC be 92°F or higher on August 10?";

  it("returns the conservative side and null on disagreement", () => {
    assert.equal(conservativeQ(0.8, 0.6), 0.6);
    assert.equal(conservativeQ(0.2, 0.4), 0.4);
    assert.equal(conservativeQ(0.8, 0.2), null);
  });

  it("climatology does not peek at the same day", () => {
    const days = [];
    for (let i = 1; i <= 20; i++) {
      days.push({
        city: "NYC",
        date: `2026-07-${String(i).padStart(2, "0")}`,
        persist: 80,
        settle: 80,
      });
    }
    days.push({ city: "NYC", date: "2026-08-10", persist: 80, settle: 20 });
    const clima = climatologyMean(days, "NYC", "2026-08-10");
    assert.ok(clima != null);
    assert.ok(Math.abs((clima as number) - 80) < 0.01);
  });

  it("skips when persist and climatology disagree", () => {
    const series: BtSeries[] = [];
    for (let i = 1; i <= 12; i++) {
      series.push(
        wx({
          id: `prior-${i}`,
          q: "NYC weather prior day",
          y: 1,
          persist: 70,
          obsMax: 70,
          yes: 0.4,
          date: `2026-07-${String(i).padStart(2, "0")}`,
        }),
      );
    }
    const skip: Record<string, number> = {};
    const trades = extractOracle(
      [
        ...series,
        wx({
          id: "heat",
          q: tail,
          y: 0,
          persist: 96,
          obsMax: 88,
          obsEarly: 70,
          yes: 0.35,
          no: 0.64,
          date: "2026-08-10",
        }),
      ],
      skip,
    );
    assert.equal(trades.length, 0);
    assert.ok((skip.disagree ?? 0) >= 1);
  });

  it("buys YES when persist and GFS agree the band is cheap", () => {
    const trades = extractOracle([
      wx({
        id: "agree",
        q: interior,
        y: 1,
        persist: 79,
        gfs: 80,
        obsMax: 79,
        yes: 0.18,
      }),
    ]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].oracle, "consensus-gfs");
    assert.equal(trades[0].side, "YES");
  });

  it("trades measurable rain from wet-day frequency, not a temperature Gaussian", () => {
    const series: BtSeries[] = [];
    for (let i = 1; i <= 12; i++) {
      series.push(
        wx({
          id: `wet-${i}`,
          q: "NYC weather prior day",
          y: 1,
          persist: 80,
          obsMax: 80,
          yes: 0.4,
          precipIn: i <= 9 ? 0.2 : 0,
          date: `2026-07-${String(i).padStart(2, "0")}`,
        }),
      );
    }
    const trades = extractOracle([
      ...series,
      wx({
        id: "rain-yes",
        q: "Will it rain in NYC on August 10?",
        y: 1,
        persist: 80,
        obsMax: 81,
        yes: 0.22,
        precipIn: 0.15,
        date: "2026-08-10",
      }),
    ]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].axis, "precip");
    assert.equal(trades[0].side, "YES");
    assert.ok(trades[0].q > 0.5);
  });

  it("wet-day probability does not peek at the event day", () => {
    const days = [];
    for (let i = 1; i <= 12; i++) {
      days.push({
        city: "NYC",
        date: `2026-07-${String(i).padStart(2, "0")}`,
        persist: 80,
        settle: 80,
        precipIn: 0,
      });
    }
    days.push({
      city: "NYC",
      date: "2026-08-10",
      persist: 80,
      settle: 80,
      precipIn: 1,
    });
    assert.equal(wetDayProb(days, "NYC", "2026-08-10"), 0);
  });
});
