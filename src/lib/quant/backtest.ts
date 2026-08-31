/**
 * Favorite-longshot reversal backtest.
 *
 * Locked a priori (not swept — sweeping these is overfitting):
 *   longshot: first mid ≤ 0.20 in the first 14 days → buy NO
 *   favorite: first mid ≥ 0.80 in the first 14 days → buy YES
 *   one trade per market, mid + official taker fee, hold to resolution
 *   IS = earliest 70% of trades by entry time; q estimated on IS only
 *
 * Swept: Kelly multiplier k ∈ {1/8, 1/4, 1/2, 1, 2}
 * Robust k = argmax min(IS return, OOS return), not argmax IS.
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
export const HISTORY_WINDOW_SEC = 14 * 86400;
export const FIDELITY_MIN = 720;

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

export type BacktestReport = {
  protocol: {
    strategy: "favorite-longshot";
    longshotP: number;
    favoriteP: number;
    kGrid: number[];
    isFrac: number;
    bankroll0: number;
    entry: string;
    swept: string;
    locked: string[];
  };
  seriesN: number;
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
};

export function extractTrades(series: BtSeries[], skipped?: Record<string, number>): BtTrade[] {
  const skip = skipped ?? {};
  const bump = (k: string) => {
    skip[k] = (skip[k] ?? 0) + 1;
  };
  const out: BtTrade[] = [];
  for (const s of series) {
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
  return { final: B, ret: B / bankroll0 - 1, dd, n: trades.length, path };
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

export function runFavoriteLongshot(
  series: BtSeries[],
  opts?: { kGrid?: readonly number[]; bankroll0?: number },
): BacktestReport {
  const kGrid = [...(opts?.kGrid ?? K_GRID)];
  const bankroll0 = opts?.bankroll0 ?? BANKROLL0;
  const skipped: Record<string, number> = {};
  const trades = extractTrades(series, skipped);
  const { is, oos, splitAt } = timeSplit(trades);
  const qIs = isImpliedQ(is);
  const unitIs = is.length ? is.reduce((a, t) => a + t.unitPnl, 0) / is.length : 0;
  const unitOos = oos.length ? oos.reduce((a, t) => a + t.unitPnl, 0) / oos.length : 0;
  const unitAll = trades.length ? trades.reduce((a, t) => a + t.unitPnl, 0) / trades.length : 0;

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

  const usable = is.length >= MIN_IS && oos.length >= MIN_OOS;
  let reason = "";
  if (!usable) {
    reason = `样本不够：样本内 ${is.length}（要 ≥${MIN_IS}），样本外 ${oos.length}（要 ≥${MIN_OOS}）。不报最佳比重。`;
  } else if (qIs.longshot == null && qIs.favorite == null) {
    reason = `两个分箱在样本内都不足 ${MIN_BIN} 笔，Kelly 为 0。`;
  } else if (unitOos <= 0) {
    reason = "等权每笔样本外均值为负：边不成立，比重扫出来也没有用。稳健 k = 0。";
  }

  const robustK = !usable ? null : unitOos <= 0 ? 0 : pickRobustK(rows);
  const isBestK = rows.length ? rows.reduce((a, b) => (a.isReturn >= b.isReturn ? a : b)).k : null;
  const oosBestK = rows.length ? rows.reduce((a, b) => (a.oosReturn >= b.oosReturn ? a : b)).k : null;
  const isBestRow = rows.find((r) => r.k === isBestK);
  const overfitGap =
    isBestRow && isBestK != null && robustK != null ? isBestRow.oosReturn - (rows.find((r) => r.k === robustK)?.oosReturn ?? 0) : null;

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

  if (usable && !reason) {
    const rk = robustK ?? 0;
    reason =
      rk === 0
        ? "稳健规则给出 k = 0：样本内与样本外的较差一侧为负，不加仓。"
        : `稳健 k = ${kLabel(rk)}（最大化 min(样本内, 样本外)）。样本内最优 k 不当作结论。`;
  }

  return {
    protocol: {
      strategy: "favorite-longshot",
      longshotP: LONGSHOT_P,
      favoriteP: FAVORITE_P,
      kGrid,
      isFrac: IS_FRAC,
      bankroll0,
      entry: "首 14 天、去掉第一根 K 后首次落入 20¢/80¢ 分箱的中间价",
      swept: "Kelly 乘数 k",
      locked: [
        "分箱 20¢ / 80¢",
        "每市场一笔",
        "中间价 + taker 费",
        "按入场时间 70/30 切样本",
        "q 只用样本内命中率",
      ],
    },
    seriesN: series.length,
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
  };
}

export function kLabel(k: number): string {
  const i = K_GRID.indexOf(k as (typeof K_GRID)[number]);
  if (i >= 0) return K_LABELS[i];
  if (k === 0) return "0";
  return String(k);
}
