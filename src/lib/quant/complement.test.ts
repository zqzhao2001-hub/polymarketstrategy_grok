import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { complementNet, mergeNet, takerCostPerShare } from "./engine.ts";
import {
  COMP_DELAY_SEC,
  COMP_MIN_NET,
  extractComplement,
  extractMerge,
  runComplement,
  type CompTrade,
} from "./complement.ts";
import { monthSpan, type BtSeries, type PricePoint } from "./backtest.ts";

const T0 = 1_700_000_000;

function pts(pairs: Array<[number, number]>): PricePoint[] {
  return pairs.map(([dt, p]) => ({ t: T0 + dt, p }));
}

function market(partial: {
  id: string;
  yes: PricePoint[];
  no: PricePoint[];
  category?: string;
  noToken?: string;
}): BtSeries {
  return {
    tokenId: partial.id,
    noTokenId: partial.noToken ?? `no-${partial.id}`,
    conditionId: `c-${partial.id}`,
    question: `q ${partial.id}`,
    category: partial.category ?? "politics",
    resolved: 1,
    volume: 1e6,
    createdTs: T0 - 3600,
    closedTs: T0 + 40 * 86400,
    points: partial.yes,
    noPoints: partial.no,
    barSec: 60,
  };
}

describe("complement protocol locks", () => {
  it("never reconstructs NO as 1-p — real NO 0.56 does not fire", () => {
    const s = market({
      id: "no-fake",
      yes: pts([
        [0, 0.45],
        [60, 0.45],
        [120, 0.45],
      ]),
      no: pts([
        [0, 0.56],
        [60, 0.56],
        [120, 0.56],
      ]),
    });
    const trades = extractComplement([s]);
    assert.equal(trades.length, 0);
  });

  it("fires only when the real NO token gaps, not 1-p of YES", () => {
    const s = market({
      id: "gap",
      yes: pts([
        [0, 0.45],
        [60, 0.4],
        [120, 0.4],
      ]),
      no: pts([
        [0, 0.55],
        [60, 0.4],
        [120, 0.4],
      ]),
    });
    const trades = extractComplement([s]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].yesMid, 0.4);
    assert.equal(trades[0].noMid, 0.4);
    assert.ok(trades[0].sameNet >= COMP_MIN_NET);
    const expectNet = complementNet(0.4, 0.4, trades[0].feeRate);
    assert.equal(Number(trades[0].sameNet.toFixed(8)), Number(expectNet.toFixed(8)));
  });

  it("empty NO leg yields no trade even if YES is cheap", () => {
    const s = market({
      id: "empty-no",
      yes: pts([
        [0, 0.2],
        [60, 0.2],
        [120, 0.2],
      ]),
      no: [],
    });
    delete s.noTokenId;
    const skipped: Record<string, number> = {};
    const trades = extractComplement([s], skipped);
    assert.equal(trades.length, 0);
    assert.ok((skipped.no_leg ?? 0) >= 1);
  });

  it("one first-qualifying minute per market", () => {
    const s = market({
      id: "once",
      yes: pts([
        [0, 0.5],
        [60, 0.4],
        [120, 0.35],
        [180, 0.35],
      ]),
      no: pts([
        [0, 0.5],
        [60, 0.4],
        [120, 0.35],
        [180, 0.35],
      ]),
    });
    const trades = extractComplement([s]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].t, T0 + 60);
  });

  it("skips locked 0/1 quotes", () => {
    const s = market({
      id: "locked",
      yes: pts([
        [0, 0.5],
        [60, 0.005],
        [120, 0.005],
      ]),
      no: pts([
        [0, 0.5],
        [60, 0.4],
        [120, 0.4],
      ]),
    });
    assert.equal(extractComplement([s]).length, 0);
  });

  it("does not use the same token as both legs", () => {
    const s = market({
      id: "same",
      yes: pts([
        [0, 0.4],
        [60, 0.4],
        [120, 0.4],
      ]),
      no: pts([
        [0, 0.4],
        [60, 0.4],
        [120, 0.4],
      ]),
      noToken: "same",
    });
    s.tokenId = "same";
    const skipped: Record<string, number> = {};
    assert.equal(extractComplement([s], skipped).length, 0);
    assert.ok((skipped.same_token ?? 0) >= 1);
  });
});

describe("60s delay vs same-minute", () => {
  it("delay PnL uses t+60 mids, not the signal mids", () => {
    const s = market({
      id: "delay",
      yes: pts([
        [0, 0.5],
        [60, 0.4],
        [120, 0.55],
      ]),
      no: pts([
        [0, 0.5],
        [60, 0.4],
        [120, 0.55],
      ]),
    });
    const [tr] = extractComplement([s]);
    assert.ok(tr);
    assert.equal(tr.t, T0 + 60);
    assert.equal(tr.delayT, T0 + 60 + COMP_DELAY_SEC);
    assert.equal(tr.delayYes, 0.55);
    assert.equal(tr.delayNo, 0.55);
    const expectDelay = complementNet(0.55, 0.55, tr.feeRate);
    assert.equal(Number(tr.delayNet?.toFixed(8)), Number(expectDelay.toFixed(8)));
    assert.ok(tr.sameNet > 0);
    assert.ok((tr.delayNet ?? 0) < 0);
  });

  it("flat tape carries the same mid to t+60", () => {
    const s = market({
      id: "flat",
      yes: pts([
        [0, 0.5],
        [60, 0.4],
        [600, 0.4],
      ]),
      no: pts([
        [0, 0.5],
        [60, 0.4],
        [600, 0.4],
      ]),
    });
    const [tr] = extractComplement([s]);
    assert.equal(tr.delayYes, 0.4);
    assert.equal(tr.delayNo, 0.4);
    assert.equal(Number(tr.delayNet?.toFixed(8)), Number(tr.sameNet.toFixed(8)));
  });
});

describe("crypto is theoretical-only", () => {
  it("does not mark a crypto gap as tradable", () => {
    const rows: BtSeries[] = [];
    for (let i = 0; i < 12; i++) {
      rows.push(
        market({
          id: `c${i}`,
          category: "crypto",
          yes: pts([
            [0, 0.5],
            [60 + i, 0.4],
            [120 + i, 0.4],
          ]),
          no: pts([
            [0, 0.5],
            [60 + i, 0.4],
            [120 + i, 0.4],
          ]),
        }),
      );
    }
    const report = runComplement(rows);
    assert.equal(report.cryptoN, 12);
    assert.equal(report.liveN, 0);
    assert.equal(report.tradable, false);
    assert.match(report.reason, /理论/);
  });
});

describe("monthly holes stay in the table", () => {
  it("fills calendar months between first and last signal", () => {
    const a = market({
      id: "sep",
      yes: pts([
        [0, 0.5],
        [60, 0.4],
        [120, 0.4],
      ]),
      no: pts([
        [0, 0.5],
        [60, 0.4],
        [120, 0.4],
      ]),
    });
    const later = T0 + 70 * 86400;
    const b: BtSeries = {
      ...market({
        id: "nov",
        yes: [
          { t: later, p: 0.5 },
          { t: later + 60, p: 0.4 },
          { t: later + 120, p: 0.4 },
        ],
        no: [
          { t: later, p: 0.5 },
          { t: later + 60, p: 0.4 },
          { t: later + 120, p: 0.4 },
        ],
      }),
      createdTs: later - 3600,
      closedTs: later + 30 * 86400,
    };
    const report = runComplement([a, b]);
    const keys = report.months.map((m) => m.month);
    const span = monthSpan(keys[0], keys[keys.length - 1]);
    assert.deepEqual(keys, span);
    assert.ok(report.months.some((m) => m.n === 0));
  });
});

describe("go / no-go", () => {
  function liveGap(id: string, t: number, delayWorse: boolean): BtSeries {
    const yes: PricePoint[] = [
      { t, p: 0.5 },
      { t: t + 60, p: 0.4 },
      { t: t + 120, p: delayWorse ? 0.58 : 0.4 },
    ];
    const no: PricePoint[] = [
      { t, p: 0.5 },
      { t: t + 60, p: 0.4 },
      { t: t + 120, p: delayWorse ? 0.58 : 0.4 },
    ];
    return {
      tokenId: id,
      noTokenId: `no-${id}`,
      conditionId: `c-${id}`,
      question: id,
      category: "politics",
      resolved: 1,
      volume: 1,
      createdTs: t - 3600,
      closedTs: t + 30 * 86400,
      points: yes,
      noPoints: no,
      barSec: 60,
    };
  }

  it("delay mean ≤ 0 is not tradable even if same-minute is positive", () => {
    const rows: BtSeries[] = [];
    const month = 30 * 86400;
    for (let i = 0; i < 12; i++) {
      rows.push(liveGap(`d${i}`, T0 + (i % 4) * month, true));
    }
    const report = runComplement(rows);
    assert.ok(report.liveSameMean > 0);
    assert.ok(report.liveDelayMean <= 0);
    assert.equal(report.tradable, false);
    assert.match(report.reason, /不存活|不可下单/);
  });

  it("does not claim tradable with fewer than 12 live trades", () => {
    const rows = [liveGap("only", T0, false)];
    const report = runComplement(rows);
    assert.equal(report.tradable, false);
    assert.ok(report.signalN >= 1);
  });
});

describe("types stay unit-PnL", () => {
  it("same-minute net equals 1 minus both taker costs", () => {
    const tr: CompTrade | undefined = extractComplement([
      market({
        id: "id",
        yes: pts([
          [0, 0.5],
          [60, 0.42],
          [120, 0.42],
        ]),
        no: pts([
          [0, 0.5],
          [60, 0.41],
          [120, 0.41],
        ]),
      }),
    ])[0];
    assert.ok(tr);
    const unit = 1 - takerCostPerShare(tr.yesMid, tr.feeRate) - takerCostPerShare(tr.noMid, tr.feeRate);
    assert.equal(Number(tr.sameNet.toFixed(8)), Number(unit.toFixed(8)));
  });
});

describe("merge is the other side of the same tape", () => {
  it("does not fire mint on a rich book, but merge does", () => {
    const s = market({
      id: "rich",
      yes: pts([
        [0, 0.5],
        [60, 0.55],
        [120, 0.55],
      ]),
      no: pts([
        [0, 0.5],
        [60, 0.55],
        [120, 0.55],
      ]),
    });
    assert.equal(extractComplement([s]).length, 0);
    const merge = extractMerge([s]);
    assert.equal(merge.length, 1);
    assert.equal(merge[0].yesMid, 0.55);
    assert.ok(merge[0].sameNet >= COMP_MIN_NET);
    const expectNet = mergeNet(0.55, 0.55, merge[0].feeRate);
    assert.equal(Number(merge[0].sameNet.toFixed(8)), Number(expectNet.toFixed(8)));
  });

  it("mint gap is not counted as merge", () => {
    const s = market({
      id: "cheap",
      yes: pts([
        [0, 0.5],
        [60, 0.4],
        [120, 0.4],
      ]),
      no: pts([
        [0, 0.5],
        [60, 0.4],
        [120, 0.4],
      ]),
    });
    assert.equal(extractComplement([s]).length, 1);
    assert.equal(extractMerge([s]).length, 0);
  });

  it("merge delay uses t+60 mids", () => {
    const s = market({
      id: "m-delay",
      yes: pts([
        [0, 0.5],
        [60, 0.55],
        [120, 0.4],
      ]),
      no: pts([
        [0, 0.5],
        [60, 0.55],
        [120, 0.4],
      ]),
    });
    const [tr] = extractMerge([s]);
    assert.ok(tr);
    assert.ok(tr.sameNet > 0);
    assert.ok((tr.delayNet ?? 0) < 0);
  });

  it("runComplement attaches a merge slice", () => {
    const rows = [
      market({
        id: "a",
        yes: pts([
          [0, 0.5],
          [60, 0.55],
          [120, 0.55],
        ]),
        no: pts([
          [0, 0.5],
          [60, 0.55],
          [120, 0.55],
        ]),
      }),
    ];
    const report = runComplement(rows);
    assert.equal(report.merge.kind, "merge");
    assert.equal(report.merge.signalN, 1);
    assert.equal(report.signalN, 0);
  });
});
