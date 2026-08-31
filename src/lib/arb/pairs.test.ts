import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { implicationPairs, monotoneThreshold, priceDeciles } from "./pairs.ts";

describe("monotoneThreshold", () => {
  it("parses Bitcoin reach dollars", () => {
    const t = monotoneThreshold("Will Bitcoin reach $100,000 in August?");
    assert.ok(t);
    assert.equal(t.n, 100000);
    assert.ok(t.stem.includes("bitcoin"));
  });
  it("ignores exclusive temperature buckets", () => {
    assert.equal(
      monotoneThreshold("Will the highest temperature in Toronto be 23°C on August 28?"),
      null,
    );
  });
});

describe("implicationPairs", () => {
  it("pairs higher reach as A implying lower B", () => {
    const pairs = implicationPairs([
      { event_id: "1", question: "Will Bitcoin reach $100,000 in August?", neg_risk: false },
      { event_id: "1", question: "Will Bitcoin reach $85,000 in August?", neg_risk: false },
    ]);
    assert.equal(pairs.length, 1);
    assert.equal(pairs[0].aN, 100000);
    assert.equal(pairs[0].bN, 85000);
  });
  it("skips NegRisk exclusives", () => {
    const pairs = implicationPairs([
      { event_id: "fed", question: "Will the Fed decrease 50+ bps?", neg_risk: true },
      { event_id: "fed", question: "Will the Fed decrease 25 bps?", neg_risk: true },
    ]);
    assert.equal(pairs.length, 0);
  });
});

describe("priceDeciles", () => {
  it("counts a coin-flip into the 0.5 bin", () => {
    const bins = priceDeciles([0.04, 0.51, 0.52, 0.97]);
    assert.equal(bins[0].n, 1);
    assert.equal(bins[5].n, 2);
    assert.equal(bins[9].n, 1);
  });
});
