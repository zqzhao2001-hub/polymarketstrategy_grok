import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hourUrl, parseBookPayload } from "./pmxt.ts";

describe("pmxt", () => {
  it("builds v1/v2 hour urls", () => {
    assert.equal(
      hourUrl("v1", "2026-02-21T16"),
      "https://r2.pmxt.dev/polymarket_orderbook_2026-02-21T16.parquet",
    );
    assert.ok(hourUrl("v2", "2026-08-01T00").includes("r2v2"));
  });

  it("reads best bid/ask from a book_snapshot payload", () => {
    const snap = parseBookPayload(
      JSON.stringify({
        update_type: "book_snapshot",
        market_id: "0xabc",
        token_id: "123",
        side: "NO",
        best_bid: "0.999",
        best_ask: null,
        timestamp: 1771692341.38,
      }),
    );
    assert.equal(snap?.tokenId, "123");
    assert.equal(snap?.side, "NO");
    assert.equal(snap?.bid, 0.999);
    assert.equal(snap?.ask, null);
  });
});
