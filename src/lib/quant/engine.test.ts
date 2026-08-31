import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  complementNet,
  convertNet,
  feePerShare,
  implicationNet,
  kellyBuyYesAfterFee,
  mergeNet,
  negRiskSetNet,
  planComplementTaker,
  takerCostPerShare,
  walkAsks,
} from "./engine.ts";

describe("fees and kelly", () => {
  it("crypto peak fee is 1.75c per share at 50c", () => {
    assert.equal(Number(feePerShare(0.5, 0.07).toFixed(6)), 0.0175);
  });

  it("kelly after fee uses cost c = p + fee", () => {
    const p = 0.4;
    const q = 0.55;
    const r = 0.05;
    const c = takerCostPerShare(p, r);
    const f = kellyBuyYesAfterFee(q, p, r);
    assert.ok(c > p);
    assert.equal(Number(f.toFixed(8)), Number(((q - c) / (1 - c)).toFixed(8)));
  });

  it("complement net is gap minus both taker fees", () => {
    const net = complementNet(0.48, 0.48, 0.07);
    const fees = 2 * 0.07 * 0.48 * 0.52;
    assert.equal(Number(net.toFixed(8)), Number((0.04 - fees).toFixed(8)));
  });
});

describe("walkAsks FOK/FAK", () => {
  const book = [
    { px: 0.4, sz: 10 },
    { px: 0.41, sz: 10 },
  ];
  it("FOK rejects if depthFrac cannot fill", () => {
    const r = walkAsks(book, 20, 0.05, "FOK", 0.2);
    assert.equal(r.ok, false);
  });
  it("FAK keeps a partial", () => {
    const r = walkAsks(book, 20, 0.05, "FAK", 0.2);
    assert.equal(r.ok, true);
    assert.equal(r.filled, 4);
  });
});

describe("planComplementTaker", () => {
  it("sizes by depth not Kelly", () => {
    const p = planComplementTaker({
      yesAsk: 0.4,
      noAsk: 0.4,
      yesDepth: 80,
      noDepth: 50,
      feeRate: 0.04,
      minNet: 0.01,
      sharesCap: 20,
      depthFrac: 0.2,
    });
    assert.equal(p.sizing, "min_depth_not_kelly");
    assert.equal(p.size, 10);
    assert.equal(p.rejectReason, null);
  });
});

describe("arb identities", () => {
  it("merge is bids minus 1 minus fees", () => {
    const net = mergeNet(0.52, 0.52, 0.04);
    const fees = 2 * 0.04 * 0.52 * 0.48;
    assert.equal(Number(net.toFixed(8)), Number((0.04 - fees).toFixed(8)));
  });

  it("implication payoff bound is 1 minus two asks minus fees", () => {
    const net = implicationNet(0.4, 0.5, 0.04);
    const fees = feePerShare(0.4, 0.04) + feePerShare(0.5, 0.04);
    assert.equal(Number(net.toFixed(8)), Number((0.1 - fees).toFixed(8)));
  });

  it("convert uses other YES bids, not 1-p", () => {
    const net = convertNet(0.3, [0.2, 0.25, 0.2], 0.04);
    const proceeds = 0.65;
    const fees =
      feePerShare(0.3, 0.04) + [0.2, 0.25, 0.2].reduce((a, p) => a + feePerShare(p, 0.04), 0);
    assert.equal(Number(net.toFixed(8)), Number((proceeds - 0.3 - fees).toFixed(8)));
  });

  it("negRisk set net matches 1 - sum - fees", () => {
    const asks = [0.31, 0.29, 0.3];
    const net = negRiskSetNet(asks, 0.04);
    const fees = asks.reduce((a, p) => a + feePerShare(p, 0.04), 0);
    assert.equal(Number(net.toFixed(8)), Number((1 - 0.9 - fees).toFixed(8)));
  });
});
