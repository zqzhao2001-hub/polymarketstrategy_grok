/**
 * Weather climate axes + oracle registry.
 *
 * New rainfall / wind / snow: add an axis and a protocol row.
 * Visualization reads WX_PROTOCOLS; reports share WxStatSlice so a new
 * JSON file in `.data/viz` renders without a React panel.
 *
 * Temperature oracles that can run today:
 *   persist  = yesterday station max (known at local midnight)
 *   gfs_hist = Open-Meteo historical-forecast daily max (grid, not members)
 *   climatology = prior 30 local-day station max (same MM-DD if ≥3 years)
 * q = Φ(bucket | N(μ, walk-forward RMSE vs IEM settle)).
 * Low-risk: when two oracles exist, trade the conservative side only if they agree.
 *
 * Rain: Bernoulli wet-day frequency (IEM p01i ≥ 0.01") and optional PoP.
 * Inch-total buckets have no amount model — skip, don't invent.
 * Ensemble members stay blocked.
 */
import { erfApprox } from "./engine.ts";
import { parseWxBucket, type WxBucket } from "./weather-bt.ts";

export type ClimateAxis = "temp" | "precip";

export type ClimateBucket = {
  axis: ClimateAxis;
  kind: WxBucket["kind"] | "rain_yes";
  lo: number;
  hi: number;
  unit: WxBucket["unit"] | "in";
};

export type WxOracleId =
  | "metar_running_max"
  | "persist_rmse"
  | "climatology"
  | "gfs_hist"
  | "gefs_members";

export type WxKernelId = "lock" | "set" | "misprice";

export type WxProtocolStatus = "tested" | "runnable" | "no_markets" | "blocked";

export type WxProtocol = {
  id: string;
  axis: ClimateAxis;
  kernel: WxKernelId;
  oracle: WxOracleId;
  oracleLabel: string;
  title: string;
  tape: string;
  status: WxProtocolStatus;
  note: string;
};

/** Drop a row here when a new climate tape or kernel is added. */
export const WX_PROTOCOLS: WxProtocol[] = [
  {
    id: "nowcast-temp",
    axis: "temp",
    kernel: "lock",
    oracle: "metar_running_max",
    oracleLabel: "METAR 当日已现最高",
    title: "温度死档 / 锁仓",
    tape: "1 分钟中间价 + IEM tmpc",
    status: "tested",
    note: "观测越过阈值才下。不是预报。",
  },
  {
    id: "ladder-temp",
    axis: "temp",
    kernel: "set",
    oracle: "persist_rmse",
    oracleLabel: "昨日站最高 ±4°F",
    title: "温度阶梯集合",
    tape: "1 分钟 + 昨日最高",
    status: "tested",
    note: "一笔集合，不是 n 笔 YES。",
  },
  {
    id: "oracle-temp",
    axis: "temp",
    kernel: "misprice",
    oracle: "persist_rmse",
    oracleLabel: "昨日最高 + 滚动 RMSE",
    title: "温度预报偏差",
    tape: "1 分钟 + 昨日最高（零点已知）",
    status: "tested",
    note: "单机 μ。有第二台时走共识，不单独再下。",
  },
  {
    id: "oracle-temp-consensus",
    axis: "temp",
    kernel: "misprice",
    oracle: "gfs_hist",
    oracleLabel: "GFS 日最高 × 持久性 / 气候态",
    title: "温度双机共识",
    tape: "1 分钟 + IEM + Open-Meteo 历史预报",
    status: "runnable",
    note: "两台同侧才下，q 取更靠近 0.5 的那个。网格不是结算站。不是成员计数。",
  },
  {
    id: "oracle-precip",
    axis: "precip",
    kernel: "misprice",
    oracle: "climatology",
    oracleLabel: "湿日频率 / IEM p01i",
    title: "降雨偏差",
    tape: "IEM 日降水 + 可选 PoP + 1 分钟",
    status: "no_markets",
    note: "可测雨问句已接。p01i 已到。英寸总量没有分布，不编。盘要单独入库。",
  },
  {
    id: "ensemble-temp",
    axis: "temp",
    kernel: "misprice",
    oracle: "gefs_members",
    oracleLabel: "GEFS / ECMWF 成员计数",
    title: "温度集合",
    tape: "缺成员工",
    status: "blocked",
    note: "日最高均值不是集合。成员落到档内的比例才是集合概率。",
  },
];

export const WX_DEFAULT_RMSE_F = 2.7;
export const WX_MIN_RMSE_N = 12;
export const WX_MIN_CLIMA_N = 8;
export const WX_WET_INCH = 0.01;

export function axisLabel(axis: ClimateAxis): string {
  return axis === "precip" ? "降雨" : "温度";
}

export function parsePrecipBucket(question: string): ClimateBucket | null {
  const q = question;
  if (!/rain|precip|inch/i.test(q)) return null;
  if (/temperature|°\s*[CF]|celsius|fahrenheit/i.test(q)) return null;

  const more = q.match(/(\d+(?:\.\d+)?)\s*inch(?:es)? or more/i);
  if (more) {
    const n = Number(more[1]);
    return { axis: "precip", kind: "or_above", lo: n, hi: n + 20, unit: "in" };
  }
  const below = q.match(/(\d+(?:\.\d+)?)\s*inch(?:es)? or (?:less|below)/i);
  if (below) {
    const n = Number(below[1]);
    return { axis: "precip", kind: "or_below", lo: 0, hi: n, unit: "in" };
  }
  const band = q.match(/between (\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*inch/i);
  if (band) {
    const a = Number(band[1]);
    const b = Number(band[2]);
    return { axis: "precip", kind: "between", lo: Math.min(a, b), hi: Math.max(a, b), unit: "in" };
  }
  if (/will it rain|any rain|measurable (?:rain|precip)/i.test(q)) {
    return { axis: "precip", kind: "rain_yes", lo: WX_WET_INCH, hi: 99, unit: "in" };
  }
  return null;
}

export function parseClimateBucket(question: string): ClimateBucket | null {
  const temp = parseWxBucket(question);
  if (temp) return { ...temp, axis: "temp" };
  return parsePrecipBucket(question);
}

const RAIN_CITY: Array<{ needle: RegExp; city: string; station: string }> = [
  { needle: /new york|\bnyc\b/i, city: "NYC", station: "LGA" },
  { needle: /chicago/i, city: "Chicago", station: "ORD" },
  { needle: /miami/i, city: "Miami", station: "MIA" },
  { needle: /dallas/i, city: "Dallas", station: "DAL" },
  { needle: /london/i, city: "London", station: "EGLC" },
];

export function parseRainCity(question: string): { city: string; station: string } | null {
  if (!parsePrecipBucket(question)) return null;
  for (const row of RAIN_CITY) {
    if (row.needle.test(question)) return { city: row.city, station: row.station };
  }
  return null;
}

export function gaussianCdf(x: number, mean: number, sd: number): number {
  const s = Math.max(sd, 0.4);
  return 0.5 * (1 + erfApprox((x - mean) / (s * Math.SQRT2)));
}

/** Continuity-corrected P(bucket | N(mean, rmse)). Open tails are not clipped to ±40°. */
export function gaussianBucketProb(mean: number, rmse: number, bucket: ClimateBucket): number {
  const s = Math.max(rmse, 0.4);
  if (bucket.kind === "or_above") {
    return Math.max(0, Math.min(1, 1 - gaussianCdf(bucket.lo - 0.5, mean, s)));
  }
  if (bucket.kind === "rain_yes") {
    return Number.NaN;
  }
  if (bucket.kind === "or_below") {
    return Math.max(0, Math.min(1, gaussianCdf(bucket.hi + 0.5, mean, s)));
  }
  return Math.max(
    0,
    Math.min(1, gaussianCdf(bucket.hi + 0.5, mean, s) - gaussianCdf(bucket.lo - 0.5, mean, s)),
  );
}

/** Measurable rain only. Inch totals have no amount model. */
export function precipBucketProb(pWet: number, bucket: ClimateBucket): number {
  if (bucket.axis !== "precip") return Number.NaN;
  if (bucket.kind === "rain_yes") return Math.max(0, Math.min(1, pWet));
  if (bucket.kind === "or_above" && bucket.lo <= WX_WET_INCH) {
    return Math.max(0, Math.min(1, pWet));
  }
  return Number.NaN;
}

export type OracleDay = {
  city: string;
  date: string;
  persist: number;
  settle: number;
  gfs?: number;
  precipIn?: number;
  pop?: number;
};

export type FcstPair = {
  city: string;
  date: string;
  fcst: number;
  settle: number;
};

export function walkForwardRmseOn(
  pairs: FcstPair[],
  city: string,
  date: string,
  fallback = WX_DEFAULT_RMSE_F,
): number {
  const prior = pairs.filter((d) => d.city === city && d.date < date);
  if (prior.length < WX_MIN_RMSE_N) return fallback;
  const mse = prior.reduce((a, d) => a + (d.settle - d.fcst) ** 2, 0) / prior.length;
  return Math.max(0.8, Math.sqrt(mse));
}

export function walkForwardRmse(
  days: OracleDay[],
  city: string,
  date: string,
  fallback = WX_DEFAULT_RMSE_F,
): number {
  return walkForwardRmseOn(
    days.map((d) => ({ city: d.city, date: d.date, fcst: d.persist, settle: d.settle })),
    city,
    date,
    fallback,
  );
}

export function climatologyMean(days: OracleDay[], city: string, date: string): number | null {
  const prior = days
    .filter((d) => d.city === city && d.date < date && Number.isFinite(d.settle))
    .sort((a, b) => a.date.localeCompare(b.date));
  const md = date.slice(5);
  const same = prior.filter((d) => d.date.slice(5) === md);
  const pool = same.length >= 3 ? same : prior.slice(-30);
  if (pool.length < WX_MIN_CLIMA_N) return null;
  return pool.reduce((a, d) => a + d.settle, 0) / pool.length;
}

export function wetDayProb(days: OracleDay[], city: string, date: string): number | null {
  const prior = days
    .filter((d) => d.city === city && d.date < date && d.precipIn != null && Number.isFinite(d.precipIn))
    .sort((a, b) => a.date.localeCompare(b.date));
  const month = date.slice(5, 7);
  const sameMonth = prior.filter((d) => d.date.slice(5, 7) === month);
  const pool = sameMonth.length >= WX_MIN_CLIMA_N ? sameMonth : prior.slice(-30);
  if (pool.length < WX_MIN_CLIMA_N) return null;
  return pool.filter((d) => (d.precipIn as number) >= WX_WET_INCH).length / pool.length;
}

/**
 * Low-risk consensus: both oracles on the same side, q is the one closer to 0.5.
 * Disagreement (heat-wave vs reversion) is a skip, not a coin flip.
 */
export function conservativeQ(a: number, b: number): number | null {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (a >= 0.5 && b >= 0.5) return Math.min(a, b);
  if (a <= 0.5 && b <= 0.5) return Math.max(a, b);
  return null;
}

export type ReliabilityBin = {
  lo: number;
  hi: number;
  n: number;
  meanQ: number;
  hit: number;
};

export function reliabilityBins(rows: Array<{ q: number; y: 0 | 1 }>): ReliabilityBin[] {
  const edges = [0, 0.2, 0.4, 0.6, 0.8, 1.0001];
  const out: ReliabilityBin[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const lo = edges[i];
    const hi = edges[i + 1];
    const hit = rows.filter((r) => r.q >= lo && r.q < hi);
    const n = hit.length;
    out.push({
      lo,
      hi: i === edges.length - 2 ? 1 : hi,
      n,
      meanQ: n ? hit.reduce((a, r) => a + r.q, 0) / n : 0,
      hit: n ? hit.reduce((a, r) => a + r.y, 0) / n : 0,
    });
  }
  return out;
}

export type WxStatSlice = {
  id: string;
  title: string;
  kicker?: string;
  note: string;
  tradeN: number;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
  tradable: boolean;
  months: Array<{ month: string; n: number; sameMean: number; delayMean: number }>;
  cities?: Array<{ city: string; n: number; sameMean: number; delayMean: number }>;
  reliability?: ReliabilityBin[];
};

export function protocolStatusLabel(s: WxProtocolStatus): string {
  if (s === "tested") return "已测";
  if (s === "runnable") return "可跑";
  if (s === "no_markets") return "无盘";
  return "缺源";
}
