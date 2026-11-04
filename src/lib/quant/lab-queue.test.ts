import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LAB_QUEUE } from "./lab-queue.ts";

describe("lab queue", () => {
  it("lists copy, news, maker fills and in-play as their own rows", () => {
    const ids = LAB_QUEUE.map((r) => r.id);
    for (const id of ["copy-delay", "news-alpha", "maker-fills", "soccer-inplay", "kalshi-xarb"]) {
      assert.ok(ids.includes(id), id);
    }
    assert.equal(LAB_QUEUE.find((r) => r.id === "copy-delay")?.status, "tested");
    assert.equal(LAB_QUEUE.find((r) => r.id === "news-alpha")?.status, "tested");
    assert.equal(LAB_QUEUE.find((r) => r.id === "maker-fills")?.status, "tested");
    assert.equal(LAB_QUEUE.find((r) => r.id === "soccer-inplay")?.status, "tested");
    assert.equal(LAB_QUEUE.find((r) => r.id === "sports-devig")?.status, "blocked");
    assert.equal(LAB_QUEUE.find((r) => r.id === "crypto-momentum")?.status, "blocked");
    assert.equal(LAB_QUEUE.find((r) => r.id === "weather-precip")?.status, "next");
    assert.equal(LAB_QUEUE.find((r) => r.id === "weather-ensemble")?.status, "blocked");
  });
});
