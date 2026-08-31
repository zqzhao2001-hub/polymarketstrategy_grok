/**
 * Weather nowcast backtest: IEM METAR running max vs 1-minute CLOB mids.
 *
 * Locked a priori (same numbers as nowcastLockKernel / adviseWeather, not swept):
 *   lock: "°F/°C or higher" and running max has crossed → buy YES if net edge ≥ 3¢
 *   dead: "or below" already exceeded → buy NO on the real NO mid (never 1−p)
 *   station error 3%, clock error 4% / 1.5% / 0.5% by hours left in the local day
 *   first qualifying METAR print per market, size = 1 share, hold to resolution
 *   delay tape = mid 60s later
 *
 * Swept: nothing. Go / no-go is 60s-delay unit PnL, not same-minute edge.
 */
import { feeRateOf, netEdgeBuyNo, netEdgeBuyYes, takerCostPerShare } from "./engine.ts";
import { isMinuteBars, monthKey, monthSpan, type BtSeries, type PricePoint } from "./backtest.ts";

export const WX_MIN_EDGE = 0.03;
export const WX_DELAY_SEC = 60;
export const WX_MIN_TRADES = 12;
export const WX_MIN_MONTHS = 3;

export type WxBucket = {
  kind: "or_above" | "or_below" | "between" | "exact";
  lo: number;
  hi: number;
  unit: "F" | "C";
};

export type WxTrade = {
  tokenId: string;
  question: string;
  city: string;
  bin: "lock" | "dead";
  side: "YES" | "NO";
  t: number;
  fillPx: number;
  cost: number;
  y: 0 | 1;
  unitPnl: number;
  delayT: number;
  delayPx: number | null;
  delayCost: number | null;
  delayUnit: number | null;
  hoursLeft: number;
};

export type WxMonthRow = {
  month: string;
  n: number;
  lockN: number;
  deadN: number;
  sameMean: number;
  delayMean: number;
  surviveN: number;
};

export type WxCityRow = {
  city: string;
  n: number;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
};

export type WxSeason = "DJF" | "MAM" | "JJA" | "SON";

export type WxSeasonRow = {
  season: WxSeason;
  n: number;
  months: number;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
};

export type NowcastReport = {
  protocol: {
    strategy: "weather-nowcast";
    minEdge: number;
    delaySec: number;
    tape: string;
    obs: string;
    swept: string;
    locked: string[];
  };
  seriesN: number;
  tapeN: number;
  persistN: number;
  tradeN: number;
  lockN: number;
  deadN: number;
  skipped: Record<string, number>;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
  worstMonth: number | null;
  worstMonthKey: string;
  months: WxMonthRow[];
  cities: WxCityRow[];
  seasons: WxSeasonRow[];
  tradable: boolean;
  reason: string;
};

export function cToWholeF(c: number): number {
  return Math.round(c * 1.8 + 32);
}

export function parseWxBucket(question: string): WxBucket | null {
  const higher = question.match(/(\d+)\s*°\s*([CF]) or higher/i);
  if (higher) {
    const n = Number(higher[1]);
    const unit = higher[2].toUpperCase() as "F" | "C";
    const f = unit === "C" ? cToWholeF(n) : n;
    return { kind: "or_above", lo: f, hi: f + 40, unit };
  }
  const below = question.match(/(\d+)\s*°\s*([CF]) or below/i);
  if (below) {
    const n = Number(below[1]);
    const unit = below[2].toUpperCase() as "F" | "C";
    const f = unit === "C" ? cToWholeF(n) : n;
    return { kind: "or_below", lo: f - 40, hi: f, unit };
  }
  const band = question.match(/between (\d+)\s*[-–]\s*(\d+)\s*°\s*([CF])/i);
  if (band) {
    const unit = band[3].toUpperCase() as "F" | "C";
    const a = Number(band[1]);
    const b = Number(band[2]);
    const lo = unit === "C" ? cToWholeF(a) : a;
    const hi = unit === "C" ? cToWholeF(b) : b;
    return { kind: "between", lo: Math.min(lo, hi), hi: Math.max(lo, hi), unit };
  }
  const exact = question.match(/\bbe (\d+)\s*°\s*([CF])\b/i);
  if (exact) {
    const n = Number(exact[1]);
    const unit = exact[2].toUpperCase() as "F" | "C";
    const f = unit === "C" ? cToWholeF(n) : n;
    return { kind: "exact", lo: f, hi: f, unit };
  }
  return null;
}

export function ymdInZone(tsSec: number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(tsSec * 1000));
}

function zoneOffsetMs(utcMs: number, tz: string): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = Object.fromEntries(
    fmt
      .formatToParts(new Date(utcMs))
      .filter((p) => p.type !== "literal")
      .map((p) => [p.type, p.value]),
  );
  let hour = Number(parts.hour);
  if (hour === 24) hour = 0;
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    hour,
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - utcMs;
}

/** Unix seconds of local midnight for YYYY-MM-DD in tz. */
export function zoneMidnightUnix(ymd: string, tz: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  const wallAsUtc = Date.UTC(y, m - 1, d, 0, 0, 0);
  const t1 = wallAsUtc - zoneOffsetMs(wallAsUtc, tz);
  const t2 = wallAsUtc - zoneOffsetMs(t1, tz);
  return Math.floor(t2 / 1000);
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

function lockQ(hoursLeft: number): number {
  const stationErr = 0.03;
  const clockErr = hoursLeft > 6 ? 0.04 : hoursLeft > 1 ? 0.015 : 0.005;
  return 1 - stationErr - clockErr;
}

export function seasonOf(month: string): WxSeason {
  const m = Number(month.slice(5, 7));
  if (m === 12 || m <= 2) return "DJF";
  if (m <= 5) return "MAM";
  if (m <= 8) return "JJA";
  return "SON";
}

function meanOf(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function cleanMids(points: PricePoint[] | undefined): PricePoint[] {
  if (!points?.length) return [];
  return points
    .filter((pt) => Number.isFinite(pt.t) && Number.isFinite(pt.p) && pt.p > 0 && pt.p < 1)
    .sort((a, b) => a.t - b.t);
}

export function extractNowcast(series: BtSeries[], skipped?: Record<string, number>): WxTrade[] {
  const skip = skipped ?? {};
  const bump = (k: string) => {
    skip[k] = (skip[k] ?? 0) + 1;
  };
  const out: WxTrade[] = [];
  const fee = feeRateOf("weather");

  for (const s of series) {
    if (s.category !== "weather") {
      bump("not_weather");
      continue;
    }
    if (s.resolved !== 0 && s.resolved !== 1) {
      bump("unresolved");
      continue;
    }
    const bucket = parseWxBucket(s.question);
    if (!bucket) {
      bump("not_tail");
      continue;
    }
    const obs = (s.wxObs ?? []).filter((pt) => Number.isFinite(pt.t) && Number.isFinite(pt.p));
    if (obs.length < 2) {
      bump("no_obs");
      continue;
    }
    const yes = cleanMids(s.points);
    if (!isMinuteBars(yes, s.barSec) || yes.length < 2) {
      bump("not_1m");
      continue;
    }
    const no = cleanMids(s.noPoints);
    const city = s.wxCity ?? "weather";
    const tz = s.wxTz ?? "UTC";
    const dayEnd = s.wxDate ? zoneMidnightUnix(nextYmd(s.wxDate), tz) : s.closedTs;
    let runMax = -Infinity;
    let taken = false;
    let decided = false;

    for (const ob of [...obs].sort((a, b) => a.t - b.t)) {
      if (ob.t < s.createdTs || ob.t >= s.closedTs) continue;
      runMax = Math.max(runMax, ob.p);
      const hoursLeft = Math.max(0, (dayEnd - ob.t) / 3600);

      if (bucket.kind === "or_above" && runMax >= bucket.lo) {
        const px = lastAtOrBefore(yes, ob.t);
        if (!px) {
          bump("no_mid");
          decided = true;
          break;
        }
        const q = lockQ(hoursLeft);
        const edge = netEdgeBuyYes(q, px.p, fee);
        if (edge < WX_MIN_EDGE) {
          bump("thin_edge");
          decided = true;
          break;
        }
        const cost = takerCostPerShare(px.p, fee);
        const delayPt = lastAtOrBefore(yes, ob.t + WX_DELAY_SEC);
        const delayCost = delayPt ? takerCostPerShare(delayPt.p, fee) : null;
        out.push({
          tokenId: s.tokenId,
          question: s.question,
          city,
          bin: "lock",
          side: "YES",
          t: ob.t,
          fillPx: px.p,
          cost,
          y: s.resolved,
          unitPnl: s.resolved - cost,
          delayT: ob.t + WX_DELAY_SEC,
          delayPx: delayPt?.p ?? null,
          delayCost,
          delayUnit: delayCost == null ? null : s.resolved - delayCost,
          hoursLeft,
        });
        taken = true;
        break;
      }

      if (
        (bucket.kind === "or_below" || bucket.kind === "between" || bucket.kind === "exact") &&
        runMax > bucket.hi
      ) {
        const px = lastAtOrBefore(no, ob.t);
        if (!px) {
          bump("no_no_leg");
          decided = true;
          break;
        }
        const yesPx = lastAtOrBefore(yes, ob.t);
        const edge = yesPx ? netEdgeBuyNo(0.01, yesPx.p, fee) : 0;
        if (edge < WX_MIN_EDGE || px.p >= 0.97) {
          bump("thin_dead");
          decided = true;
          break;
        }
        const cost = takerCostPerShare(px.p, fee);
        const yNo: 0 | 1 = s.resolved === 0 ? 1 : 0;
        const delayPt = lastAtOrBefore(no, ob.t + WX_DELAY_SEC);
        const delayCost = delayPt ? takerCostPerShare(delayPt.p, fee) : null;
        out.push({
          tokenId: s.tokenId,
          question: s.question,
          city,
          bin: "dead",
          side: "NO",
          t: ob.t,
          fillPx: px.p,
          cost,
          y: yNo,
          unitPnl: yNo - cost,
          delayT: ob.t + WX_DELAY_SEC,
          delayPx: delayPt?.p ?? null,
          delayCost,
          delayUnit: delayCost == null ? null : yNo - delayCost,
          hoursLeft,
        });
        taken = true;
        break;
      }
    }
    if (!taken && !decided) bump("never_locked");
  }
  return out;
}

function nextYmd(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export function runNowcast(series: BtSeries[]): NowcastReport {
  const skipped: Record<string, number> = {};
  const weather = series.filter((s) => s.category === "weather");
  const tape = weather.filter((s) => isMinuteBars(s.points, s.barSec));
  const persistN = weather.filter((s) => Number.isFinite(s.wxPersistF)).length;
  const trades = extractNowcast(weather, skipped);
  const delayUnits = trades.map((t) => t.delayUnit).filter((x): x is number => x != null);
  const sameMean = meanOf(trades.map((t) => t.unitPnl));
  const delayMean = meanOf(delayUnits);
  const surviveN = delayUnits.filter((x) => x > 0).length;
  const surviveRate = delayUnits.length ? surviveN / delayUnits.length : 0;
  const lockN = trades.filter((t) => t.bin === "lock").length;
  const deadN = trades.filter((t) => t.bin === "dead").length;

  const monthMap = new Map<string, WxTrade[]>();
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
  const months: WxMonthRow[] = keys.map((month) => {
    const rows = monthMap.get(month) ?? [];
    const d = rows.map((r) => r.delayUnit).filter((x): x is number => x != null);
    return {
      month,
      n: rows.length,
      lockN: rows.filter((r) => r.bin === "lock").length,
      deadN: rows.filter((r) => r.bin === "dead").length,
      sameMean: meanOf(rows.map((r) => r.unitPnl)),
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

  const cityMap = new Map<string, WxTrade[]>();
  for (const t of trades) {
    const list = cityMap.get(t.city);
    if (list) list.push(t);
    else cityMap.set(t.city, [t]);
  }
  const cities: WxCityRow[] = [...cityMap.entries()]
    .map(([city, rows]) => {
      const d = rows.map((r) => r.delayUnit).filter((x): x is number => x != null);
      return {
        city,
        n: rows.length,
        sameMean: meanOf(rows.map((r) => r.unitPnl)),
        delayMean: meanOf(d),
        surviveRate: d.length ? d.filter((x) => x > 0).length / d.length : 0,
      };
    })
    .sort((a, b) => b.n - a.n);

  const SEASON_ORDER: WxSeason[] = ["DJF", "MAM", "JJA", "SON"];
  const seasonMap = new Map<WxSeason, WxTrade[]>();
  for (const t of trades) {
    const s = seasonOf(monthKey(t.t));
    const list = seasonMap.get(s);
    if (list) list.push(t);
    else seasonMap.set(s, [t]);
  }
  const seasons: WxSeasonRow[] = SEASON_ORDER.map((season) => {
    const rows = seasonMap.get(season) ?? [];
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
    trades.length >= WX_MIN_TRADES &&
    active.length >= WX_MIN_MONTHS &&
    delayMean > 0 &&
    nonSummerMonths >= 1;

  let reason: string;
  if (weather.length < 4) {
    reason = "还没有天气序列。点按钮拉已结算的日最高温档，并对 IEM METAR。";
  } else if (trades.length < WX_MIN_TRADES) {
    reason = `锁仓信号 ${trades.length} 笔，不足 ${WX_MIN_TRADES}。观测越过阈值且费后仍有 3¢ 才下。`;
  } else if (active.length < WX_MIN_MONTHS) {
    reason = `有成交月 ${active.length}，不足 ${WX_MIN_MONTHS}。`;
  } else if (nonSummerMonths < 1) {
    reason = `60 秒后等权 ${formatCents(delayMean)}，但成交月全在夏季。冬天/春秋未验证，不能当全年边。`;
  } else if (delayMean <= 0) {
    reason = `60 秒后等权 ${formatCents(delayMean)}。同分钟 ${formatCents(sameMean)} 只是理论上界。`;
  } else {
    reason = `60 秒后等权 ${formatCents(delayMean)}，${active.length} 个月，${trades.length} 笔（锁 ${lockN} / 死档 ${deadN}）。规模 1 份，不是 Kelly。`;
  }

  return {
    protocol: {
      strategy: "weather-nowcast",
      minEdge: WX_MIN_EDGE,
      delaySec: WX_DELAY_SEC,
      tape: "1m CLOB mid",
      obs: "IEM ASOS hourly, station local day, whole °F",
      swept: "nothing",
      locked: [
        "or higher 锁仓 / or below · between · 整 °C 死档，不扫 3¢",
        "q = 1 − 3% 站误差 − 时钟误差，与纸面内核同一套",
        "死档买 NO 必须用真实 NO 中间价",
        "第一根合格 METAR，规模 1 份",
        "热门长尾不混天气",
        "可下单至少要有一个非夏季成交月",
      ],
    },
    seriesN: weather.length,
    tapeN: tape.length,
    persistN,
    tradeN: trades.length,
    lockN,
    deadN,
    skipped,
    sameMean,
    delayMean,
    surviveRate,
    worstMonth,
    worstMonthKey,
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
