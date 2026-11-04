import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeVizDoc, vizFromFamily, vizFromHourLog } from "./viz-doc.ts";
import { vizWeatherReport, vizWxDesk } from "./weather-viz.ts";
import { parsePmxtMonth, titleForMonth } from "./viz-sources.ts";

describe("viz docs", () => {
  it("builds a month grid from hour logs without UI code", () => {
    const doc = vizFromHourLog(
      "pmxt-aug-2026",
      "8 月",
      [
        {
          hour: "2026-08-01T00",
          pairN: 10,
          maker1ms: 0.1,
          maker60: 0.08,
          taker60: -0.1,
        },
      ],
      { archiveLast: "2026-08-10T00" },
    );
    assert.equal(doc.progress?.total, 217);
    assert.equal(doc.progress?.done, 1);
    assert.equal(doc.grid?.cells.find((c) => c.title === "2026-08-01T00")?.state, "pos");
    assert.equal(doc.grid?.cells.find((c) => c.title === "2026-08-20T00")?.state, "none");
    assert.ok(doc.series?.[0].lines.some((l) => l.key === "Maker60"));
  });

  it("adds merge lines when the hour log has merge60", () => {
    const doc = vizFromHourLog("pmxt-2026-08", "8 月", [
      {
        hour: "2026-08-01T00",
        pairN: 10,
        maker60: 0.09,
        merge60: 0.02,
        taker60: -0.1,
      },
    ]);
    assert.ok(doc.series?.[0].lines.some((l) => l.key === "Merge60"));
    assert.ok(doc.kpis.some((k) => k.label === "Merge 60s"));
  });

  it("rejects a raw object that is not a viz doc", () => {
    assert.equal(normalizeVizDoc({ title: "x" }), null);
    const ok = normalizeVizDoc({ id: "a", title: "A", kpis: [] });
    assert.equal(ok?.id, "a");
  });

  it("maps a family row into the same document shape", () => {
    const doc = vizFromFamily({
      id: "longshot",
      name: "热门长尾",
      family: "校准",
      n: 3,
      nLabel: "笔",
      same: 0.01,
      delay: -0.02,
      delayLabel: "滚动",
      verdict: "falsified",
      note: "no edge",
      months: [{ month: "2026-05", delay: -0.02, same: 0.01, n: 3 }],
    });
    assert.equal(doc.id, "family-longshot");
    assert.equal(doc.series?.[0].points.length, 1);
  });

  it("reads month from either iso or named log files", () => {
    assert.equal(parsePmxtMonth("pmxt-2026-09.jsonl"), "2026-09");
    assert.equal(parsePmxtMonth("pmxt-aug-2026"), "2026-08");
    assert.equal(titleForMonth("2026-09"), "9 月整月 L2");
  });

  it("renders a weather report without a dedicated React panel", () => {
    const doc = vizWeatherReport({
      id: "weather-oracle",
      title: "天气预报偏差",
      note: "test",
      tradeN: 4,
      sameMean: 0.02,
      delayMean: 0.01,
      surviveRate: 0.5,
      tradable: false,
      months: [{ month: "2026-08", n: 4, sameMean: 0.02, delayMean: 0.01 }],
    });
    assert.equal(doc.id, "weather-oracle");
    assert.equal(doc.kpis[0].value, "4");
    assert.equal(vizWxDesk().table?.rows.length, 6);
  });
});
