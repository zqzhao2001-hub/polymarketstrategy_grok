/**
 * Weather ladder on yesterday's station max (persistence).
 *
 * Locked a priori (paper.ts / weatherLadderKernel, not swept):
 *   forecast = previous local-day station max, known at midnight
 *   RMSE 2.7°F (= 1.5°C), band ±4°F (= ±2°C)
 *   max set cost 0.85 after taker fees
 *   interior buckets only (between / exact), never tails
 *   first aligned minute at local 08:00, size = 1 set
 *   delay tape = every leg 60s later
 *
 * Swept: nothing. Go / no-go is 60s-delay unit PnL, need 3 months including non-summer.
 */
import { erfApprox, feeRateOf, takerCostPerShare } from "./engine.ts";
import { isMinuteBars, monthKey, monthSpan, type BtSeries, type PricePoint } from "./backtest.ts";
import {
  parseWxBucket,
  seasonOf,
  zoneMidnightUnix,
  type WxBucket,
  type WxSeason,
} from "./weather-bt.ts";

export const LD_RMSE_F = 2.7;
export const LD_BAND_F = 4;
export const LD_MAX_COST = 0.85;
export const LD_DELAY_SEC = 60;
export const LD_OPEN_HOUR = 8;
export const LD_MIN_TRADES = 12;
export const LD_MIN_MONTHS = 3;
export const LD_STALE_SEC = 180;

export type LdTrade = {
  key: string;
  city: string;
  date: string;
  t: number;
  persist: number;
  settle: number;
  legs: number;
  cost: number;
  y: 0 | 1;
  unitPnl: number;
  delayCost: number | null;
  delayUnit: number | null;
};

export type LdMonthRow = {
  month: string;
  n: number;
  sameMean: number;
  delayMean: number;
  surviveN: number;
};

export type LdCityRow = {
  city: string;
  n: number;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
};

export type LdSeasonRow = {
  season: WxSeason;
  n: number;
  months: number;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
};

export type LadderReport = {
  protocol: {
    strategy: "weather-ladder";
    forecast: string;
    rmseF: number;
    bandF: number;
    maxCost: number;
    delaySec: number;
    tape: string;
    swept: string;
    locked: string[];
  };
  seriesN: number;
  persistN: number;
  eventN: number;
  tradeN: number;
  skipped: Record<string, number>;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
  worstMonth: number | null;
  worstMonthKey: string;
  months: LdMonthRow[];
  cities: LdCityRow[];
  seasons: LdSeasonRow[];
  tradable: boolean;
  reason: string;
};

function meanOf(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function lastAtOrBefore(points: PricePoint[], t: number): PricePoint | null {
  let lo = 0;
  let hi = points.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans >= 0 ? points[ans] : null;
}

type Leg = { series: BtSeries; bucket: WxBucket; yes: PricePoint[] };

function groupEvents(series: BtSeries[]): Map<string, Leg[]> {
  const map = new Map<string, Leg[]>();
  for (const s of series) {
    if (s.category !== "weather") continue;
    if (!s.wxCity || !s.wxDate) continue;
    const bucket = parseWxBucket(s.question);
    if (!bucket) continue;
    const yes = (s.points ?? []).filter((p) => Number.isFinite(p.t) && Number.isFinite(p.p) && p.p > 0 && p.p < 1);
    if (!isMinuteBars(yes, s.barSec) || yes.length < 2) continue;
    const key = `${s.wxCity}|${s.wxDate}`;
    const leg = { series: s, bucket, yes };
    const list = map.get(key);
    if (list) list.push(leg);
    else map.set(key, [leg]);
  }
  return map;
}

function settlementOf(legs: Leg[]): number | null {
  let mx = -Infinity;
  for (const l of legs) {
    for (const p of l.series.wxObs ?? []) {
      if (Number.isFinite(p.p)) mx = Math.max(mx, p.p);
    }
  }
  return Number.isFinite(mx) && mx > -Infinity ? mx : null;
}

function gaussianBandProb(mean: number, rmse: number, lo: number, hi: number): number {
  const s = Math.max(rmse, 0.4);
  const cdf = (x: number) => 0.5 * (1 + erfApprox((x - mean) / (s * Math.SQRT2)));
  return Math.max(0, Math.min(1, cdf(hi + 0.5) - cdf(lo - 0.5)));
}

export function extractLadder(series: BtSeries[], skipped?: Record<string, number>): LdTrade[] {
  const skip = skipped ?? {};
  const bump = (k: string) => {
    skip[k] = (skip[k] ?? 0) + 1;
  };
  const out: LdTrade[] = [];
  const fee = feeRateOf("weather");
  const events = groupEvents(series);

  for (const [key, legs] of events) {
    const city = legs[0].series.wxCity as string;
    const date = legs[0].series.wxDate as string;
    const tz = legs[0].series.wxTz || "UTC";
    const persist = legs.map((l) => l.series.wxPersistF).find((x) => Number.isFinite(x));
    if (persist == null) {
      bump("no_persist");
      continue;
    }
    const settle = settlementOf(legs);
    if (settle == null) {
      bump("no_obs");
      continue;
    }
    const interiors = legs.filter((l) => l.bucket.kind === "between" || l.bucket.kind === "exact");
    if (!interiors.length) {
      bump("no_interior");
      continue;
    }
    const midnight = zoneMidnightUnix(date, tz);
    const open = midnight + LD_OPEN_HOUR * 3600;
    const noon = midnight + 12 * 3600;
    const created = Math.max(...interiors.map((l) => l.series.createdTs));
    const start = Math.max(open, created + 60);
    let taken: LdTrade | null = null;
    for (let t0 = start; t0 <= noon && !taken; t0 += 60) {
      const priced = interiors.map((l) => ({ l, px: lastAtOrBefore(l.yes, t0) }));
      if (priced.some((x) => !x.px || t0 - x.px.t > LD_STALE_SEC)) continue;
      const lo = persist - LD_BAND_F;
      const hi = persist + LD_BAND_F;
      const fills = priced.filter((x) => {
        const mid = (x.l.bucket.lo + x.l.bucket.hi) / 2;
        return mid >= lo && mid <= hi;
      });
      if (!fills.length) continue;
      const cost = fills.reduce((a, x) => a + takerCostPerShare(x.px!.p, fee), 0);
      if (cost > LD_MAX_COST) continue;
      const qHit = gaussianBandProb(persist, LD_RMSE_F, lo, hi);
      if (qHit - cost <= 0) continue;
      const y: 0 | 1 = fills.some((x) => settle >= x.l.bucket.lo && settle <= x.l.bucket.hi) ? 1 : 0;
      const delayT = t0 + LD_DELAY_SEC;
      const delayFills = fills.map((x) => lastAtOrBefore(x.l.yes, delayT));
      const delayOk = delayFills.every((p) => p && delayT - p.t <= LD_STALE_SEC);
      const delayCost = delayOk ? delayFills.reduce((a, p) => a + takerCostPerShare(p!.p, fee), 0) : null;
      taken = {
        key,
        city,
        date,
        t: t0,
        persist,
        settle,
        legs: fills.length,
        cost,
        y,
        unitPnl: y - cost,
        delayCost,
        delayUnit: delayCost == null ? null : y - delayCost,
      };
    }
    if (!taken) {
      bump("no_fill");
      continue;
    }
    out.push(taken);
  }
  return out;
}

export function runLadder(series: BtSeries[]): LadderReport {
  const skipped: Record<string, number> = {};
  const weather = series.filter((s) => s.category === "weather");
  const persistN = weather.filter((s) => Number.isFinite(s.wxPersistF)).length;
  const events = groupEvents(weather).size;
  const trades = extractLadder(weather, skipped);
  const delayUnits = trades.map((t) => t.delayUnit).filter((x): x is number => x != null);
  const sameMean = meanOf(trades.map((t) => t.unitPnl));
  const delayMean = meanOf(delayUnits);
  const surviveRate = delayUnits.length ? delayUnits.filter((x) => x > 0).length / delayUnits.length : 0;

  const monthMap = new Map<string, LdTrade[]>();
  for (const t of trades) {
    const k = monthKey(t.t);
    const list = monthMap.get(k);
    if (list) list.push(t);
    else monthMap.set(k, [t]);
  }
  const keys = trades.length
    ? monthSpan(
        [...monthMap.keys()].sort()[0],
        [...monthMap.keys()].sort().at(-1) as string,
      )
    : [];
  const months: LdMonthRow[] = keys.map((month) => {
    const rows = monthMap.get(month) ?? [];
    const d = rows.map((r) => r.delayUnit).filter((x): x is number => x != null);
    return {
      month,
      n: rows.length,
      sameMean: meanOf(rows.map((r) => r.unitPnl)),
      delayMean: meanOf(d),
      surviveN: d.filter((x) => x > 0).length,
    };
  });
  const active = months.filter((m) => m.n > 0);
  const worst = active.length
    ? active.reduce((a, b) => (b.delayMean < a.delayMean ? b : a))
    : null;

  const cityMap = new Map<string, LdTrade[]>();
  for (const t of trades) {
    const list = cityMap.get(t.city);
    if (list) list.push(t);
    else cityMap.set(t.city, [t]);
  }
  const cities: LdCityRow[] = [...cityMap.entries()].map(([city, rows]) => {
    const d = rows.map((r) => r.delayUnit).filter((x): x is number => x != null);
    return {
      city,
      n: rows.length,
      sameMean: meanOf(rows.map((r) => r.unitPnl)),
      delayMean: meanOf(d),
      surviveRate: d.length ? d.filter((x) => x > 0).length / d.length : 0,
    };
  });

  const seasons: LdSeasonRow[] = (["DJF", "MAM", "JJA", "SON"] as WxSeason[]).map((season) => {
    const rows = trades.filter((t) => seasonOf(monthKey(t.t)) === season);
    const d = rows.map((r) => r.delayUnit).filter((x): x is number => x != null);
    const monthSet = new Set(rows.map((r) => monthKey(r.t)));
    return {
      season,
      n: rows.length,
      months: monthSet.size,
      sameMean: meanOf(rows.map((r) => r.unitPnl)),
      delayMean: meanOf(d),
      surviveRate: d.length ? d.filter((x) => x > 0).length / d.length : 0,
    };
  });
  const nonSummerMonths = active.filter((m) => seasonOf(m.month) !== "JJA").length;

  const tradable =
    trades.length >= LD_MIN_TRADES &&
    active.length >= LD_MIN_MONTHS &&
    delayMean > 0 &&
    nonSummerMonths >= 1;

  let reason: string;
  if (persistN < 4) {
    reason = "还没有昨日最高温。先补预报，不要用当日观测。";
  } else if (trades.length < LD_MIN_TRADES) {
    reason = `阶梯 ${trades.length} 笔，不足 ${LD_MIN_TRADES}。预报带内要有内档，费后成本 ≤ $0.85。`;
  } else if (active.length < LD_MIN_MONTHS) {
    reason = `有成交月 ${active.length}，不足 ${LD_MIN_MONTHS}。`;
  } else if (nonSummerMonths < 1) {
    reason = `60 秒后等权 ${formatCents(delayMean)}，但成交月全在夏季。`;
  } else if (delayMean <= 0) {
    reason = `60 秒后等权 ${formatCents(delayMean)}。持久化预报没有费后边。`;
  } else {
    reason = `观察 ${formatCents(delayMean)}，${active.length} 个月，${trades.length} 笔。规模 1 套，不是 Kelly。昨日最高不是 GFS。`;
  }
  return {
    protocol: {
      strategy: "weather-ladder",
      forecast: "yesterday station max",
      rmseF: LD_RMSE_F,
      bandF: LD_BAND_F,
      maxCost: LD_MAX_COST,
      delaySec: LD_DELAY_SEC,
      tape: "1 分钟中间价 + 昨日站最高",
      swept: "nothing",
      locked: [
        "预报 = 昨日站最高，不用当日观测",
        "RMSE 2.7°F，带宽 ±4°F",
        "只买内档集合，不是 n 笔独立 YES",
        "费后成本 ≤ $0.85，规模 1 套",
        "本地 08:00–12:00 第一根对齐分钟，延迟 60s",
      ],
    },
    seriesN: weather.length,
    persistN,
    eventN: events,
    tradeN: trades.length,
    skipped,
    sameMean,
    delayMean,
    surviveRate,
    worstMonth: worst?.delayMean ?? null,
    worstMonthKey: worst?.month ?? "",
    months,
    cities,
    seasons,
    tradable,
    reason,
  };
}

function formatCents(n: number): string {
  const sign = n > 0 ? "+" : "";
  return `${sign}${(n * 100).toFixed(1)}¢`;
}
