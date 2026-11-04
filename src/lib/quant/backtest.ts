/**
 * Favorite-longshot reversal backtest.
 *
 * Locked a priori (not swept — sweeping these is overfitting):
 *   longshot: first mid ≤ 0.20 in the first 14 days → buy NO
 *   favorite: first mid ≥ 0.80 in the first 14 days → buy YES
 *   one trade per market, mid + official taker fee, hold to resolution
 *   monthly walk-forward: month t uses q from months < t only
 *   70/30 time split is a diagnostic, not the conclusion
 *
 * Swept: Kelly multiplier k ∈ {1/8, 1/4, 1/2, 1, 2}
 * Robust k = argmax of the worst walk-forward month, not argmax path total.
 */
import { feeRateOf, kellyBuyYesAfterFee, takerCostPerShare } from "./engine.ts";

export const LONGSHOT_P = 0.2;
export const FAVORITE_P = 0.8;
export const K_GRID = [0.125, 0.25, 0.5, 1, 2] as const;
export const K_LABELS = ["1/8", "1/4", "1/2", "1", "2"] as const;
export const BANKROLL0 = 1000;
export const IS_FRAC = 0.7;
export const MIN_IS = 12;
export const MIN_OOS = 8;
export const MIN_BIN = 8;
export const MIN_MONTHS = 3;
export const HISTORY_WINDOW_SEC = 14 * 86400;
/** CLOB fidelity is in minutes. 1 = 1-minute bars. */
export const FIDELITY_MIN = 1;
export const BAR_1M_SEC = 60;

export type PricePoint = { t: number; p: number };

export type BtSeries = {
  tokenId: string;
  conditionId: string;
  question: string;
  category: string;
  resolved: 0 | 1;
  volume: number;
  createdTs: number;
  closedTs: number;
  points: PricePoint[];
  prints?: PricePoint[];
  barSec?: number;
  noTokenId?: string;
  noPoints?: PricePoint[];
  wxCity?: string;
  wxDate?: string;
  wxTz?: string;
  wxObs?: PricePoint[];
  wxPersistF?: number;
  /** Open-Meteo historical-forecast daily max °F, known before local 08:00. */
  wxFcstF?: number;
  /** Daily PoP 0–1 from the same forecast run. */
  wxPop?: number;
  /** IEM local-day precip inches (p01i sum). Settlement proxy, not used at t0. */
  wxPrecipIn?: number;
};

export type BtTrade = {
  tokenId: string;
  question: string;
  category: string;
  bin: "longshot" | "favorite";
  side: "YES" | "NO";
  t: number;
  yesMid: number;
  tradedPx: number;
  cost: number;
  y: 0 | 1;
  feeRate: number;
  unitPnl: number;
};

export type SplitKind = "IS" | "OOS";

export type SizedTrade = BtTrade & {
  split: SplitKind;
  k: number;
  fStar: number;
  stake: number;
  pnl: number;
  bankrollAfter: number;
};

export type KRow = {
  k: number;
  label: string;
  isReturn: number;
  oosReturn: number;
  minReturn: number;
  isFinal: number;
  oosFinal: number;
  isDd: number;
  oosDd: number;
  isN: number;
  oosN: number;
};

export type BinStat = {
  bin: "longshot" | "favorite";
  n: number;
  hits: number;
  hitRate: number;
  meanP: number;
  meanUnit: number;
};

export type MonthRow = {
  month: string;
  n: number;
  hits: number;
  hitRate: number;
  unitMean: number;
  longshotN: number;
  favoriteN: number;
  priorN: number;
  traded: boolean;
  qNo: number | null;
  qYes: number | null;
  kRet: number[];
};

export type WalkKRow = {
  k: number;
  label: string;
  totalReturn: number;
  worstMonth: number;
  worstMonthKey: string;
  nTraded: number;
  final: number;
  dd: number;
};

export type WalkReport = {
  months: MonthRow[];
  kRows: WalkKRow[];
  robustK: number | null;
  pathBestK: number | null;
  equity: Array<{ month: string; bankroll: number }>;
  usable: boolean;
  reason: string;
  tradedMonths: number;
  unitAfterFirst: number;
};

export type CategoryWalk = {
  category: string;
  n: number;
  longshotN: number;
  favoriteN: number;
  unitMean: number;
  walk: WalkReport;
};

export type TapeKind = "mid12h" | "prints";

export type TapeSummary = {
  kind: TapeKind;
  seriesN: number;
  tradeN: number;
  unitMean: number;
  walk: WalkReport;
  skipped: Record<string, number>;
};

export type BacktestReport = {
  protocol: {
    strategy: "favorite-longshot";
    longshotP: number;
    favoriteP: number;
    kGrid: number[];
    isFrac: number;
    bankroll0: number;
    entry: string;
    tape: string;
    tapeLevel: "1m" | "12h";
    swept: string;
    locked: string[];
  };
  seriesN: number;
  tapeN: number;
  minuteN: number;
  tradeN: number;
  skipped: Record<string, number>;
  isN: number;
  oosN: number;
  splitAt: number | null;
  bins: { is: BinStat[]; oos: BinStat[]; all: BinStat[] };
  qIs: { longshot: number | null; favorite: number | null };
  unit: { isMean: number; oosMean: number; allMean: number };
  rows: KRow[];
  robustK: number | null;
  isBestK: number | null;
  oosBestK: number | null;
  overfitGap: number | null;
  usable: boolean;
  reason: string;
  equity: Array<{ t: number; bankroll: number; split: SplitKind }>;
  trades: Array<BtTrade & { split: SplitKind }>;
  walk: WalkReport;
  categories: CategoryWalk[];
  printTape: TapeSummary | null;
};

export function monthKey(ts: number): string {
  const d = new Date(ts * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

/** Drop consecutive flat prints. Keeps 1-minute timing of each price change. */
export function compactBars(points: PricePoint[], eps = 1e-6): PricePoint[] {
  if (points.length <= 2) return points;
  const out: PricePoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = out[out.length - 1];
    if (Math.abs(points[i].p - prev.p) > eps) out.push(points[i]);
  }
  const last = points[points.length - 1];
  const tail = out[out.length - 1];
  if (tail.t !== last.t || Math.abs(tail.p - last.p) > eps) out.push(last);
  return out;
}

export function isMinuteBars(points: PricePoint[], barSec?: number): boolean {
  if (barSec != null && barSec > 0) return barSec <= BAR_1M_SEC + 15;
  if (points.length < 2) return false;
  const dt = points[1].t - points[0].t;
  return dt > 0 && dt <= 90;
}

export function extractTrades(series: BtSeries[], skipped?: Record<string, number>): BtTrade[] {
  const skip = skipped ?? {};
  const bump = (k: string) => {
    skip[k] = (skip[k] ?? 0) + 1;
  };
  const out: BtTrade[] = [];
  for (const s of series) {
    if (s.category === "weather") {
      bump("weather_separate");
      continue;
    }
    if (s.resolved !== 0 && s.resolved !== 1) {
      bump("unresolved");
      continue;
    }
    if (!s.points.length) {
      bump("nohist");
      continue;
    }
    const sorted = [...s.points]
      .filter((pt) => Number.isFinite(pt.t) && Number.isFinite(pt.p) && pt.p > 0 && pt.p < 1)
      .sort((a, b) => a.t - b.t);
    if (sorted.length < 2) {
      bump("short_hist");
      continue;
    }
    const windowEnd = s.createdTs + HISTORY_WINDOW_SEC;
    const inWindow = sorted.filter((pt) => pt.t <= windowEnd && pt.t + 86400 < s.closedTs);
    const body = inWindow.length > 1 ? inWindow.slice(1) : inWindow;
    if (!body.length) {
      bump("no_window");
      continue;
    }
    let entry: PricePoint | null = null;
    for (const pt of body) {
      if (pt.p <= 0.01 || pt.p >= 0.99) continue;
      if (pt.p <= LONGSHOT_P || pt.p >= FAVORITE_P) {
        entry = pt;
        break;
      }
    }
    if (!entry) {
      bump("notail");
      continue;
    }
    const bin: "longshot" | "favorite" = entry.p <= LONGSHOT_P ? "longshot" : "favorite";
    const feeRate = feeRateOf(s.category);
    const side: "YES" | "NO" = bin === "favorite" ? "YES" : "NO";
    const tradedPx = side === "YES" ? entry.p : 1 - entry.p;
    const cost = takerCostPerShare(tradedPx, feeRate);
    const won = side === "YES" ? s.resolved : ((1 - s.resolved) as 0 | 1);
    const unitPnl = won - cost;
    out.push({
      tokenId: s.tokenId,
      question: s.question,
      category: s.category,
      bin,
      side,
      t: entry.t,
      yesMid: entry.p,
      tradedPx,
      cost,
      y: s.resolved,
      feeRate,
      unitPnl,
    });
  }
  out.sort((a, b) => a.t - b.t || a.tokenId.localeCompare(b.tokenId));
  return out;
}

export function timeSplit<T extends { t: number }>(
  rows: T[],
  frac = IS_FRAC,
): { is: T[]; oos: T[]; splitAt: number | null } {
  if (!rows.length) return { is: [], oos: [], splitAt: null };
  const nIs = Math.max(1, Math.floor(rows.length * frac));
  if (nIs >= rows.length) {
    return { is: rows, oos: [], splitAt: rows[rows.length - 1]?.t ?? null };
  }
  return {
    is: rows.slice(0, nIs),
    oos: rows.slice(nIs),
    splitAt: rows[nIs].t,
  };
}

export function binStats(rows: BtTrade[]): BinStat[] {
  const bins: Array<"longshot" | "favorite"> = ["longshot", "favorite"];
  return bins.map((bin) => {
    const xs = rows.filter((r) => r.bin === bin);
    const n = xs.length;
    const hits = xs.reduce((a, r) => a + (r.bin === "longshot" ? 1 - r.y : r.y), 0);
    const meanP = n ? xs.reduce((a, r) => a + r.yesMid, 0) / n : 0;
    const meanUnit = n ? xs.reduce((a, r) => a + r.unitPnl, 0) / n : 0;
    return { bin, n, hits, hitRate: n ? hits / n : 0, meanP, meanUnit };
  });
}

/** Side-probability estimated on IS only. Null if the bin is too small. */
export function isImpliedQ(isTrades: BtTrade[]): { longshot: number | null; favorite: number | null } {
  const ls = isTrades.filter((t) => t.bin === "longshot");
  const fv = isTrades.filter((t) => t.bin === "favorite");
  const qNo = ls.length >= MIN_BIN ? 1 - ls.reduce((a, t) => a + t.y, 0) / ls.length : null;
  const qYes = fv.length >= MIN_BIN ? fv.reduce((a, t) => a + t.y, 0) / fv.length : null;
  return { longshot: qNo, favorite: qYes };
}

export function simulate(
  trades: BtTrade[],
  k: number,
  q: { longshot: number | null; favorite: number | null },
  bankroll0 = BANKROLL0,
): { final: number; ret: number; dd: number; n: number; path: SizedTrade[] } {
  let B = bankroll0;
  let peak = bankroll0;
  let dd = 0;
  const path: SizedTrade[] = [];
  for (const tr of trades) {
    const qSide = tr.bin === "longshot" ? q.longshot : q.favorite;
    const fStar = qSide == null ? 0 : kellyBuyYesAfterFee(qSide, tr.tradedPx, tr.feeRate);
    const f = Math.min(1, Math.max(0, k * fStar));
    const stake = f * B;
    const shares = tr.cost > 0 ? stake / tr.cost : 0;
    const pnl = shares * tr.unitPnl;
    B = Math.max(0, B + pnl);
    peak = Math.max(peak, B);
    dd = Math.max(dd, peak > 0 ? (peak - B) / peak : 0);
    path.push({
      ...tr,
      split: "IS",
      k,
      fStar,
      stake,
      pnl,
      bankrollAfter: B,
    });
  }
  return { final: B, ret: bankroll0 > 0 ? B / bankroll0 - 1 : 0, dd, n: trades.length, path };
}

export function pickRobustK(rows: KRow[]): number | null {
  if (!rows.length) return null;
  let best: KRow | null = null;
  for (const r of rows) {
    if (!best || r.minReturn > best.minReturn) best = r;
  }
  if (!best) return null;
  if (best.minReturn < 0) return 0;
  return best.k;
}

export function groupByMonth(trades: BtTrade[]): Map<string, BtTrade[]> {
  const map = new Map<string, BtTrade[]>();
  for (const tr of trades) {
    const key = monthKey(tr.t);
    const list = map.get(key);
    if (list) list.push(tr);
    else map.set(key, [tr]);
  }
  return map;
}

/** Inclusive UTC calendar months from start through end. No holes. */
export function monthSpan(start: string, end: string): string[] {
  const parse = (s: string) => {
    const [y, m] = s.split("-").map(Number);
    return { y, m };
  };
  const a = parse(start);
  const b = parse(end);
  if (!a.y || !a.m || !b.y || !b.m) return [];
  const out: string[] = [];
  let y = a.y;
  let m = a.m;
  while (y < b.y || (y === b.y && m <= b.m)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export function prevMonthKey(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Last instant of a UTC calendar month, for Gamma start_date_max. */
export function utcMonthEndIso(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ym}-${String(last).padStart(2, "0")}T23:59:59Z`;
}

/** Calendar months in [first, last] that have zero trades. */
export function emptyMonths(trades: BtTrade[]): string[] {
  const grouped = groupByMonth(trades);
  const keys = [...grouped.keys()].sort();
  if (!keys.length) return [];
  return monthSpan(keys[0], keys[keys.length - 1]).filter((m) => !(grouped.get(m)?.length));
}

/** Hole month plus the previous month (14-day entry window can spill). */
export function focusHarvestMonths(holes: string[]): string[] {
  const set = new Set<string>();
  for (const m of holes) {
    set.add(m);
    set.add(prevMonthKey(m));
  }
  return [...set].sort();
}

export function walkForwardMonthly(
  trades: BtTrade[],
  opts?: { kGrid?: readonly number[]; bankroll0?: number },
): WalkReport {
  const kGrid = [...(opts?.kGrid ?? K_GRID)];
  const bankroll0 = opts?.bankroll0 ?? BANKROLL0;
  const grouped = groupByMonth(trades);
  const keys = [...grouped.keys()].sort();
  const months = keys.length ? monthSpan(keys[0], keys[keys.length - 1]) : [];
  const bank: number[] = kGrid.map(() => bankroll0);
  const peak: number[] = kGrid.map(() => bankroll0);
  const dd: number[] = kGrid.map(() => 0);
  const worst: Array<{ v: number; key: string }> = kGrid.map(() => ({
    v: Number.POSITIVE_INFINITY,
    key: "",
  }));
  const nTradedK: number[] = kGrid.map(() => 0);
  const monthRows: MonthRow[] = [];
  const equity: Array<{ month: string; bankroll: number }> = [];

  let prior: BtTrade[] = [];
  const afterFirst: BtTrade[] = [];

  for (const month of months) {
    const current = grouped.get(month) ?? [];
    const q = isImpliedQ(prior);
    const canTrade = prior.length >= MIN_IS && (q.longshot != null || q.favorite != null);
    const hits = current.reduce((a, t) => a + (t.bin === "longshot" ? 1 - t.y : t.y), 0);
    const unitMean = current.length ? current.reduce((a, t) => a + t.unitPnl, 0) / current.length : 0;
    const kRet: number[] = [];
    for (let i = 0; i < kGrid.length; i++) {
      const start = bank[i];
      if (!canTrade || start <= 1 || current.length === 0) {
        kRet.push(0);
        continue;
      }
      const sim = simulate(current, kGrid[i], q, start);
      bank[i] = sim.final;
      peak[i] = Math.max(peak[i], bank[i]);
      dd[i] = Math.max(dd[i], peak[i] > 0 ? (peak[i] - bank[i]) / peak[i] : 0);
      const ret = start > 0 ? sim.final / start - 1 : 0;
      kRet.push(ret);
      nTradedK[i] += 1;
      if (ret < worst[i].v) worst[i] = { v: ret, key: month };
    }
    if (canTrade && current.length) afterFirst.push(...current);
    monthRows.push({
      month,
      n: current.length,
      hits,
      hitRate: current.length ? hits / current.length : 0,
      unitMean,
      longshotN: current.filter((t) => t.bin === "longshot").length,
      favoriteN: current.filter((t) => t.bin === "favorite").length,
      priorN: prior.length,
      traded: canTrade && current.length > 0,
      qNo: q.longshot,
      qYes: q.favorite,
      kRet,
    });
    prior = prior.concat(current);
  }

  const kRows: WalkKRow[] = kGrid.map((k, i) => ({
    k,
    label: K_LABELS[i] ?? String(k),
    totalReturn: bankroll0 > 0 ? bank[i] / bankroll0 - 1 : 0,
    worstMonth: nTradedK[i] ? worst[i].v : 0,
    worstMonthKey: worst[i].key,
    nTraded: nTradedK[i],
    final: bank[i],
    dd: dd[i],
  }));

  const tradedMonths = monthRows.filter((m) => m.traded).length;
  const unitAfterFirst = afterFirst.length
    ? afterFirst.reduce((a, t) => a + t.unitPnl, 0) / afterFirst.length
    : 0;
  const usable = tradedMonths >= MIN_MONTHS;
  let robustK: number | null = null;
  let pathBestK: number | null = null;
  let reason = "";
  if (!usable) {
    reason = `滚动月份不够：有先验后实际下单的月份 ${tradedMonths}（要 ≥${MIN_MONTHS}）。不报最佳比重。`;
  } else {
    pathBestK = kRows.reduce((a, b) => (a.totalReturn >= b.totalReturn ? a : b)).k;
    let best = kRows[0];
    for (const r of kRows) {
      if (r.worstMonth > best.worstMonth || (r.worstMonth === best.worstMonth && r.totalReturn > best.totalReturn)) {
        best = r;
      }
    }
    robustK = unitAfterFirst <= 0 || best.worstMonth < 0 ? 0 : best.k;
    reason =
      robustK === 0
        ? unitAfterFirst <= 0
          ? "按月滚动后，去掉首月（无先验）的等权均值为负。边不成立，k = 0。"
          : `最差月份 ${best.worstMonthKey} 为 ${kLabel(best.k)} 仍是负的。稳健 k = 0。`
        : `按月滚动稳健 k = ${kLabel(robustK)}：最大化最差月份，而不是整段路径最高。`;
  }

  const shownK = robustK && robustK > 0 ? robustK : 0;
  const shown = shownK > 0 ? kGrid.indexOf(shownK as (typeof K_GRID)[number]) : -1;
  let walkB = bankroll0;
  for (const row of monthRows) {
    if (shown >= 0) walkB = walkB * (1 + (row.kRet[shown] ?? 0));
    equity.push({ month: row.month, bankroll: Number(walkB.toFixed(4)) });
  }

  return {
    months: monthRows,
    kRows,
    robustK,
    pathBestK,
    equity,
    usable,
    reason,
    tradedMonths,
    unitAfterFirst,
  };
}

export function walkByCategory(
  trades: BtTrade[],
  opts?: { kGrid?: readonly number[]; bankroll0?: number },
): CategoryWalk[] {
  const grouped = new Map<string, BtTrade[]>();
  for (const tr of trades) {
    const list = grouped.get(tr.category);
    if (list) list.push(tr);
    else grouped.set(tr.category, [tr]);
  }
  const out: CategoryWalk[] = [];
  for (const [category, rows] of grouped) {
    const sorted = [...rows].sort((a, b) => a.t - b.t || a.tokenId.localeCompare(b.tokenId));
    const unitMean = sorted.reduce((a, t) => a + t.unitPnl, 0) / sorted.length;
    out.push({
      category,
      n: sorted.length,
      longshotN: sorted.filter((t) => t.bin === "longshot").length,
      favoriteN: sorted.filter((t) => t.bin === "favorite").length,
      unitMean,
      walk: walkForwardMonthly(sorted, opts),
    });
  }
  out.sort((a, b) => b.n - a.n);
  return out;
}

export function runFavoriteLongshot(
  series: BtSeries[],
  opts?: { kGrid?: readonly number[]; bankroll0?: number },
): BacktestReport {
  const kGrid = [...(opts?.kGrid ?? K_GRID)];
  const bankroll0 = opts?.bankroll0 ?? BANKROLL0;
  const skipped: Record<string, number> = {};
  const directional = series.filter((s) => s.category !== "weather");
  const minuteSeries = directional.filter((s) => isMinuteBars(s.points, s.barSec));
  const tapeLevel: "1m" | "12h" = minuteSeries.length >= MIN_IS ? "1m" : "12h";
  const used = tapeLevel === "1m" ? minuteSeries : directional;
  const trades = extractTrades(used, skipped);
  const { is, oos, splitAt } = timeSplit(trades);
  const qIs = isImpliedQ(is);
  const unitIs = is.length ? is.reduce((a, t) => a + t.unitPnl, 0) / is.length : 0;
  const unitOos = oos.length ? oos.reduce((a, t) => a + t.unitPnl, 0) / oos.length : 0;
  const unitAll = trades.length ? trades.reduce((a, t) => a + t.unitPnl, 0) / trades.length : 0;
  const walk = walkForwardMonthly(trades, { kGrid, bankroll0 });
  const categories = walkByCategory(trades, { kGrid, bankroll0 });

  const printSkipped: Record<string, number> = {};
  const printSeries = series
    .filter((s) => (s.prints?.length ?? 0) >= 2)
    .map((s) => ({ ...s, points: s.prints as PricePoint[] }));
  const printTrades = printSeries.length ? extractTrades(printSeries, printSkipped) : [];
  const printWalk = printTrades.length ? walkForwardMonthly(printTrades, { kGrid, bankroll0 }) : null;
  const printTape: TapeSummary | null = printWalk
    ? {
        kind: "prints",
        seriesN: printSeries.length,
        tradeN: printTrades.length,
        unitMean: printTrades.reduce((a, t) => a + t.unitPnl, 0) / printTrades.length,
        walk: printWalk,
        skipped: printSkipped,
      }
    : null;

  const rows: KRow[] = kGrid.map((k, i) => {
    const isSim = simulate(is, k, qIs, bankroll0);
    const oosSim = simulate(oos, k, qIs, bankroll0);
    return {
      k,
      label: K_LABELS[i] ?? String(k),
      isReturn: isSim.ret,
      oosReturn: oosSim.ret,
      minReturn: Math.min(isSim.ret, oosSim.ret),
      isFinal: isSim.final,
      oosFinal: oosSim.final,
      isDd: isSim.dd,
      oosDd: oosSim.dd,
      isN: is.length,
      oosN: oos.length,
    };
  });

  const splitUsable = is.length >= MIN_IS && oos.length >= MIN_OOS;
  // Conclusion comes from monthly walk-forward, not the single 70/30 cut.
  const usable = walk.usable;
  const robustK = walk.robustK;
  const isBestK = rows.length ? rows.reduce((a, b) => (a.isReturn >= b.isReturn ? a : b)).k : null;
  const oosBestK = rows.length ? rows.reduce((a, b) => (a.oosReturn >= b.oosReturn ? a : b)).k : null;
  const isBestRow = rows.find((r) => r.k === isBestK);
  const overfitGap =
    isBestRow && walk.pathBestK != null
      ? (walk.kRows.find((r) => r.k === walk.pathBestK)?.totalReturn ?? 0) -
        (walk.kRows.find((r) => r.k === (robustK ?? 0))?.totalReturn ?? 0)
      : null;

  const kUse = robustK && robustK > 0 ? robustK : 0.25;
  const isPath = simulate(is, kUse, qIs, bankroll0).path.map((p) => ({
    t: p.t,
    bankroll: p.bankrollAfter,
    split: "IS" as const,
  }));
  const oosStart = isPath.length ? isPath[isPath.length - 1].bankroll : bankroll0;
  const oosPath = simulate(oos, kUse, qIs, oosStart).path.map((p) => ({
    t: p.t,
    bankroll: p.bankrollAfter,
    split: "OOS" as const,
  }));

  let reason = walk.reason;
  if (tapeLevel === "1m") {
    reason += ` 主带 1 分钟中间价，${used.length}/${directional.length} 条。`;
  } else {
    reason += ` 1 分钟序列 ${minuteSeries.length}，不足 ${MIN_IS}，本轮仍用 12h。`;
  }
  if (splitUsable && isBestK != null && robustK != null && isBestK !== robustK) {
    reason += ` 单次切分的样本内最优 k=${kLabel(isBestK)} 不作数。`;
  }
  const liveCats = categories.filter((c) => c.walk.usable && (c.walk.robustK ?? 0) > 0);
  reason += liveCats.length
    ? ` 混合样本不下单。分板块观察：${liveCats.map((c) => `${c.category} k=${kLabel(c.walk.robustK as number)}`).join("、")}。`
    : " 分板块后仍没有可下单的稳健 k。";
  if (printTape) {
    const pk = printTape.walk.robustK;
    reason += ` 成交级对照稳健 k=${pk == null ? "n/a" : pk === 0 ? "0" : kLabel(pk)}，等权 ${((printTape.walk.unitAfterFirst || printTape.unitMean) * 100).toFixed(1)}¢。`;
  }

  return {
    protocol: {
      strategy: "favorite-longshot",
      longshotP: LONGSHOT_P,
      favoriteP: FAVORITE_P,
      kGrid,
      isFrac: IS_FRAC,
      bankroll0,
      entry: "首 14 天、去掉第一根 1 分钟 K 后首次落入 20¢/80¢ 分箱",
      tape: "主带：CLOB 1 分钟中间价。对照：Data API taker 成交价（不是盘口）。",
      tapeLevel,
      swept: "Kelly 乘数 k",
      locked: [
        "分箱 20¢ / 80¢",
        "每市场一笔",
        "1 分钟中间价 + taker 费",
        "按入场自然月滚动，当月 q 只用此前月份",
        "日历月连续；空月按开盘日补采集，补不上才记 0 笔",
        "k 不在当月重估",
        "q 与 k 按板块单独估，禁止混盘当结论",
        "70/30 切分只作对照",
      ],
    },
    seriesN: directional.length,
    tapeN: used.length,
    minuteN: minuteSeries.length,
    tradeN: trades.length,
    skipped,
    isN: is.length,
    oosN: oos.length,
    splitAt,
    bins: { is: binStats(is), oos: binStats(oos), all: binStats(trades) },
    qIs,
    unit: { isMean: unitIs, oosMean: unitOos, allMean: unitAll },
    rows,
    robustK,
    isBestK,
    oosBestK,
    overfitGap,
    usable,
    reason,
    equity: [...isPath, ...oosPath],
    trades: [
      ...is.map((t) => ({ ...t, split: "IS" as const })),
      ...oos.map((t) => ({ ...t, split: "OOS" as const })),
    ],
    walk,
    categories,
    printTape,
  };
}

export function kLabel(k: number): string {
  const i = K_GRID.indexOf(k as (typeof K_GRID)[number]);
  if (i >= 0) return K_LABELS[i];
  if (k === 0) return "0";
  return String(k);
}
