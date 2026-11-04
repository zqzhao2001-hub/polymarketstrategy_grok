/**
 * Orbit quant engine — prediction-market math used by every kernel.
 *
 * Polymarket taker fee (official):
 *   fee = C × feeRate × p × (1 − p)
 * Makers pay 0. Peak at p = 0.50 equals feeRate / 4 per share.
 *
 * Binary YES share pays $1 if event happens. Buying YES at p:
 *   gross edge = q − p
 *   net edge   = q − p − feeRate·p·(1−p)
 * Kelly (bankroll fraction, even-payoff rewritten):
 *   f* = (q − p) / (1 − p)   only if q > p
 */

export const FEE_RATE: Record<string, number> = {
  crypto: 0.07,
  sports: 0.05,
  weather: 0.05,
  finance: 0.04,
  politics: 0.04,
  world: 0.04,
  tech: 0.04,
  culture: 0.05,
  science: 0.05,
  cross: 0.05,
  infra: 0.04,
};

export const MAKER_REBATE: Record<string, number> = {
  crypto: 0.2,
  sports: 0.15,
  weather: 0.25,
  finance: 0.25,
  politics: 0.25,
  world: 0.25,
  tech: 0.25,
  culture: 0.25,
  science: 0.25,
  cross: 0.2,
  infra: 0.25,
};

export function feeRateOf(category: string): number {
  return FEE_RATE[category] ?? 0.05;
}

export function clampProb(x: number, lo = 1e-6, hi = 1 - 1e-6): number {
  if (!Number.isFinite(x)) return lo;
  return Math.min(hi, Math.max(lo, x));
}

export function takerFee(shares: number, p: number, feeRate: number): number {
  const px = clampProb(p);
  return Math.max(0, shares) * feeRate * px * (1 - px);
}

/** USD paid per share including taker fee. Official fee is 5 d.p.; do not round to cents. */
export function feePerShare(p: number, feeRate: number): number {
  const px = clampProb(p);
  return feeRate * px * (1 - px);
}

export function takerCostPerShare(p: number, feeRate: number): number {
  return clampProb(p) + feePerShare(p, feeRate);
}

export function peakFeePerShare(feeRate: number): number {
  return feeRate * 0.25;
}

export function netEdgeBuyYes(q: number, p: number, feeRate: number): number {
  const pp = clampProb(p);
  const qq = clampProb(q);
  return qq - pp - feeRate * pp * (1 - pp);
}

export function netEdgeBuyNo(qYes: number, yesPrice: number, feeRate: number): number {
  const noPrice = 1 - clampProb(yesPrice);
  const qNo = 1 - clampProb(qYes);
  return qNo - noPrice - feeRate * noPrice * (1 - noPrice);
}

export function breakevenQ(p: number, feeRate: number): number {
  const pp = clampProb(p);
  return pp + feeRate * pp * (1 - pp);
}

/** Full Kelly ignoring fees. Prefer kellyBuyYesAfterFee. */
export function kellyBuyYes(q: number, p: number): number {
  const pp = clampProb(p);
  const qq = clampProb(q);
  if (qq <= pp) return 0;
  return Math.min(1, (qq - pp) / (1 - pp));
}

/** Stake fraction after fee. Cost c = p + feeRate·p·(1−p). f* = (q − c) / (1 − c). */
export function kellyBuyYesAfterFee(q: number, p: number, feeRate: number): number {
  const c = takerCostPerShare(p, feeRate);
  const qq = clampProb(q);
  if (qq <= c || c >= 1) return 0;
  return Math.min(1, (qq - c) / (1 - c));
}

export function halfKelly(q: number, p: number): number {
  return kellyBuyYes(q, p) / 2;
}

export function halfKellyAfterFee(q: number, p: number, feeRate: number): number {
  return kellyBuyYesAfterFee(q, p, feeRate) / 2;
}

export function brier(p: number, y: 0 | 1): number {
  return (clampProb(p) - y) ** 2;
}

export function logLoss(p: number, y: 0 | 1): number {
  const q = y === 1 ? clampProb(p) : 1 - clampProb(p);
  return -Math.log(q);
}

/** 0 at a coin-flip quote, 1 at a locked 0/1 quote. */
export function sharpness(p: number): number {
  const pp = clampProb(p);
  return 1 - 4 * pp * (1 - pp);
}

export function complementGap(yesAsk: number, noAsk: number): number {
  return 1 - yesAsk - noAsk;
}

export function complementNet(yesAsk: number, noAsk: number, feeRate: number): number {
  const gap = complementGap(yesAsk, noAsk);
  const fees = feePerShare(yesAsk, feeRate) + feePerShare(noAsk, feeRate);
  return gap - fees;
}

export type BookLevel = { px: number; sz: number };

export type WalkResult =
  | { ok: true; filled: number; vwap: number; fee: number; cost: number }
  | { ok: false; filled: number; vwap: number; fee: number; cost: number };

/**
 * Walk asks. FOK: all-or-nothing. FAK: keep partial.
 * depthFrac: only this fraction of displayed size is treated as takeable.
 */
export function walkAsks(
  levels: BookLevel[],
  shares: number,
  feeRate: number,
  mode: "FOK" | "FAK",
  depthFrac = 0.2,
): WalkResult {
  const want = Math.max(0, shares);
  let filled = 0;
  let notional = 0;
  for (const lvl of levels) {
    if (!(lvl.px > 0) || !(lvl.sz > 0)) continue;
    const take = Math.min(want - filled, lvl.sz * depthFrac);
    if (take <= 0) continue;
    notional += take * lvl.px;
    filled += take;
    if (filled >= want - 1e-12) break;
  }
  if (filled <= 0) return { ok: false, filled: 0, vwap: 0, fee: 0, cost: 0 };
  const vwap = notional / filled;
  const fee = takerFee(filled, vwap, feeRate);
  const cost = notional + fee;
  const ok = mode === "FAK" ? filled > 0 : filled + 1e-9 >= want;
  return { ok, filled, vwap, fee, cost };
}

export type LegState =
  | "idle"
  | "sent"
  | "filled"
  | "partial"
  | "rejected"
  | "hedging"
  | "flat"
  | "expired";

export type TwoLegPlan = {
  /** Same-timestamp taker bound. Not a live PnL. */
  theoreticalNetPerShare: number;
  size: number;
  rejectReason: string | null;
  /** Arb size is depth/ruin capped. Kelly does not apply. */
  sizing: "min_depth_not_kelly";
};

export function planComplementTaker(input: {
  yesAsk: number;
  noAsk: number;
  yesDepth: number;
  noDepth: number;
  feeRate: number;
  minNet: number;
  sharesCap: number;
  depthFrac?: number;
}): TwoLegPlan {
  const frac = input.depthFrac ?? 0.2;
  const theoreticalNetPerShare = complementNet(input.yesAsk, input.noAsk, input.feeRate);
  const size = Math.min(
    input.yesDepth * frac,
    input.noDepth * frac,
    input.sharesCap,
  );
  if (theoreticalNetPerShare < input.minNet) {
    return {
      theoreticalNetPerShare,
      size: 0,
      rejectReason: "费后净边低于阈值",
      sizing: "min_depth_not_kelly",
    };
  }
  if (size < 5) {
    return {
      theoreticalNetPerShare,
      size: 0,
      rejectReason: "短板深度不足 5 份",
      sizing: "min_depth_not_kelly",
    };
  }
  return {
    theoreticalNetPerShare,
    size,
    rejectReason: null,
    sizing: "min_depth_not_kelly",
  };
}

/** Residual after one leg fills. Always use live ask/bid, never 1−p. */
export function oneLegResidual(input: {
  filledSide: "YES" | "NO";
  filledVwap: number;
  filledFeePerShare: number;
  otherAsk: number;
  filledBid: number;
  feeRate: number;
}): { takeOther: number; sellFilled: number; best: "take_other" | "sell_filled" } {
  const c = input.filledVwap + input.filledFeePerShare;
  const takeOther = c + takerCostPerShare(input.otherAsk, input.feeRate) - 1;
  const sellPx = input.filledBid;
  const sellFee = feePerShare(sellPx, input.feeRate);
  const sellFilled = c - (sellPx - sellFee);
  return {
    takeOther,
    sellFilled,
    best: takeOther <= sellFilled ? "take_other" : "sell_filled",
  };
}

export function mergeNet(yesBid: number, noBid: number, feeRate: number): number {
  const gross = yesBid + noBid - 1;
  const fees = feePerShare(yesBid, feeRate) + feePerShare(noBid, feeRate);
  return gross - fees;
}

/** A ⇒ B: buy NO_A and YES_B. Payoff is ≥ 1 on every feasible world. */
export function implicationNet(noAskA: number, yesAskB: number, feeRate: number): number {
  return 1 - noAskA - yesAskB - feePerShare(noAskA, feeRate) - feePerShare(yesAskB, feeRate);
}

/**
 * NegRisk convert: 1 NO_A → YES of every other outcome.
 * Sell the received YES at bid. Adapter is one-way (NO → YES).
 */
export function convertNet(noAsk: number, otherYesBids: number[], feeRate: number): number {
  if (!otherYesBids.length) return Number.NEGATIVE_INFINITY;
  const proceeds = otherYesBids.reduce((a, b) => a + b, 0);
  const sellFees = otherYesBids.reduce((a, p) => a + feePerShare(p, feeRate), 0);
  return proceeds - noAsk - feePerShare(noAsk, feeRate) - sellFees;
}

export function negRiskSetNet(asks: number[], feeRate: number): number {
  const sum = asks.reduce((a, b) => a + b, 0);
  const fees = asks.reduce((a, p) => a + feePerShare(p, feeRate), 0);
  return 1 - sum - fees;
}

/** Kalshi taker: 0.07·p·(1−p) per share. 100-contract ceil matches this at 50¢. */
export const KALSHI_TAKER = 0.07;
export const POLY_CRYPTO_TAKER = 0.07;
export const XARB_MIN_NET = 0.005;
export const NEWS_MIN_MOVE = 0.005;
export const NEWS_SPIKE_MIN = 3;
export const NEWS_SPIKE_RATIO = 2;

/** Buy venue A YES (ask) and venue B NO (ask). Same-minute taker bound. */
export function xarbNet(askYesA: number, askNoB: number, feeA: number, feeB: number): number {
  return 1 - askYesA - askNoB - feePerShare(askYesA, feeA) - feePerShare(askNoB, feeB);
}

/** 15-min news bucket vs previous lookback. Median baseline, not the max. */
export function isNewsSpike(
  bucket: number,
  prev: number[],
  minCount = NEWS_SPIKE_MIN,
  ratio = NEWS_SPIKE_RATIO,
): boolean {
  if (!Number.isFinite(bucket) || bucket < minCount) return false;
  if (!prev.length) return bucket >= minCount;
  const sorted = [...prev].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!sorted.length) return bucket >= minCount;
  const med = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return bucket >= ratio * Math.max(med, 0.5);
}

export function makerFillKey(tx: string, wallet: string): string {
  return `${tx.toLowerCase()}:${wallet.toLowerCase()}`;
}

/** Rows in the full tape whose (tx, wallet) never appear as taker. */
export function makerWallets<T extends { tx: string; wallet: string }>(
  all: T[],
  takers: T[],
): T[] {
  const takerKeys = new Set(takers.map((r) => makerFillKey(r.tx, r.wallet)));
  return all.filter((r) => !takerKeys.has(makerFillKey(r.tx, r.wallet)));
}

/** Kickoff UTC seconds + minute/second in the match (period breaks ignored). */
export function goalUnix(kickoffUnix: number, minute: number, second = 0): number {
  return kickoffUnix + Math.max(0, minute) * 60 + Math.max(0, second);
}

/** Proportional de-vig: fair_i = implied_i / sum(implied). */
export function removeVig(implied: number[]): number[] {
  const s = implied.reduce((a, b) => a + b, 0);
  if (s <= 0) return implied.map(() => 0);
  return implied.map((x) => x / s);
}

export function clvYes(entry: number, close: number): number {
  return close - entry;
}

export function binaryVol(p: number): number {
  const pp = clampProb(p);
  return Math.sqrt(pp * (1 - pp));
}

export function infoRatio(edge: number, p: number): number {
  const v = binaryVol(p);
  return v === 0 ? 0 : edge / v;
}

/**
 * Cash-or-nothing binary, r = 0:
 *   d2 = (ln(S/K) − ½ σ² T) / (σ √T)
 *   fair = Φ(d2)
 * Missing the −½σ²T term is a common bug; do not drop it.
 */
export function cashOrNothingFair(spot: number, strike: number, iv: number, years: number): number {
  if (!(spot > 0) || !(strike > 0) || !(iv > 0) || !(years > 0)) return 0.5;
  const sqrtT = Math.sqrt(years);
  const d2 = (Math.log(spot / strike) - 0.5 * iv * iv * years) / (iv * sqrtT);
  return 0.5 * (1 + erfApprox(d2 / Math.SQRT2));
}

export function erfApprox(x: number): number {
  const s = Math.sign(x);
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t *
      Math.exp(-a * a));
  return s * y;
}

export type QuantInput = {
  category: string;
  p: number;
  q: number;
  shares: number;
  close?: number;
};

export type QuantResult = {
  feeRate: number;
  fee: number;
  feePctNotional: number;
  gross: number;
  net: number;
  breakeven: number;
  kelly: number;
  halfKelly: number;
  sharpness: number;
  brierIfYes: number;
  brierIfNo: number;
  logIfYes: number;
  infoRatio: number;
  clv: number | null;
};

export function evaluateQuote(input: QuantInput): QuantResult {
  const p = clampProb(input.p);
  const q = clampProb(input.q);
  const r = feeRateOf(input.category);
  const shares = Math.max(0, input.shares);
  const fee = takerFee(shares, p, r);
  const notional = shares * p;
  return {
    feeRate: r,
    fee,
    feePctNotional: notional === 0 ? 0 : fee / notional,
    gross: q - p,
    net: netEdgeBuyYes(q, p, r),
    breakeven: breakevenQ(p, r),
    kelly: kellyBuyYes(q, p),
    halfKelly: halfKelly(q, p),
    sharpness: sharpness(p),
    brierIfYes: brier(p, 1),
    brierIfNo: brier(p, 0),
    logIfYes: logLoss(p, 1),
    infoRatio: infoRatio(netEdgeBuyYes(q, p, r), p),
    clv: input.close == null ? null : clvYes(p, input.close),
  };
}
