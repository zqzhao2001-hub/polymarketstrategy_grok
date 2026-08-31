import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { familiesFromBoard } from "./bt-viz.ts";
import { emptyPmxtReport } from "./pmxt.ts";

describe("bt-viz", () => {
  it("skips empty board", () => {
    assert.equal(familiesFromBoard({}).length, 0);
  });

  it("maps a PMXT hour into the overview", () => {
    const px = emptyPmxtReport("x");
    px.pairN = 12;
    px.makerSameMean = 0.002;
    px.makerDelayMean = 0.003;
    px.makerSurvive = 1;
    px.sampleHour = "2026-02-21T16";
    const rows = familiesFromBoard({ pmxt: px });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].verdict, "thin");
    assert.equal(rows[0].n, 12);
  });
});
