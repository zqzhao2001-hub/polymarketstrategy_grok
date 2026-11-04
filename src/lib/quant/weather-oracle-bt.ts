/**
 * Oracle vs market statistical arb (temperature + measurable rain).
 *
 * Independent of L2. Forecasts known at local midnight:
 *   persist = yesterday's station max
 *   gfs     = Open-Meteo historical-forecast daily max (grid mean, not members)
 *   clima   = prior 30-day station max (same MM-DD if ≥3 years)
 *
 * q_temp = P(bucket | N(μ, walk-forward RMSE vs IEM settle))
 * q_rain = P(wet) from prior same-month p01i, optional PoP consensus
 *
 * Low-risk gate (locked, not swept):
 *   if two oracles exist, they must agree; q = the one closer to 0.5
 *   only the oracle-favored side (q≥0.5 → YES, q≤0.5 → NO)
 *   net edge ≥ 3¢ after weather taker fee
 *   skip if METAR has already locked/killed the temp bucket (nowcast owns those)
 *   size = 1 share, hold to resolution
 *   delay tape = 60s later
 *
 * Inch-total rain has no amount model — skip. Ensemble members stay blocked.
 */
import { feeRateOf, netEdgeBuyNo, netEdgeBuyYes, takerCostPerShare } from "./engine.ts";
import { isMinuteBars, monthKey, monthSpan, type BtSeries, type PricePoint } from "./backtest.ts";
import { seasonOf, zoneMidnightUnix, type WxSeason } from "./weather-bt.ts";
import {
  climatologyMean,
  conservativeQ,
  gaussianBucketProb,
  parseClimateBucket,
  precipBucketProb,
  reliabilityBins,
  walkForwardRmse,
  walkForwardRmseOn,
  wetDayProb,
  WX_DEFAULT_RMSE_F,
  type ClimateBucket,
  type OracleDay,
  type ReliabilityBin,
} from "./weather-climate.ts";

export const OR_MIN_EDGE = 0.03;
export const OR_DELAY_SEC = 60;
export const OR_OPEN_HOUR = 8;
export const OR_STALE_SEC = 180;
export const OR_MIN_TRADES = 12;
export const OR_MIN_MONTHS = 3;

export type OrTrade = {
  tokenId: string;
  question: string;
  city: string;
  axis: "temp" | "precip";
  oracle: string;
  side: "YES" | "NO";
  t: number;
  persist: number;
  rmse: number;
  q: number;
  fillPx: number;
  cost: number;
  y: 0 | 1;
  unitPnl: number;
  delayPx: number | null;
  delayUnit: number | null;
};

export type OrMonthRow = {
  month: string;
  n: number;
  sameMean: number;
  delayMean: number;
  surviveN: number;
};

export type OrCityRow = {
  city: string;
  n: number;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
  rmse: number;
};

export type OrSeasonRow = {
  season: WxSeason;
  n: number;
  months: number;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
};

export type OracleReport = {
  protocol: {
    strategy: "weather-oracle";
    oracle: string;
    axis: string;
    minEdge: number;
    delaySec: number;
    openHour: number;
    defaultRmseF: number;
    tape: string;
    swept: string;
    locked: string[];
  };
  seriesN: number;
  persistN: number;
  gfsN: number;
  tradeN: number;
  yesN: number;
  noN: number;
  consensusN: number;
  disagreeN: number;
  precipN: number;
  precipSkipN: number;
  skipped: Record<string, number>;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
  worstMonth: number | null;
  worstMonthKey: string;
  months: OrMonthRow[];
  cities: OrCityRow[];
  seasons: OrSeasonRow[];
  reliability: ReliabilityBin[];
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

function cleanMids(points: PricePoint[] | undefined): PricePoint[] {
  if (!points?.length) return [];
  return points
    .filter((pt) => Number.isFinite(pt.t) && Number.isFinite(pt.p) && pt.p > 0 && pt.p < 1)
    .sort((a, b) => a.t - b.t);
}

export function oracleDaysOf(series: BtSeries[]): OracleDay[] {
  const map = new Map<string, OracleDay>();
  for (const s of series) {
    if (s.category !== "weather" || !s.wxCity || !s.wxDate) continue;
    if (!Number.isFinite(s.wxPersistF) && s.wxFcstF == null && s.wxPrecipIn == null) continue;
    const obs = (s.wxObs ?? []).filter((p) => Number.isFinite(p.p));
    const settle = obs.length ? Math.max(...obs.map((p) => p.p)) : Number.NaN;
    const key = `${s.wxCity}|${s.wxDate}`;
    const prev = map.get(key);
    const persist = Number.isFinite(s.wxPersistF) ? (s.wxPersistF as number) : (prev?.persist ?? Number.NaN);
    const day: OracleDay = {
      city: s.wxCity,
      date: s.wxDate,
      persist: Number.isFinite(persist) ? persist : Number.NaN,
      settle: Number.isFinite(settle) ? settle : (prev?.settle ?? Number.NaN),
      gfs: s.wxFcstF ?? prev?.gfs,
      precipIn: s.wxPrecipIn ?? prev?.precipIn,
      pop: s.wxPop ?? prev?.pop,
    };
    if (!prev || (Number.isFinite(day.settle) && (!Number.isFinite(prev.settle) || day.settle > prev.settle))) {
      map.set(key, day);
    } else {
      map.set(key, {
        ...prev,
        gfs: prev.gfs ?? day.gfs,
        precipIn: prev.precipIn ?? day.precipIn,
        pop: prev.pop ?? day.pop,
        persist: Number.isFinite(prev.persist) ? prev.persist : day.persist,
      });
    }
  }
  return [...map.values()];
}

function alreadyDecided(bucket: ClimateBucket, runMax: number): boolean {
  if (bucket.axis === "precip") return false;
  if (!Number.isFinite(runMax) || runMax === -Infinity) return false;
  if (bucket.kind === "or_above") return runMax >= bucket.lo;
  if (bucket.kind === "or_below" || bucket.kind === "between" || bucket.kind === "exact") {
    return runMax > bucket.hi;
  }
  return false;
}

function openSnapshot(s: BtSeries, skipped: Record<string, number>): {
  t0: number;
  yes: PricePoint[];
  no: PricePoint[];
  px: PricePoint;
} | null {
  const bump = (k: string) => {
    skipped[k] = (skipped[k] ?? 0) + 1;
  };
  const yes = cleanMids(s.points);
  if (!isMinuteBars(yes, s.barSec) || yes.length < 2) {
    bump("not_1m");
    return null;
  }
  const tz = s.wxTz ?? "UTC";
  const midnight = zoneMidnightUnix(s.wxDate as string, tz);
  const t0 = Math.max(midnight + OR_OPEN_HOUR * 3600, s.createdTs + 60);
  const px = lastAtOrBefore(yes, t0);
  if (!px || t0 - px.t > OR_STALE_SEC) {
    bump("stale_mid");
    return null;
  }
  return { t0, yes, no: cleanMids(s.noPoints), px };
}

function pushTrade(
  out: OrTrade[],
  input: {
    s: BtSeries;
    bucket: ClimateBucket;
    q: number;
    oracle: string;
    persist: number;
    rmse: number;
    t0: number;
    yes: PricePoint[];
    no: PricePoint[];
    px: PricePoint;
  },
  skipped: Record<string, number>,
): void {
  const bump = (k: string) => {
    skipped[k] = (skipped[k] ?? 0) + 1;
  };
  const { s, q, t0, yes, no, px } = input;
  if (!Number.isFinite(q) || q <= 0.02 || q >= 0.98) {
    bump("extreme_q");
    return;
  }
  const fee = feeRateOf("weather");
  const yesEdge = netEdgeBuyYes(q, px.p, fee);
  const noPx = lastAtOrBefore(no, t0);
  const noEdge = noPx && t0 - noPx.t <= OR_STALE_SEC ? netEdgeBuyNo(q, px.p, fee) : -Infinity;

  let side: "YES" | "NO" | null = null;
  let fill = px.p;
  if (q >= 0.5 && yesEdge >= OR_MIN_EDGE) {
    side = "YES";
    fill = px.p;
  } else if (q <= 0.5 && noEdge >= OR_MIN_EDGE && noPx) {
    side = "NO";
    fill = noPx.p;
  } else {
    bump(q >= 0.5 ? "thin_yes" : "thin_no");
    return;
  }

  const cost = takerCostPerShare(fill, fee);
  const yYes: 0 | 1 = s.resolved;
  const y: 0 | 1 = side === "YES" ? yYes : yYes === 1 ? 0 : 1;
  const delayT = t0 + OR_DELAY_SEC;
  const delaySrc = side === "YES" ? yes : no;
  const delayPt = lastAtOrBefore(delaySrc, delayT);
  const delayOk = delayPt && delayT - delayPt.t <= OR_STALE_SEC;
  const delayCost = delayOk ? takerCostPerShare(delayPt.p, fee) : null;
  out.push({
    tokenId: s.tokenId,
    question: s.question,
    city: s.wxCity as string,
    axis: input.bucket.axis,
    oracle: input.oracle,
    side,
    t: t0,
    persist: input.persist,
    rmse: input.rmse,
    q,
    fillPx: fill,
    cost,
    y,
    unitPnl: y - cost,
    delayPx: delayPt?.p ?? null,
    delayUnit: delayCost == null ? null : y - delayCost,
  });
}

export function extractOracle(series: BtSeries[], skipped?: Record<string, number>): OrTrade[] {
  const skip = skipped ?? {};
  const bump = (k: string) => {
    skip[k] = (skip[k] ?? 0) + 1;
  };
  const out: OrTrade[] = [];
  const days = oracleDaysOf(series);
  const gfsPairs = days
    .filter((d) => d.gfs != null && Number.isFinite(d.gfs) && Number.isFinite(d.settle))
    .map((d) => ({ city: d.city, date: d.date, fcst: d.gfs as number, settle: d.settle }));

  for (const s of series) {
    if (s.category !== "weather") {
      bump("not_weather");
      continue;
    }
    if (s.resolved !== 0 && s.resolved !== 1) {
      bump("unresolved");
      continue;
    }
    const bucket = parseClimateBucket(s.question);
    if (!bucket) {
      bump("not_climate");
      continue;
    }
    if (!s.wxCity || !s.wxDate) {
      bump("no_persist");
      continue;
    }

    if (bucket.axis === "precip") {
      const qClima = precipBucketProb(wetDayProb(days, s.wxCity, s.wxDate) ?? Number.NaN, bucket);
      if (!Number.isFinite(qClima)) {
        bump("precip_no_series");
        continue;
      }
      const snap = openSnapshot(s, skip);
      if (!snap) continue;
      const qPop = s.wxPop != null ? precipBucketProb(s.wxPop, bucket) : Number.NaN;
      let q = qClima;
      let oracle = "clima-wet";
      if (Number.isFinite(qPop)) {
        const cons = conservativeQ(qClima, qPop);
        if (cons == null) {
          bump("disagree");
          continue;
        }
        q = cons;
        oracle = "consensus-pop";
      }
      pushTrade(
        out,
        {
          s,
          bucket,
          q,
          oracle,
          persist: qClima,
          rmse: 0,
          t0: snap.t0,
          yes: snap.yes,
          no: snap.no,
          px: snap.px,
        },
        skip,
      );
      continue;
    }

    if (!Number.isFinite(s.wxPersistF) && s.wxFcstF == null) {
      bump("no_persist");
      continue;
    }
    const snap = openSnapshot(s, skip);
    if (!snap) continue;
    const obs = (s.wxObs ?? []).filter((p) => Number.isFinite(p.t) && Number.isFinite(p.p));
    const runMax = obs.filter((p) => p.t <= snap.t0).reduce((m, p) => Math.max(m, p.p), -Infinity);
    if (alreadyDecided(bucket, runMax)) {
      bump("nowcast_owns");
      continue;
    }

    const persist = Number.isFinite(s.wxPersistF) ? (s.wxPersistF as number) : Number.NaN;
    const persistRmse = walkForwardRmse(days, s.wxCity, s.wxDate);
    const gfsRmse =
      s.wxFcstF != null ? walkForwardRmseOn(gfsPairs, s.wxCity, s.wxDate) : WX_DEFAULT_RMSE_F;
    const clima = climatologyMean(days, s.wxCity, s.wxDate);
    const qPersist = Number.isFinite(persist) ? gaussianBucketProb(persist, persistRmse, bucket) : Number.NaN;
    const qGfs = s.wxFcstF != null ? gaussianBucketProb(s.wxFcstF, gfsRmse, bucket) : Number.NaN;
    const qClima = clima != null ? gaussianBucketProb(clima, WX_DEFAULT_RMSE_F, bucket) : Number.NaN;
    const qAlt = Number.isFinite(qGfs) ? qGfs : qClima;

    let q: number;
    let oracle: string;
    if (Number.isFinite(qPersist) && Number.isFinite(qAlt)) {
      const cons = conservativeQ(qPersist, qAlt);
      if (cons == null) {
        bump("disagree");
        continue;
      }
      q = cons;
      oracle = Number.isFinite(qGfs) ? "consensus-gfs" : "consensus-clima";
    } else if (Number.isFinite(qGfs)) {
      q = qGfs;
      oracle = "gfs";
    } else if (Number.isFinite(qPersist)) {
      q = qPersist;
      oracle = "persist";
    } else {
      bump("no_q");
      continue;
    }

    pushTrade(
      out,
      {
        s,
        bucket,
        q,
        oracle,
        persist: Number.isFinite(persist) ? persist : (s.wxFcstF as number),
        rmse: Number.isFinite(qGfs) ? gfsRmse : persistRmse,
        t0: snap.t0,
        yes: snap.yes,
        no: snap.no,
        px: snap.px,
      },
      skip,
    );
  }
  return out;
}

export function runOracle(series: BtSeries[]): OracleReport {
  const skipped: Record<string, number> = {};
  const weather = series.filter((s) => s.category === "weather");
  const persistN = weather.filter((s) => Number.isFinite(s.wxPersistF)).length;
  const gfsN = weather.filter((s) => s.wxFcstF != null && Number.isFinite(s.wxFcstF)).length;
  const trades = extractOracle(weather, skipped);
  const delayUnits = trades.map((t) => t.delayUnit).filter((x): x is number => x != null);
  const sameMean = meanOf(trades.map((t) => t.unitPnl));
  const delayMean = meanOf(delayUnits);
  const surviveRate = delayUnits.length ? delayUnits.filter((x) => x > 0).length / delayUnits.length : 0;
  const yesN = trades.filter((t) => t.side === "YES").length;
  const noN = trades.filter((t) => t.side === "NO").length;
  const consensusN = trades.filter((t) => t.oracle.startsWith("consensus")).length;
  const precipN = trades.filter((t) => t.axis === "precip").length;
  const reliability = reliabilityBins(trades.map((t) => ({ q: t.q, y: t.y })));

  const monthMap = new Map<string, OrTrade[]>();
  for (const t of trades) {
    const k = monthKey(t.t);
    const list = monthMap.get(k);
    if (list) list.push(t);
    else monthMap.set(k, [t]);
  }
  const keys = trades.length
    ? monthSpan([...monthMap.keys()].sort()[0], [...monthMap.keys()].sort().at(-1) as string)
    : [];
  const months: OrMonthRow[] = keys.map((month) => {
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
  const worst = active.length ? active.reduce((a, b) => (b.delayMean < a.delayMean ? b : a)) : null;

  const cityMap = new Map<string, OrTrade[]>();
  for (const t of trades) {
    const list = cityMap.get(t.city);
    if (list) list.push(t);
    else cityMap.set(t.city, [t]);
  }
  const cities: OrCityRow[] = [...cityMap.entries()]
    .map(([city, rows]) => {
      const d = rows.map((r) => r.delayUnit).filter((x): x is number => x != null);
      return {
        city,
        n: rows.length,
        sameMean: meanOf(rows.map((r) => r.unitPnl)),
        delayMean: meanOf(d),
        surviveRate: d.length ? d.filter((x) => x > 0).length / d.length : 0,
        rmse: meanOf(rows.map((r) => r.rmse)),
      };
    })
    .sort((a, b) => b.n - a.n);

  const seasons: OrSeasonRow[] = (["DJF", "MAM", "JJA", "SON"] as WxSeason[]).map((season) => {
    const rows = trades.filter((t) => seasonOf(monthKey(t.t)) === season);
    const d = rows.map((r) => r.delayUnit).filter((x): x is number => x != null);
    return {
      season,
      n: rows.length,
      months: new Set(rows.map((r) => monthKey(r.t))).size,
      sameMean: meanOf(rows.map((r) => r.unitPnl)),
      delayMean: meanOf(d),
      surviveRate: d.length ? d.filter((x) => x > 0).length / d.length : 0,
    };
  });
  const nonSummerMonths = active.filter((m) => seasonOf(m.month) !== "JJA").length;

  const tradable =
    trades.length >= OR_MIN_TRADES &&
    active.length >= OR_MIN_MONTHS &&
    delayMean > 0 &&
    nonSummerMonths >= 1;

  let reason: string;
  if (persistN < 4 && gfsN < 4) {
    reason = "还没有昨日最高温或日预报。先补预言机，不要用当日观测当 q。";
  } else if (trades.length < OR_MIN_TRADES) {
    reason = `预报偏差 ${trades.length} 笔，不足 ${OR_MIN_TRADES}。两台同侧才下，费后 ≥ 3¢。分歧 ${skipped.disagree ?? 0}。`;
  } else if (active.length < OR_MIN_MONTHS) {
    reason = `有成交月 ${active.length}，不足 ${OR_MIN_MONTHS}。`;
  } else if (nonSummerMonths < 1) {
    reason = `60 秒后等权 ${formatCents(delayMean)}，但成交月全在夏季。`;
  } else if (delayMean <= 0) {
    reason = `60 秒后等权 ${formatCents(delayMean)}。预报对盘口没有费后边。`;
  } else {
    reason = `60 秒后等权 ${formatCents(delayMean)}，${active.length} 个月，${trades.length} 笔（YES ${yesN} / NO ${noN}，共识 ${consensusN}）。规模 1 份。GFS 是网格日最高，不是成员。`;
  }

  return {
    protocol: {
      strategy: "weather-oracle",
      oracle: "yesterday persist × GFS/climatology conservative consensus",
      axis: "temp + measurable rain",
      minEdge: OR_MIN_EDGE,
      delaySec: OR_DELAY_SEC,
      openHour: OR_OPEN_HOUR,
      defaultRmseF: WX_DEFAULT_RMSE_F,
      tape: "1m CLOB mid + IEM persist/p01i + Open-Meteo hist fcst",
      swept: "nothing",
      locked: [
        "q_temp = Φ(档 | N(μ, 滚动 RMSE))，μ 优先 GFS 日最高，否则昨日最高",
        "第二台存在时必须同侧，q 取更靠近 0.5 的（低风险）",
        "METAR 已锁/已死的档归 nowcast",
        "本地 08:00 第一根 1 分钟，延迟 60s，规模 1 份",
        "降雨只做可测雨（湿日频率，可选 PoP 共识）；英寸总量不编",
        "成员工仍缺，日最高均值不是集合",
        "不混 L2，不成交",
      ],
    },
    seriesN: weather.length,
    persistN,
    gfsN,
    tradeN: trades.length,
    yesN,
    noN,
    consensusN,
    disagreeN: skipped.disagree ?? 0,
    precipN,
    precipSkipN: skipped.precip_no_series ?? 0,
    skipped,
    sameMean,
    delayMean,
    surviveRate,
    worstMonth: worst?.delayMean ?? null,
    worstMonthKey: worst?.month ?? "",
    months,
    cities,
    seasons,
    reliability,
    tradable,
    reason,
  };
}

function formatCents(n: number): string {
  const sign = n > 0 ? "+" : "";
  return `${sign}${(n * 100).toFixed(1)}¢`;
}
