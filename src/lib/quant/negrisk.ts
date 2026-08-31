/**
 * NegRisk complete-set backtest on weather daily max buckets.
 *
 * Locked a priori (not swept):
 *   a set is one city × local date with both tails and no °F/°C gap
 *   min net after taker fees = 0.002
 *   first qualifying minute, size = 1 complete set
 *   delay tape = every leg 60s later
 *   incomplete sets are skipped — the missing bucket might be the winner
 *
 * Swept: nothing. Go / no-go is 60s-delay mean on complete sets only.
 */
import { feeRateOf, negRiskSetNet, takerCostPerShare } from "./engine.ts";
import { isMinuteBars, monthKey, monthSpan, type BtSeries, type PricePoint } from "./backtest.ts";
import { parseWxBucket, type WxBucket } from "./weather-bt.ts";

export const NR_MIN_NET = 0.002;
export const NR_DELAY_SEC = 60;
export const NR_MIN_LEGS = 5;
export const NR_STALE_SEC = 180;
export const NR_MIN_TRADES = 8;
export const NR_MIN_MONTHS = 3;

export type NrTrade = {
  key: string;
  city: string;
  date: string;
  t: number;
  legs: number;
  cost: number;
  sameNet: number;
  delayT: number;
  delayCost: number | null;
  delayNet: number | null;
};

export type NrMonthRow = {
  month: string;
  n: number;
  sameMean: number;
  delayMean: number;
  surviveN: number;
};

export type NrCityRow = {
  city: string;
  n: number;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
};

export type NegRiskReport = {
  protocol: {
    strategy: "negrisk-weather";
    minNet: number;
    delaySec: number;
    tape: string;
    swept: string;
    locked: string[];
  };
  seriesN: number;
  eventN: number;
  completeN: number;
  tradeN: number;
  skipped: Record<string, number>;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
  worstMonth: number | null;
  worstMonthKey: string;
  months: NrMonthRow[];
  cities: NrCityRow[];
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

export function coversBuckets(buckets: WxBucket[]): boolean {
  if (buckets.length < NR_MIN_LEGS) return false;
  if (!buckets.some((b) => b.kind === "or_below")) return false;
  if (!buckets.some((b) => b.kind === "or_above")) return false;
  const sorted = [...buckets].sort((a, b) => a.lo - b.lo || a.hi - b.hi);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].lo > sorted[i - 1].hi + 1) return false;
  }
  return true;
}

type Leg = { series: BtSeries; bucket: WxBucket; yes: PricePoint[] };

function groupEvents(series: BtSeries[]): Map<string, Leg[]> {
  const map = new Map<string, Leg[]>();
  for (const s of series) {
    if (s.category !== "weather") continue;
    const city = s.wxCity;
    const date = s.wxDate;
    if (!city || !date) continue;
    const bucket = parseWxBucket(s.question);
    if (!bucket) continue;
    const yes = (s.points ?? []).filter((p) => Number.isFinite(p.t) && Number.isFinite(p.p));
    if (!isMinuteBars(yes, s.barSec) || yes.length < 2) continue;
    const key = `${city}|${date}`;
    const list = map.get(key);
    const leg = { series: s, bucket, yes };
    if (list) list.push(leg);
    else map.set(key, [leg]);
  }
  return map;
}

export function extractNegRisk(series: BtSeries[], skipped?: Record<string, number>): NrTrade[] {
  const skip = skipped ?? {};
  const bump = (k: string) => {
    skip[k] = (skip[k] ?? 0) + 1;
  };
  const out: NrTrade[] = [];
  const events = groupEvents(series);
  for (const [key, legs] of events) {
    const buckets = legs.map((l) => l.bucket);
    if (!coversBuckets(buckets)) {
      bump("incomplete");
      continue;
    }
    const winners = legs.filter((l) => l.series.resolved === 1);
    if (winners.length !== 1) {
      bump("bad_resolve");
      continue;
    }
    const fee = feeRateOf("weather");
    const times = new Set<number>();
    for (const l of legs) for (const p of l.yes) times.add(p.t);
    const sorted = [...times].sort((a, b) => a - b);
    const firsts = new Set(legs.map((l) => l.yes[0].t));
    let hit: NrTrade | null = null;
    for (const t of sorted) {
      if (firsts.has(t)) continue;
      const snaps: PricePoint[] = [];
      let stale = false;
      for (const l of legs) {
        const px = lastAtOrBefore(l.yes, t);
        if (!px || t - px.t > NR_STALE_SEC) {
          stale = true;
          break;
        }
        if (px.p <= 0.01 || px.p >= 0.99) {
          stale = true;
          break;
        }
        snaps.push(px);
      }
      if (stale || snaps.length !== legs.length) continue;
      const asks = snaps.map((p) => p.p);
      const same = negRiskSetNet(asks, fee);
      if (same < NR_MIN_NET) continue;
      const delayT = t + NR_DELAY_SEC;
      const delaySnaps: PricePoint[] = [];
      let delayOk = true;
      for (const l of legs) {
        const px = lastAtOrBefore(l.yes, delayT);
        if (!px || delayT - px.t > NR_STALE_SEC || px.p <= 0.01 || px.p >= 0.99) {
          delayOk = false;
          break;
        }
        delaySnaps.push(px);
      }
      const delayNet = delayOk ? negRiskSetNet(delaySnaps.map((p) => p.p), fee) : null;
      const delayCost =
        delayOk ? delaySnaps.reduce((a, p) => a + takerCostPerShare(p.p, fee), 0) : null;
      const [city, date] = key.split("|");
      hit = {
        key,
        city,
        date,
        t,
        legs: legs.length,
        cost: snaps.reduce((a, p) => a + takerCostPerShare(p.p, fee), 0),
        sameNet: same,
        delayT,
        delayCost,
        delayNet,
      };
      break;
    }
    if (!hit) {
      bump("no_gap");
      continue;
    }
    out.push(hit);
  }
  out.sort((a, b) => a.t - b.t || a.key.localeCompare(b.key));
  return out;
}

export function runNegRisk(series: BtSeries[]): NegRiskReport {
  const skipped: Record<string, number> = {};
  const weather = series.filter((s) => s.category === "weather");
  const events = groupEvents(weather);
  let completeN = 0;
  for (const legs of events.values()) {
    if (coversBuckets(legs.map((l) => l.bucket))) completeN += 1;
  }
  const trades = extractNegRisk(weather, skipped);
  const delayUnits = trades.map((t) => t.delayNet).filter((x): x is number => x != null);
  const sameMean = meanOf(trades.map((t) => t.sameNet));
  const delayMean = meanOf(delayUnits);
  const surviveRate = delayUnits.length ? delayUnits.filter((x) => x > 0).length / delayUnits.length : 0;

  const monthMap = new Map<string, NrTrade[]>();
  for (const t of trades) {
    const k = monthKey(t.t);
    const list = monthMap.get(k);
    if (list) list.push(t);
    else monthMap.set(k, [t]);
  }
  const keys = trades.length
    ? monthSpan([...monthMap.keys()].sort()[0], [...monthMap.keys()].sort().at(-1) as string)
    : [];
  const months: NrMonthRow[] = keys.map((month) => {
    const rows = monthMap.get(month) ?? [];
    const d = rows.map((r) => r.delayNet).filter((x): x is number => x != null);
    return {
      month,
      n: rows.length,
      sameMean: meanOf(rows.map((r) => r.sameNet)),
      delayMean: meanOf(d),
      surviveN: d.filter((x) => x > 0).length,
    };
  });
  const active = months.filter((m) => m.n > 0);
  let worstMonth: number | null = null;
  let worstMonthKey = "";
  for (const m of active) {
    if (worstMonth == null || m.delayMean < worstMonth) {
      worstMonth = m.delayMean;
      worstMonthKey = m.month;
    }
  }
  const cityMap = new Map<string, NrTrade[]>();
  for (const t of trades) {
    const list = cityMap.get(t.city);
    if (list) list.push(t);
    else cityMap.set(t.city, [t]);
  }
  const cities: NrCityRow[] = [...cityMap.entries()]
    .map(([city, rows]) => {
      const d = rows.map((r) => r.delayNet).filter((x): x is number => x != null);
      return {
        city,
        n: rows.length,
        sameMean: meanOf(rows.map((r) => r.sameNet)),
        delayMean: meanOf(d),
        surviveRate: d.length ? d.filter((x) => x > 0).length / d.length : 0,
      };
    })
    .sort((a, b) => b.n - a.n);

  const tradable =
    trades.length >= NR_MIN_TRADES && active.length >= NR_MIN_MONTHS && delayMean > 0;

  let reason: string;
  const fmt = (n: number) => `${n >= 0 ? "+" : ""}${(n * 100).toFixed(1)}¢`;
  if (weather.length < 8) {
    reason = "还没有天气序列。先采日最高温档。";
  } else if (completeN < 3) {
    reason = `完整集合 ${completeN} 场（事件 ${events.size}）。档位被采样截断，缺档就不能买齐。点按钮补齐同日所有温度档。`;
  } else if (trades.length < NR_MIN_TRADES) {
    reason = `完整集合 ${completeN} 场，费后缺口 ${trades.length} 笔，不足 ${NR_MIN_TRADES}。`;
  } else if (active.length < NR_MIN_MONTHS) {
    reason = `有成交月 ${active.length}，不足 ${NR_MIN_MONTHS}。`;
  } else if (delayMean <= 0) {
    reason = `60 秒后等权 ${fmt(delayMean)}。同分钟 ${fmt(sameMean)} 只是理论上界。`;
  } else {
    reason = `60 秒后等权 ${fmt(delayMean)}，${active.length} 个月，${trades.length} 笔完整集合。规模 1 套，不是 Kelly。`;
  }

  return {
    protocol: {
      strategy: "negrisk-weather",
      minNet: NR_MIN_NET,
      delaySec: NR_DELAY_SEC,
      tape: "1m CLOB mid, complete weather set",
      swept: "nothing",
      locked: [
        "同城同日全部互斥档，缺档跳过",
        "费后净边 0.2¢，不扫",
        "第一根合格分钟，规模 1 套",
        "60 秒后每一腿都要还在",
      ],
    },
    seriesN: weather.length,
    eventN: events.size,
    completeN,
    tradeN: trades.length,
    skipped,
    sameMean,
    delayMean,
    surviveRate,
    worstMonth,
    worstMonthKey,
    months,
    cities,
    tradable,
    reason,
  };
}
