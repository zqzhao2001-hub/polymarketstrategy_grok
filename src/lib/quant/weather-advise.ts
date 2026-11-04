import { feeRateOf, netEdgeBuyNo } from "@/lib/quant/engine";
import {
  nowcastLockKernel,
  oracleMispriceKernel,
  weatherLadderKernel,
  type KernelSignal,
} from "@/lib/quant/kernels";
import { cToWholeF } from "@/lib/quant/weather-bt";
import { parseClimateBucket, WX_DEFAULT_RMSE_F } from "@/lib/quant/weather-climate";

export type ParsedBucket = {
  marketId: string;
  question: string;
  yes: number;
  liquidity: number;
  lo: number;
  hi: number;
  center: number;
  kind: "exact" | "or_below" | "or_above" | "between" | "rain_yes";
  axis: "temp" | "precip";
};

export type Advice = {
  kind: "nowcast" | "ladder" | "dead_bucket" | "complement_warn" | "oracle";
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
  const t = parseClimateBucket(question);
  if (!t || t.axis !== "temp") return null;
  if (t.kind === "between" || t.kind === "rain_yes") return null;
  return { lo: t.lo, hi: t.hi, center: (t.lo + t.hi) / 2, kind: t.kind };
}

export function hoursUntil(endDate: string): number {
  const t = Date.parse(endDate);
  if (!Number.isFinite(t)) return 12;
  return Math.max(0, (t - Date.now()) / 3_600_000);
}

/** METAR / Open-Meteo are °C. Polymarket NYC/CHI buckets are whole °F. */
export function toWholeF(celsius: number | null): number | null {
  if (celsius == null || !Number.isFinite(celsius)) return null;
  return cToWholeF(celsius);
}

export function adviseWeather(input: {
  buckets: Array<{ marketId: string; question: string; yes: number; liquidity: number }>;
  forecastHigh: number | null;
  currentTemp: number | null;
  hoursLeft: number;
  yesSum: number;
  /** Pass true if live scan has a NO quote. Default true. */
  hasNo?: boolean;
  /** Yesterday station max °C, if known. Enables consensus with the live forecast. */
  persistHigh?: number | null;
  wetProb?: number | null;
}): { parsed: ParsedBucket[]; advice: Advice[] } {
  const parsed: ParsedBucket[] = [];
  for (const b of input.buckets) {
    const t = parseClimateBucket(b.question);
    if (!t) continue;
    parsed.push({
      ...b,
      lo: t.lo,
      hi: t.hi,
      center: (t.lo + t.hi) / 2,
      kind: t.kind,
      axis: t.axis,
    });
  }
  const advice: Advice[] = [];
  const observedF = toWholeF(input.currentTemp);
  const forecastF = toWholeF(input.forecastHigh);
  const persistF = toWholeF(input.persistHigh ?? null);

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

  if (observedF != null) {
    for (const b of parsed) {
      if (b.axis !== "temp") continue;
      if (b.hi < observedF - 0.15) {
        const noEdge = netEdgeBuyNo(0.01, b.yes, feeRateOf("weather"));
        if (b.yes > 0.04 && noEdge > 0.03) {
          advice.push({
            kind: "dead_bucket",
            action: "buy_no",
            reason: `观测 ${observedF}°F 已超过 ${b.hi}°F，该档 YES 应近 0`,
            edge: noEdge,
            sizeHint: Math.max(5, Math.min(40, Math.floor(b.liquidity * 0.02))),
            marketIds: [b.marketId],
          });
        }
      }
      if (b.kind === "or_above" && observedF >= b.lo) {
        const sig = nowcastLockKernel({
          observedHigh: observedF,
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

  const lockedIds = new Set(
    advice.filter((a) => a.kind === "nowcast" || a.kind === "dead_bucket").flatMap((a) => a.marketIds),
  );

  if (forecastF != null && parsed.some((b) => b.axis === "temp")) {
    const temp = parsed.filter((b) => b.axis === "temp");
    const sig = weatherLadderKernel({
      buckets: temp.map((b) => ({
        id: b.marketId,
        temp: b.center,
        yes: b.yes,
        liq: b.liquidity,
      })),
      forecastHigh: forecastF,
      rmse: WX_DEFAULT_RMSE_F,
      maxCost: 0.85,
      band: 4,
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
    for (const b of temp) {
      if (lockedIds.has(b.marketId)) continue;
      const mis = oracleMispriceKernel({
        forecast: forecastF,
        otherForecast: persistF ?? undefined,
        rmse: WX_DEFAULT_RMSE_F,
        question: b.question,
        yes: b.yes,
        hasNo: input.hasNo !== false,
        minEdge: 0.03,
        wetProb: input.wetProb ?? undefined,
      });
      if (mis.action !== "skip") {
        advice.push({
          kind: "oracle",
          action: mis.action,
          reason: mis.reason,
          edge: mis.edge,
          sizeHint: Math.max(5, Math.floor(mis.sizeHint)),
          marketIds: [b.marketId],
        });
      }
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
  if (hit?.kind === "oracle") return "预报偏差";
  if (yes >= 0.85) return "观察";
  return "无内核边";
}
