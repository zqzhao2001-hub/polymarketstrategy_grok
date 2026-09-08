import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { archiveHours, rollupPmxtMonth } from "./pmxt-month.ts";

describe("pmxt month rollup", () => {
  it("counts 217 archive hours through Aug 10 00:00", () => {
    assert.equal(archiveHours().length, 217);
    assert.equal(archiveHours().at(-1), "2026-08-10T00");
  });

  it("marks decoded hours done and later days none", () => {
    const p = rollupPmxtMonth(
      [
        {
          hour: "2026-08-01T00",
          pairN: 10,
          maker1ms: 0.1,
          maker60: 0.08,
          taker60: -0.1,
          bytes: 1,
          skip: null,
        },
      ],
      true,
    );
    assert.equal(p.doneHours, 1);
    assert.equal(p.pendingHours, 216);
    assert.equal(p.running, true);
    assert.equal(p.cells.find((c) => c.hour === "2026-08-01T00")?.state, "done");
    assert.equal(p.cells.find((c) => c.hour === "2026-08-20T12")?.state, "none");
  });

  it("marks killed hours as fail", () => {
    const boom = rollupPmxtMonth(
      [{ hour: "2026-08-01T01", pairN: 0, bytes: 1, skip: "" }],
      false,
    );
    assert.equal(boom.cells.find((c) => c.hour === "2026-08-01T01")?.state, "fail");
    assert.equal(boom.skipHours, 1);
  });
});
