import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  compactBars,
  emptyMonths,
  extractTrades,
  focusHarvestMonths,
  groupByMonth,
  isImpliedQ,
  kLabel,
  monthSpan,
  pickRobustK,
  prevMonthKey,
  runFavoriteLongshot,
  simulate,
  timeSplit,
  utcMonthEndIso,
  walkByCategory,
  walkForwardMonthly,
  type BtSeries,
  type KRow,
} from "./backtest.ts";

function series(partial: {
  id: string;
  t: number;
  p: number;
  y: 0 | 1;
  category?: string;
}): BtSeries {
  const created = partial.t - 86400;
  const closed = partial.t + 30 * 86400;
  return {
    tokenId: partial.id,
    conditionId: `c-${partial.id}`,
    question: `q ${partial.id}`,
    category: partial.category ?? "politics",
    resolved: partial.y,
    volume: 1e6,
    createdTs: created,
    closedTs: closed,
    points: [
      { t: created + 60, p: 0.5 },
      { t: partial.t, p: partial.p },
      { t: partial.t + 3600, p: partial.p },
    ],
  };
}

describe("1-minute bars", () => {
  it("compacts flat stretches but keeps the first change", () => {
    const t0 = 1_700_000_000;
    const pts = [
      { t: t0, p: 0.5 },
      { t: t0 + 60, p: 0.5 },
      { t: t0 + 120, p: 0.5 },
      { t: t0 + 180, p: 0.18 },
      { t: t0 + 240, p: 0.18 },
      { t: t0 + 300, p: 0.17 },
    ];
    const c = compactBars(pts);
    assert.equal(c[0].p, 0.5);
    assert.equal(c[1].p, 0.18);
    assert.equal(c[1].t, t0 + 180);
    assert.equal(c[c.length - 1].p, 0.17);
  });
});

describe("extractTrades protocol locks", () => {
  it("skips a 50¢ quote — bins are not swept", () => {
    const trades = extractTrades([series({ id: "m", t: 1_700_000_000, p: 0.5, y: 1 })]);
    assert.equal(trades.length, 0);
  });

  it("longshot buys NO, favorite buys YES", () => {
    const trades = extractTrades([
      series({ id: "ls", t: 1_700_000_000, p: 0.12, y: 0 }),
      series({ id: "fv", t: 1_700_100_000, p: 0.88, y: 1 }),
    ]);
    assert.equal(trades.length, 2);
    assert.equal(trades[0].bin, "longshot");
    assert.equal(trades[0].side, "NO");
    assert.equal(trades[1].bin, "favorite");
    assert.equal(trades[1].side, "YES");
  });

  it("skips locked 0/1 quotes", () => {
    const trades = extractTrades([series({ id: "z", t: 1_700_000_000, p: 0.004, y: 0 })]);
    assert.equal(trades.length, 0);
  });
});

describe("time split and IS-only q", () => {
  it("cuts 70/30 by order", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ t: i }));
    const { is, oos } = timeSplit(rows, 0.7);
    assert.equal(is.length, 7);
    assert.equal(oos.length, 3);
  });

  it("does not peek at OOS to set q", () => {
    const isTrades = extractTrades(
      Array.from({ length: 10 }, (_, i) =>
        series({ id: `is${i}`, t: 1_700_000_000 + i, p: 0.1, y: 0 }),
      ),
    );
    const oosTrades = extractTrades(
      Array.from({ length: 10 }, (_, i) =>
        series({ id: `oos${i}`, t: 1_800_000_000 + i, p: 0.1, y: 1 }),
      ),
    );
    const q = isImpliedQ(isTrades);
    assert.ok(q.longshot != null);
    assert.ok((q.longshot as number) > 0.99);
    const mixed = isImpliedQ([...isTrades, ...oosTrades]);
    assert.ok(mixed.longshot != null);
    assert.ok((mixed.longshot as number) < (q.longshot as number));
  });
});

describe("robust k vs in-sample best", () => {
  it("picks k=0 when the worse split is negative", () => {
    const rows: KRow[] = [
      {
        k: 0.25,
        label: "1/4",
        isReturn: 0.2,
        oosReturn: -0.1,
        minReturn: -0.1,
        isFinal: 1200,
        oosFinal: 900,
        isDd: 0.1,
        oosDd: 0.2,
        isN: 20,
        oosN: 10,
      },
      {
        k: 1,
        label: "1",
        isReturn: 0.8,
        oosReturn: -0.5,
        minReturn: -0.5,
        isFinal: 1800,
        oosFinal: 500,
        isDd: 0.2,
        oosDd: 0.6,
        isN: 20,
        oosN: 10,
      },
    ];
    assert.equal(pickRobustK(rows), 0);
  });

  it("does not return the IS-max k when OOS disagrees", () => {
    const rows: KRow[] = [
      {
        k: 0.25,
        label: "1/4",
        isReturn: 0.1,
        oosReturn: 0.08,
        minReturn: 0.08,
        isFinal: 1100,
        oosFinal: 1080,
        isDd: 0.05,
        oosDd: 0.04,
        isN: 20,
        oosN: 10,
      },
      {
        k: 2,
        label: "2",
        isReturn: 0.9,
        oosReturn: 0.01,
        minReturn: 0.01,
        isFinal: 1900,
        oosFinal: 1010,
        isDd: 0.4,
        oosDd: 0.5,
        isN: 20,
        oosN: 10,
      },
    ];
    assert.equal(pickRobustK(rows), 0.25);
    assert.equal(kLabel(0.25), "1/4");
  });
});

describe("end-to-end synthetic tape", () => {
  it("refuses a best-k claim when OOS is too small", () => {
    const tape = Array.from({ length: 10 }, (_, i) =>
      series({ id: `s${i}`, t: 1_700_000_000 + i * 86400, p: 0.1, y: 0 }),
    );
    const report = runFavoriteLongshot(tape);
    assert.equal(report.usable, false);
    assert.equal(report.robustK, null);
    assert.match(report.reason, /不报最佳比重/);
  });

  it("IS-best k can look great while robust k is smaller", () => {
    const isWinners = Array.from({ length: 21 }, (_, i) =>
      series({ id: `w${i}`, t: 1_700_000_000 + i * 86400, p: 0.12, y: 0 }),
    );
    const oosMix = [
      ...Array.from({ length: 6 }, (_, i) =>
        series({ id: `o${i}`, t: 1_800_000_000 + i * 86400, p: 0.12, y: 0 }),
      ),
      ...Array.from({ length: 6 }, (_, i) =>
        series({ id: `x${i}`, t: 1_801_000_000 + i * 86400, p: 0.12, y: 1 }),
      ),
    ];
    const report = runFavoriteLongshot([...isWinners, ...oosMix]);
    const isBest = report.rows.find((r) => r.k === report.isBestK);
    assert.ok(isBest);
    assert.ok(isBest.isReturn > isBest.oosReturn);
    assert.ok(report.unit.oosMean < 0);
  });

  it("unit PnL is won minus fee-inclusive cost", () => {
    const trades = extractTrades([series({ id: "a", t: 1_700_000_000, p: 0.1, y: 0 })]);
    assert.equal(trades.length, 1);
    const tr = trades[0];
    assert.ok(tr.cost > tr.tradedPx);
    assert.equal(Number(tr.unitPnl.toFixed(8)), Number((1 - tr.cost).toFixed(8)));
  });

  it("k=0 stake is always 0", () => {
    const trades = extractTrades(
      Array.from({ length: 8 }, (_, i) =>
        series({ id: `z${i}`, t: 1_700_000_000 + i, p: 0.1, y: 0 }),
      ),
    );
    const sim = simulate(trades, 0, { longshot: 0.95, favorite: null });
    assert.ok(sim.path.every((p) => p.stake === 0 && p.pnl === 0));
    assert.equal(sim.final, 1000);
  });
});

describe("monthly walk-forward", () => {
  const jan = Math.floor(Date.UTC(2024, 0, 15) / 1000);
  const feb = Math.floor(Date.UTC(2024, 1, 15) / 1000);
  const mar = Math.floor(Date.UTC(2024, 2, 15) / 1000);
  const apr = Math.floor(Date.UTC(2024, 3, 15) / 1000);

  it("buckets by UTC calendar month of entry", () => {
    const trades = extractTrades([
      series({ id: "a", t: jan, p: 0.1, y: 0 }),
      series({ id: "b", t: feb, p: 0.1, y: 0 }),
    ]);
    const g = groupByMonth(trades);
    assert.deepEqual([...g.keys()].sort(), ["2024-01", "2024-02"]);
  });

  it("does not peek at the current month when setting q", () => {
    const tape = [
      ...Array.from({ length: 12 }, (_, i) =>
        series({ id: `j${i}`, t: jan + i * 3600, p: 0.1, y: 0 }),
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        series({ id: `m${i}`, t: mar + i * 3600, p: 0.1, y: 1 }),
      ),
    ];
    const report = runFavoriteLongshot(tape);
    const marRow = report.walk.months.find((m) => m.month === "2024-03");
    assert.ok(marRow);
    assert.equal(marRow.traded, true);
    // prior is January all losers → q_NO ≈ 1, must not pull in March's YES hits
    assert.ok(marRow.qNo != null && marRow.qNo > 0.99);
  });

  it("skips the first month because there is no prior q", () => {
    const tape = Array.from({ length: 12 }, (_, i) =>
      series({ id: `j${i}`, t: jan + i * 3600, p: 0.1, y: 0 }),
    );
    const walk = walkForwardMonthly(extractTrades(tape));
    assert.equal(walk.months[0].traded, false);
    assert.equal(walk.tradedMonths, 0);
    assert.equal(walk.usable, false);
  });

  it("fills calendar holes between first and last month", () => {
    const tape = [
      ...Array.from({ length: 12 }, (_, i) =>
        series({ id: `j${i}`, t: jan + i * 3600, p: 0.1, y: 0 }),
      ),
      ...Array.from({ length: 8 }, (_, i) =>
        series({ id: `a${i}`, t: apr + i * 3600, p: 0.1, y: 0 }),
      ),
    ];
    const walk = walkForwardMonthly(extractTrades(tape));
    assert.deepEqual(
      walk.months.map((m) => m.month),
      ["2024-01", "2024-02", "2024-03", "2024-04"],
    );
    const febRow = walk.months.find((m) => m.month === "2024-02");
    assert.ok(febRow);
    assert.equal(febRow.n, 0);
    assert.equal(febRow.traded, false);
    assert.deepEqual(monthSpan("2024-01", "2024-04"), ["2024-01", "2024-02", "2024-03", "2024-04"]);
  });

  it("names hole months and pulls the previous month for harvest", () => {
    const trades = extractTrades([
      series({ id: "a", t: jan, p: 0.1, y: 0 }),
      series({ id: "b", t: apr, p: 0.1, y: 0 }),
    ]);
    assert.deepEqual(emptyMonths(trades), ["2024-02", "2024-03"]);
    assert.equal(prevMonthKey("2024-03"), "2024-02");
    assert.equal(prevMonthKey("2024-01"), "2023-12");
    assert.equal(utcMonthEndIso("2024-02"), "2024-02-29T23:59:59Z");
    assert.deepEqual(focusHarvestMonths(["2024-03", "2024-04"]), ["2024-02", "2024-03", "2024-04"]);
  });

  it("estimates q inside a category, not from mixed tape", () => {
    const tape = [
      ...Array.from({ length: 12 }, (_, i) =>
        series({ id: `p${i}`, t: jan + i * 3600, p: 0.1, y: 1, category: "politics" }),
      ),
      ...Array.from({ length: 12 }, (_, i) =>
        series({ id: `c${i}`, t: feb + i * 3600, p: 0.1, y: 0, category: "crypto" }),
      ),
      ...Array.from({ length: 8 }, (_, i) =>
        series({ id: `d${i}`, t: mar + i * 3600, p: 0.1, y: 1, category: "crypto" }),
      ),
    ];
    const cats = walkByCategory(extractTrades(tape));
    const crypto = cats.find((c) => c.category === "crypto");
    assert.ok(crypto);
    const marRow = crypto.walk.months.find((m) => m.month === "2024-03");
    assert.ok(marRow);
    assert.ok(marRow.qNo != null && marRow.qNo > 0.99);
    const politics = cats.find((c) => c.category === "politics");
    assert.ok(politics);
    assert.equal(
      politics.walk.months.some((m) => m.month === "2024-03"),
      false,
    );
  });

  it("path-best k is not automatically the robust k", () => {
    const tape = [
      ...Array.from({ length: 12 }, (_, i) =>
        series({ id: `j${i}`, t: jan + i * 3600, p: 0.12, y: 0 }),
      ),
      ...Array.from({ length: 8 }, (_, i) =>
        series({ id: `f${i}`, t: feb + i * 3600, p: 0.12, y: 0 }),
      ),
      ...Array.from({ length: 8 }, (_, i) =>
        series({ id: `m${i}`, t: mar + i * 3600, p: 0.12, y: 1 }),
      ),
      ...Array.from({ length: 8 }, (_, i) =>
        series({ id: `a${i}`, t: apr + i * 3600, p: 0.12, y: 0 }),
      ),
    ];
    const report = runFavoriteLongshot(tape);
    assert.equal(report.walk.usable, true);
    assert.ok(report.walk.pathBestK != null);
    // March is a wipeout for longshot fade; unit after first month is mixed/negative
    // so robust k should not exceed path-best when the worst month is ugly.
    if (report.walk.pathBestK && report.walk.pathBestK > 0 && report.robustK != null) {
      assert.ok(report.robustK <= report.walk.pathBestK);
    }
  });
});
