/**
 * Mode-5 filters on the same 1-minute + settlement tape as favorite-longshot.
 * Locked a priori from the catalog, not swept.
 *
 * nothing-ever: non-sports standalone, first mid in (15¢, 85¢) → buy NO, hold to Y.
 * near-end: last bar 1–6 minutes before close, yes mid in [90¢, 98¢] → buy YES.
 */
import { feeRateOf, takerCostPerShare } from "./engine.ts";
import { monthKey, type BtSeries } from "./backtest.ts";

export const NEVER_LO = 0.15;
export const NEVER_HI = 0.85;
export const NEAR_LO = 0.9;
export const NEAR_HI = 0.98;
export const NEAR_MIN_SEC = 60;
export const NEAR_MAX_SEC = 360;

export type VariantTrade = {
  tokenId: string;
  question: string;
  category: string;
  variant: "nothing-ever" | "near-end";
  side: "YES" | "NO";
  t: number;
  px: number;
  cost: number;
  y: 0 | 1;
  unitPnl: number;
  month: string;
};

export type VariantReport = {
  variant: "nothing-ever" | "near-end";
  tradeN: number;
  sameMean: number | null;
  months: number;
  reason: string;
  byMonth: Array<{ month: string; n: number; mean: number }>;
};

function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function summarize(variant: VariantReport["variant"], trades: VariantTrade[]): VariantReport {
  const months = new Map<string, number[]>();
  for (const t of trades) {
    const bag = months.get(t.month) ?? [];
    bag.push(t.unitPnl);
    months.set(t.month, bag);
  }
  const byMonth = [...months.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, xs]) => ({ month, n: xs.length, mean: mean(xs) ?? 0 }));
  return {
    variant,
    tradeN: trades.length,
    sameMean: mean(trades.map((t) => t.unitPnl)),
    months: byMonth.length,
    reason:
      trades.length < 8
        ? `样本 ${trades.length}，不足 8。`
        : `等权 ${((mean(trades.map((t) => t.unitPnl)) ?? 0) * 100).toFixed(1)}¢`,
    byMonth,
  };
}

export function extractNothingEver(series: BtSeries[]): VariantTrade[] {
  const out: VariantTrade[] = [];
  for (const s of series) {
    if (s.category === "sports" || s.category === "weather") continue;
    if (s.resolved !== 0 && s.resolved !== 1) continue;
    const sorted = [...s.points]
      .filter((pt) => Number.isFinite(pt.t) && pt.p > 0 && pt.p < 1)
      .sort((a, b) => a.t - b.t);
    if (sorted.length < 2) continue;
    const entry = sorted.find((pt) => pt.p > NEVER_LO && pt.p < NEVER_HI);
    if (!entry) continue;
    const noPx = s.noPoints?.length
      ? [...s.noPoints].sort((a, b) => a.t - b.t).find((p) => Math.abs(p.t - entry.t) <= 90)?.p
      : 1 - entry.p;
    if (noPx == null || noPx <= 0.01 || noPx >= 0.99) continue;
    const fee = feeRateOf(s.category);
    const cost = takerCostPerShare(noPx, fee);
    const won = (1 - s.resolved) as 0 | 1;
    out.push({
      tokenId: s.tokenId,
      question: s.question,
      category: s.category,
      variant: "nothing-ever",
      side: "NO",
      t: entry.t,
      px: noPx,
      cost,
      y: won,
      unitPnl: won - cost,
      month: monthKey(entry.t),
    });
  }
  return out;
}

export function extractNearEnd(series: BtSeries[]): VariantTrade[] {
  const out: VariantTrade[] = [];
  for (const s of series) {
    if (s.resolved !== 0 && s.resolved !== 1) continue;
    const sorted = [...s.points]
      .filter((pt) => Number.isFinite(pt.t) && pt.p > 0 && pt.p < 1)
      .sort((a, b) => a.t - b.t);
    if (!sorted.length || !s.closedTs) continue;
    const left = s.closedTs - sorted[sorted.length - 1].t;
    if (left < NEAR_MIN_SEC || left > NEAR_MAX_SEC) continue;
    const entry = sorted[sorted.length - 1];
    if (entry.p < NEAR_LO || entry.p > NEAR_HI) continue;
    const fee = feeRateOf(s.category);
    const cost = takerCostPerShare(entry.p, fee);
    out.push({
      tokenId: s.tokenId,
      question: s.question,
      category: s.category,
      variant: "near-end",
      side: "YES",
      t: entry.t,
      px: entry.p,
      cost,
      y: s.resolved,
      unitPnl: s.resolved - cost,
      month: monthKey(entry.t),
    });
  }
  return out;
}

export function runNothingEver(series: BtSeries[]): VariantReport {
  return summarize("nothing-ever", extractNothingEver(series));
}

export function runNearEnd(series: BtSeries[]): VariantReport {
  return summarize("near-end", extractNearEnd(series));
}
