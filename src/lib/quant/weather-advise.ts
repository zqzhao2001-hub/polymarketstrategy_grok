import { feeRateOf, netEdgeBuyNo } from "@/lib/quant/engine";
import {
  nowcastLockKernel,
  weatherLadderKernel,
  type KernelSignal,
} from "@/lib/quant/kernels";

export type ParsedBucket = {
  marketId: string;
  question: string;
  yes: number;
  liquidity: number;
  lo: number;
  hi: number;
  center: number;
  kind: "exact" | "or_below" | "or_above";
};

export type Advice = {
  kind: "nowcast" | "ladder" | "dead_bucket" | "complement_warn";
  action: KernelSignal["action"];
  reason: string;
  edge: number;
  sizeHint: number;
  marketIds: string[];
};

export function parseTempBucket(question: string): {
  lo: number;
  hi: number;
  center: number;
  kind: "exact" | "or_below" | "or_above";
} | null {
  const higher = question.match(/(\d+)\s*°\s*C or higher/i);
  if (higher) {
    const t = Number(higher[1]);
    return { lo: t, hi: t + 15, center: t, kind: "or_above" };
  }
  const below = question.match(/(\d+)\s*°\s*C or below/i);
  if (below) {
    const t = Number(below[1]);
    return { lo: t - 15, hi: t, center: t, kind: "or_below" };
  }
  const exact = question.match(/be (\d+)\s*°\s*C/i);
  if (exact) {
    const t = Number(exact[1]);
    return { lo: t, hi: t, center: t, kind: "exact" };
  }
  return null;
}

export function hoursUntil(endDate: string): number {
  const t = Date.parse(endDate);
  if (!Number.isFinite(t)) return 12;
  return Math.max(0, (t - Date.now()) / 3_600_000);
}

export function adviseWeather(input: {
  buckets: Array<{ marketId: string; question: string; yes: number; liquidity: number }>;
  forecastHigh: number | null;
  currentTemp: number | null;
  hoursLeft: number;
  yesSum: number;
}): { parsed: ParsedBucket[]; advice: Advice[] } {
  const parsed: ParsedBucket[] = [];
  for (const b of input.buckets) {
    const t = parseTempBucket(b.question);
    if (!t) continue;
    parsed.push({ ...b, ...t });
  }
  const advice: Advice[] = [];

  if (input.yesSum > 0 && input.yesSum < 0.97) {
    advice.push({
      kind: "complement_warn",
      action: "skip",
      reason: `YES 合计 ${input.yesSum.toFixed(2)}，可能是档位不同步，不当成 taker 互补`,
      edge: 1 - input.yesSum,
      sizeHint: 0,
      marketIds: [],
    });
  }

  if (input.currentTemp != null) {
    for (const b of parsed) {
      if (b.hi < input.currentTemp - 0.15) {
        const noEdge = netEdgeBuyNo(0.01, b.yes, feeRateOf("weather"));
        if (b.yes > 0.04 && noEdge > 0.03) {
          advice.push({
            kind: "dead_bucket",
            action: "buy_no",
            reason: `观测 ${input.currentTemp.toFixed(1)}° 已超过 ${b.hi}°，该档 YES 应近 0`,
            edge: noEdge,
            sizeHint: Math.max(5, Math.min(40, Math.floor(b.liquidity * 0.02))),
            marketIds: [b.marketId],
          });
        }
      }
      if (b.kind === "or_above" && input.currentTemp >= b.lo) {
        const sig = nowcastLockKernel({
          observedHigh: input.currentTemp,
          threshold: b.lo,
          yes: b.yes,
          hoursLeft: input.hoursLeft,
        });
        if (sig.action !== "skip") {
          advice.push({
            kind: "nowcast",
            action: sig.action,
            reason: sig.reason,
            edge: sig.edge,
            sizeHint: Math.max(5, Math.floor(sig.sizeHint)),
            marketIds: [b.marketId],
          });
        }
      }
    }
  }

  if (input.forecastHigh != null && parsed.length) {
    const sig = weatherLadderKernel({
      buckets: parsed.map((b) => ({
        id: b.marketId,
        temp: b.center,
        yes: b.yes,
        liq: b.liquidity,
      })),
      forecastHigh: input.forecastHigh,
      rmse: 1.5,
      maxCost: 0.85,
      band: 2,
    });
    if (sig.action === "buy_set" && sig.legs?.length) {
      advice.push({
        kind: "ladder",
        action: "buy_set",
        reason: sig.reason,
        edge: sig.edge,
        sizeHint: Math.max(5, Math.floor(sig.sizeHint)),
        marketIds: sig.legs.map((l) => l.id),
      });
    }
  }

  advice.sort((a, b) => b.edge - a.edge);
  return { parsed, advice };
}

export function labelBucket(
  yes: number,
  advice: Advice[],
  marketId: string,
): string {
  const hit = advice.find((a) => a.marketIds.includes(marketId) && a.action !== "skip");
  if (hit?.kind === "nowcast") return "锁仓";
  if (hit?.kind === "dead_bucket") return "已死档";
  if (hit?.kind === "ladder") return "阶梯集合";
  if (yes >= 0.85) return "观察";
  return "无内核边";
}
