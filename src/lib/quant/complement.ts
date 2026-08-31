/**
 * YES+NO complement backtest on 1-minute CLOB mids of BOTH tokens.
 *
 * Locked a priori (not swept):
 *   min net after taker fees = 0.002
 *   first qualifying minute per market
 *   size = 1 share (depth unknown → not Kelly)
 *   never reconstruct NO as 1 − p
 *   crypto is theoretical-only (playbook: same-snapshot + / 1s delay −)
 *   delay tape = next-minute mids (60s), not a live ask
 *
 * Swept: nothing. Go / no-go is delay mean of the non-crypto book.
 */
import { complementNet, feeRateOf, takerCostPerShare } from "./engine.ts";
import { isMinuteBars, monthKey, monthSpan, type BtSeries, type PricePoint } from "./backtest.ts";

export const COMP_MIN_NET = 0.002;
export const COMP_DELAY_SEC = 60;
export const COMP_MIN_IS = 12;
export const COMP_MIN_MONTHS = 3;
export const THEORETICAL_CATS = new Set(["crypto"]);

export type CompTrade = {
  tokenId: string;
  noTokenId: string;
  question: string;
  category: string;
  t: number;
  yesMid: number;
  noMid: number;
  feeRate: number;
  sameNet: number;
  delayT: number;
  delayYes: number | null;
  delayNo: number | null;
  delayNet: number | null;
  theoreticalOnly: boolean;
};

export type CompMonthRow = {
  month: string;
  n: number;
  liveN: number;
  cryptoN: number;
  sameMean: number;
  delayMean: number;
  surviveN: number;
};

export type CompCategoryRow = {
  category: string;
  n: number;
  sameMean: number;
  delayMean: number;
  surviveRate: number;
  theoreticalOnly: boolean;
};

export type ComplementReport = {
  protocol: {
    strategy: "complement_taker";
    minNet: number;
    delaySec: number;
    tape: string;
    swept: string;
    locked: string[];
  };
  seriesN: number;
  pairN: number;
  signalN: number;
  liveN: number;
  cryptoN: number;
  skipped: Record<string, number>;
  sameMean: number;
  delayMean: number;
  liveSameMean: number;
  liveDelayMean: number;
  cryptoSameMean: number;
  cryptoDelayMean: number;
  surviveRate: number;
  liveSurviveRate: number;
  worstMonth: number | null;
  worstMonthKey: string;
  months: CompMonthRow[];
  categories: CompCategoryRow[];
  tradable: boolean;
  reason: string;
};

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

function cleanPoints(points: PricePoint[] | undefined): PricePoint[] {
  if (!points?.length) return [];
  return points
    .filter((pt) => Number.isFinite(pt.t) && Number.isFinite(pt.p) && pt.p > 0 && pt.p < 1)
    .sort((a, b) => a.t - b.t);
}

function meanOf(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function uniqueTimes(a: PricePoint[], b: PricePoint[]): number[] {
  const set = new Set<number>();
  for (const p of a) set.add(p.t);
  for (const p of b) set.add(p.t);
  return [...set].sort((x, y) => x - y);
}

/** Mid used as a stand-in ask. Not a live book. */
function netAt(yes: number, no: number, feeRate: number): number {
  return complementNet(yes, no, feeRate);
}

function delayNetAt(
  yesPts: PricePoint[],
  noPts: PricePoint[],
  t: number,
  feeRate: number,
): { t: number; yes: number | null; no: number | null; net: number | null } {
  const t1 = t + COMP_DELAY_SEC;
  const y = lastAtOrBefore(yesPts, t1);
  const n = lastAtOrBefore(noPts, t1);
  if (!y || !n) return { t: t1, yes: null, no: null, net: null };
  if (y.p <= 0.01 || y.p >= 0.99 || n.p <= 0.01 || n.p >= 0.99) {
    return { t: t1, yes: y.p, no: n.p, net: null };
  }
  const net = 1 - takerCostPerShare(y.p, feeRate) - takerCostPerShare(n.p, feeRate);
  return { t: t1, yes: y.p, no: n.p, net };
}

export function extractComplement(
  series: BtSeries[],
  skipped?: Record<string, number>,
): CompTrade[] {
  const skip = skipped ?? {};
  const bump = (k: string) => {
    skip[k] = (skip[k] ?? 0) + 1;
  };
  const out: CompTrade[] = [];
  for (const s of series) {
    const yes = cleanPoints(s.points);
    const no = cleanPoints(s.noPoints);
    if (yes.length < 2) {
      bump("short_yes");
      continue;
    }
    if (no.length < 2) {
      bump("no_leg");
      continue;
    }
    if (!isMinuteBars(yes, s.barSec) || !isMinuteBars(no, 60)) {
      bump("not_1m");
      continue;
    }
    if (!s.noTokenId || s.noTokenId === s.tokenId) {
      bump("same_token");
      continue;
    }
    const feeRate = feeRateOf(s.category);
    const times = uniqueTimes(yes, no);
    const firstYes = yes[0].t;
    const firstNo = no[0].t;
    let hit: CompTrade | null = null;
    for (const t of times) {
      if (t === firstYes || t === firstNo) continue;
      const y = lastAtOrBefore(yes, t);
      const n = lastAtOrBefore(no, t);
      if (!y || !n) continue;
      if (y.p <= 0.01 || y.p >= 0.99 || n.p <= 0.01 || n.p >= 0.99) continue;
      const same = netAt(y.p, n.p, feeRate);
      if (same < COMP_MIN_NET) continue;
      const delay = delayNetAt(yes, no, t, feeRate);
      hit = {
        tokenId: s.tokenId,
        noTokenId: s.noTokenId,
        question: s.question,
        category: s.category,
        t,
        yesMid: y.p,
        noMid: n.p,
        feeRate,
        sameNet: same,
        delayT: delay.t,
        delayYes: delay.yes,
        delayNo: delay.no,
        delayNet: delay.net,
        theoreticalOnly: THEORETICAL_CATS.has(s.category),
      };
      break;
    }
    if (!hit) {
      bump("no_gap");
      continue;
    }
    out.push(hit);
  }
  out.sort((a, b) => a.t - b.t || a.tokenId.localeCompare(b.tokenId));
  return out;
}

function monthRows(trades: CompTrade[]): CompMonthRow[] {
  const grouped = new Map<string, CompTrade[]>();
  for (const tr of trades) {
    const key = monthKey(tr.t);
    const list = grouped.get(key);
    if (list) list.push(tr);
    else grouped.set(key, [tr]);
  }
  const keys = [...grouped.keys()].sort();
  const months = keys.length ? monthSpan(keys[0], keys[keys.length - 1]) : [];
  return months.map((month) => {
    const current = grouped.get(month) ?? [];
    const delay = current.map((t) => t.delayNet).filter((x): x is number => x != null);
    return {
      month,
      n: current.length,
      liveN: current.filter((t) => !t.theoreticalOnly).length,
      cryptoN: current.filter((t) => t.theoreticalOnly).length,
      sameMean: meanOf(current.map((t) => t.sameNet)),
      delayMean: meanOf(delay),
      surviveN: delay.filter((x) => x >= 0).length,
    };
  });
}

function categoryRows(trades: CompTrade[]): CompCategoryRow[] {
  const grouped = new Map<string, CompTrade[]>();
  for (const tr of trades) {
    const list = grouped.get(tr.category);
    if (list) list.push(tr);
    else grouped.set(tr.category, [tr]);
  }
  const out: CompCategoryRow[] = [];
  for (const [category, rows] of grouped) {
    const delay = rows.map((t) => t.delayNet).filter((x): x is number => x != null);
    out.push({
      category,
      n: rows.length,
      sameMean: meanOf(rows.map((t) => t.sameNet)),
      delayMean: meanOf(delay),
      surviveRate: delay.length ? delay.filter((x) => x >= 0).length / delay.length : 0,
      theoreticalOnly: THEORETICAL_CATS.has(category),
    });
  }
  out.sort((a, b) => b.n - a.n);
  return out;
}

export function runComplement(series: BtSeries[]): ComplementReport {
  const skipped: Record<string, number> = {};
  const pairN = series.filter((s) => (s.noPoints?.length ?? 0) >= 2 && s.noTokenId).length;
  const trades = extractComplement(series, skipped);
  const live = trades.filter((t) => !t.theoreticalOnly);
  const crypto = trades.filter((t) => t.theoreticalOnly);
  const delayAll = trades.map((t) => t.delayNet).filter((x): x is number => x != null);
  const liveDelay = live.map((t) => t.delayNet).filter((x): x is number => x != null);
  const cryptoDelay = crypto.map((t) => t.delayNet).filter((x): x is number => x != null);
  const months = monthRows(trades);
  const liveMonths = months.filter((m) => m.liveN > 0);
  const liveDelayMonths = liveMonths.filter((m) => Number.isFinite(m.delayMean));
  let worstMonth: number | null = null;
  let worstMonthKey = "";
  for (const m of liveDelayMonths) {
    if (worstMonth == null || m.delayMean < worstMonth) {
      worstMonth = m.delayMean;
      worstMonthKey = m.month;
    }
  }
  const liveSameMean = meanOf(live.map((t) => t.sameNet));
  const liveDelayMean = meanOf(liveDelay);
  const cryptoSameMean = meanOf(crypto.map((t) => t.sameNet));
  const cryptoDelayMean = meanOf(cryptoDelay);
  const surviveRate = delayAll.length ? delayAll.filter((x) => x >= 0).length / delayAll.length : 0;
  const liveSurviveRate = liveDelay.length
    ? liveDelay.filter((x) => x >= 0).length / liveDelay.length
    : 0;

  const enoughPairs = pairN >= COMP_MIN_IS;
  const enoughLive = live.length >= COMP_MIN_IS;
  const enoughMonths = liveMonths.length >= COMP_MIN_MONTHS;
  let tradable = false;
  let reason: string;
  if (!enoughPairs) {
    reason = `NO 腿 1 分钟序列 ${pairN}，不足 ${COMP_MIN_IS}。点按钮按 CLOB 市场接口采另一边，禁止用 1−p 代替。`;
  } else if (!trades.length) {
    reason = `两边 1 分钟都齐了 ${pairN} 条，同分钟费后净边 ≥ ${(COMP_MIN_NET * 100).toFixed(1)}¢ 的市场为 0。中间价上界都没有，更谈不上成交。`;
  } else if (!enoughLive) {
    reason = `信号 ${trades.length} 笔，非加密只有 ${live.length}（要 ≥${COMP_MIN_IS}）。加密同分钟只记理论，1 秒延迟在短周期上已经翻负。`;
  } else if (!enoughMonths) {
    reason = `非加密有成交的月份 ${liveMonths.length}（要 ≥${COMP_MIN_MONTHS}）。不报可下单。`;
  } else if (liveDelayMean <= 0) {
    reason = `同分钟非加密等权 ${cents(liveSameMean)}，60 秒后 ${cents(liveDelayMean)}。边上界存在，延迟后不存活，不可下单。`;
  } else if (worstMonth != null && worstMonth < 0) {
    reason = `60 秒延迟均值 ${cents(liveDelayMean)} 为正，但最差月 ${worstMonthKey} 为 ${cents(worstMonth)}。稳健结论仍是不可下单。`;
  } else {
    tradable = true;
    reason = `非加密 60 秒延迟等权 ${cents(liveDelayMean)}，最差月 ${worstMonthKey} ${cents(worstMonth ?? 0)}。仓位仍按深度不是 Kelly；这是中间价，不是盘口。`;
  }
  if (crypto.length) {
    reason += ` 加密 ${crypto.length} 笔同分钟 ${cents(cryptoSameMean)} / 60s ${cents(cryptoDelayMean)}，只作理论对照。`;
  }

  return {
    protocol: {
      strategy: "complement_taker",
      minNet: COMP_MIN_NET,
      delaySec: COMP_DELAY_SEC,
      tape: "两边都是 CLOB 1 分钟中间价。禁止用 1−p 当另一边。中间价当卖一，是上界不是盘口。",
      swept: "无。阈值、延迟、每市场一笔全部先验锁死。",
      locked: [
        "费后净边阈值 0.2¢",
        "每市场第一根合格分钟",
        "YES 与 NO 各用真实 token 的 1 分钟中间价",
        "禁止 1−p 代替 NO",
        "规模 1 份，不是 Kelly",
        "加密只记同分钟理论",
        "可下单看非加密 60 秒延迟均值，且最差月不能为负",
        "日历月连续，空月 n=0",
      ],
    },
    seriesN: series.length,
    pairN,
    signalN: trades.length,
    liveN: live.length,
    cryptoN: crypto.length,
    skipped,
    sameMean: meanOf(trades.map((t) => t.sameNet)),
    delayMean: meanOf(delayAll),
    liveSameMean,
    liveDelayMean,
    cryptoSameMean,
    cryptoDelayMean,
    surviveRate,
    liveSurviveRate,
    worstMonth,
    worstMonthKey,
    months,
    categories: categoryRows(trades),
    tradable,
    reason,
  };
}

function cents(n: number): string {
  const sign = n > 0 ? "+" : "";
  return `${sign}${(n * 100).toFixed(1)}¢`;
}
