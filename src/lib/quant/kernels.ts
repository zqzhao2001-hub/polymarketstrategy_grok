import {
  cashOrNothingFair,
  convertNet,
  erfApprox,
  feeRateOf,
  halfKelly,
  halfKellyAfterFee,
  implicationNet,
  kellyBuyYesAfterFee,
  mergeNet,
  netEdgeBuyNo,
  netEdgeBuyYes,
  negRiskSetNet,
  planComplementTaker,
  removeVig,
  takerCostPerShare,
  takerFee,
} from "@/lib/quant/engine";
import { gaussianBucketProb, parseClimateBucket, precipBucketProb, conservativeQ, WX_DEFAULT_RMSE_F } from "./weather-climate.ts";

export type KernelSignal = {
  action: "buy_yes" | "buy_no" | "buy_set" | "skip";
  reason: string;
  edge: number;
  sizeHint: number;
  legs?: Array<{ id: string; temp: number; yes: number }>;
};

/**
 * Ladder is ONE set, not n independent YES bets.
 * Payoff = 1 iff settlement lands in the band. Cost = sum(yes_i + fee_i).
 */
export function weatherLadderKernel(input: {
  buckets: Array<{ id: string; temp: number; yes: number; liq: number }>;
  forecastHigh: number;
  rmse: number;
  maxCost: number;
  band: number;
}): KernelSignal {
  const r = feeRateOf("weather");
  const lo = input.forecastHigh - input.band;
  const hi = input.forecastHigh + input.band;
  const picks = input.buckets.filter((b) => b.temp >= lo && b.temp <= hi);
  if (!picks.length) {
    return { action: "skip", reason: "预报带内无档", edge: 0, sizeHint: 0 };
  }
  const cost = picks.reduce((a, b) => a + b.yes + takerFee(1, b.yes, r), 0);
  if (cost > input.maxCost) {
    return { action: "skip", reason: "阶梯费后成本超上限", edge: 0, sizeHint: 0 };
  }
  const qHit = gaussianBandProb(input.forecastHigh, input.rmse, lo, hi);
  const setEdge = qHit - cost;
  if (setEdge <= 0) {
    return { action: "skip", reason: `集合净边 ${setEdge.toFixed(3)} ≤ 0`, edge: setEdge, sizeHint: 0 };
  }
  const size = Math.min(
    ...picks.map((b) => b.liq * 0.05),
    100 * halfKelly(qHit, Math.min(0.99, cost)),
  );
  return {
    action: "buy_set",
    reason: `集合包围 ${lo.toFixed(0)}–${hi.toFixed(0)}°  qHit=${qHit.toFixed(2)}  setCost=${cost.toFixed(2)}`,
    edge: setEdge,
    sizeHint: Math.max(1, size),
    legs: picks.map((b) => ({ id: b.id, temp: b.temp, yes: b.yes })),
  };
}

export function nowcastLockKernel(input: {
  observedHigh: number;
  threshold: number;
  yes: number;
  hoursLeft: number;
}): KernelSignal {
  const r = feeRateOf("weather");
  if (input.observedHigh < input.threshold) {
    return { action: "skip", reason: "观测未越过阈值", edge: 0, sizeHint: 0 };
  }
  const stationErr = 0.03;
  const clockErr = input.hoursLeft > 6 ? 0.04 : input.hoursLeft > 1 ? 0.015 : 0.005;
  const q = 1 - stationErr - clockErr;
  const edge = netEdgeBuyYes(q, input.yes, r);
  if (edge < 0.03) return { action: "skip", reason: "锁仓后净边不足 3¢", edge, sizeHint: 0 };
  return {
    action: "buy_yes",
    reason: `观测已锁 q=${q.toFixed(3)}（站误差+剩余时段）`,
    edge,
    sizeHint: 100 * halfKellyAfterFee(q, input.yes, r),
  };
}

export function ensembleForecastKernel(input: {
  members: number[];
  bucketLo: number;
  bucketHi: number;
  yes: number;
  minEdge: number;
}): KernelSignal {
  const r = feeRateOf("weather");
  if (!input.members.length) return { action: "skip", reason: "无集合成员", edge: 0, sizeHint: 0 };
  const q =
    input.members.filter((m) => m >= input.bucketLo && m < input.bucketHi).length /
    input.members.length;
  const edge = netEdgeBuyYes(q, input.yes, r);
  if (edge < input.minEdge) return { action: "skip", reason: "集合概率费后无边", edge, sizeHint: 0 };
  return {
    action: "buy_yes",
    reason: `集合 q=${q.toFixed(3)} vs 市场 ${input.yes.toFixed(3)}`,
    edge,
    sizeHint: 100 * halfKellyAfterFee(q, input.yes, r),
  };
}

/**
 * Forecast distribution vs quote. Persistence / GFS mean is μ; RMSE is σ.
 * Only the oracle-favored side. Size 1 in the backtest; live hint is half-Kelly.
 * optional otherForecast: second oracle; disagree → skip, q = conservative side.
 * Rain: pass wetProb (climatology) and optional pop (0–1).
 */
export function oracleMispriceKernel(input: {
  forecast: number;
  rmse?: number;
  otherForecast?: number;
  otherRmse?: number;
  wetProb?: number;
  pop?: number;
  question: string;
  yes: number;
  hasNo: boolean;
  minEdge: number;
}): KernelSignal {
  const r = feeRateOf("weather");
  const bucket = parseClimateBucket(input.question);
  if (!bucket) return { action: "skip", reason: "不是温度/降雨档", edge: 0, sizeHint: 0 };

  let q: number;
  if (bucket.axis === "precip") {
    const qWet = input.wetProb != null ? precipBucketProb(input.wetProb, bucket) : Number.NaN;
    if (!Number.isFinite(qWet)) {
      return { action: "skip", reason: "降雨盘无湿日频率，或不做英寸总量", edge: 0, sizeHint: 0 };
    }
    const qPop = input.pop != null ? precipBucketProb(input.pop, bucket) : Number.NaN;
    const cons = Number.isFinite(qPop) ? conservativeQ(qWet, qPop) : qWet;
    if (cons == null) return { action: "skip", reason: "降雨两台分歧，不做", edge: 0, sizeHint: 0 };
    q = cons;
  } else {
    const qA = gaussianBucketProb(input.forecast, input.rmse ?? WX_DEFAULT_RMSE_F, bucket);
    const qB =
      input.otherForecast != null
        ? gaussianBucketProb(input.otherForecast, input.otherRmse ?? input.rmse ?? WX_DEFAULT_RMSE_F, bucket)
        : Number.NaN;
    if (Number.isFinite(qB)) {
      const cons = conservativeQ(qA, qB);
      if (cons == null) return { action: "skip", reason: "双机分歧，不做", edge: 0, sizeHint: 0 };
      q = cons;
    } else {
      q = qA;
    }
  }
  if (!Number.isFinite(q) || q <= 0.02 || q >= 0.98) {
    return { action: "skip", reason: "高斯尾部不可信", edge: 0, sizeHint: 0 };
  }
  const yesEdge = netEdgeBuyYes(q, input.yes, r);
  const noEdge = netEdgeBuyNo(q, input.yes, r);
  if (q >= 0.5 && yesEdge >= input.minEdge) {
    return {
      action: "buy_yes",
      reason: `预言机 q=${q.toFixed(2)} > 盘口 ${input.yes.toFixed(2)}（μ=${input.forecast.toFixed(0)}）`,
      edge: yesEdge,
      sizeHint: 100 * halfKellyAfterFee(q, input.yes, r),
    };
  }
  if (q <= 0.5 && input.hasNo && noEdge >= input.minEdge) {
    return {
      action: "buy_no",
      reason: `预言机 q=${q.toFixed(2)}，盘口高估 YES ${input.yes.toFixed(2)}`,
      edge: noEdge,
      sizeHint: 100 * halfKellyAfterFee(1 - q, 1 - input.yes, r),
    };
  }
  return {
    action: "skip",
    reason: "预报偏差费后不足 3¢，或不是占优侧",
    edge: q >= 0.5 ? yesEdge : noEdge,
    sizeHint: 0,
  };
}

/** Tail requires an explicit model q. Never invent q = 3p. */
export function tailKernel(input: {
  yes: number;
  modelQ: number;
  liq: number;
  minYes: number;
  maxYes: number;
}): KernelSignal {
  const r = feeRateOf("weather");
  if (input.yes < input.minYes || input.yes > input.maxYes) {
    return { action: "skip", reason: "不在尾部价格带", edge: 0, sizeHint: 0 };
  }
  const edge = netEdgeBuyYes(input.modelQ, input.yes, r);
  if (edge <= 0) return { action: "skip", reason: "模型未给出正边", edge, sizeHint: 0 };
  return {
    action: "buy_yes",
    reason: "远档凸性，卫星仓，模型 q 必须独立于价格",
    edge,
    sizeHint: Math.min(10, input.liq * 0.02),
  };
}

/** Bins are locked. q must come from an IS estimate — never from the quote itself. */
export function favoriteLongshotKernel(input: {
  yesMid: number;
  qNo: number | null;
  qYes: number | null;
  category: string;
  bankroll: number;
  k: number;
}): KernelSignal {
  const r = feeRateOf(input.category);
  const p = input.yesMid;
  if (p <= 0.2) {
    if (input.qNo == null) return { action: "skip", reason: "长尾箱样本内不足，不估 q", edge: 0, sizeHint: 0 };
    const noPx = 1 - p;
    const edge = input.qNo - takerCostPerShare(noPx, r);
    if (edge <= 0) return { action: "skip", reason: "买 NO 费后无边", edge, sizeHint: 0 };
    const f = input.k * kellyBuyYesAfterFee(input.qNo, noPx, r);
    return {
      action: "buy_no",
      reason: `长尾箱 p=${p.toFixed(2)}，样本内 q_NO=${input.qNo.toFixed(2)}`,
      edge,
      sizeHint: Math.max(0, f) * input.bankroll,
    };
  }
  if (p >= 0.8) {
    if (input.qYes == null) return { action: "skip", reason: "热门箱样本内不足，不估 q", edge: 0, sizeHint: 0 };
    const edge = netEdgeBuyYes(input.qYes, p, r);
    if (edge <= 0) return { action: "skip", reason: "买 YES 费后无边", edge, sizeHint: 0 };
    const f = input.k * kellyBuyYesAfterFee(input.qYes, p, r);
    return {
      action: "buy_yes",
      reason: `热门箱 p=${p.toFixed(2)}，样本内 q_YES=${input.qYes.toFixed(2)}`,
      edge,
      sizeHint: Math.max(0, f) * input.bankroll,
    };
  }
  return { action: "skip", reason: "不在先验 20¢/80¢ 分箱", edge: 0, sizeHint: 0 };
}

export function yesNoArbKernel(input: {
  yesAsk: number;
  noAsk: number;
  yesDepth: number;
  noDepth: number;
  category: string;
  minNet: number;
}): KernelSignal {
  if (input.category === "crypto") {
    return {
      action: "skip",
      reason: "加密短周期 taker 互补：同快照正、1s 延迟负。禁止 taker 双吃。",
      edge: 0,
      sizeHint: 0,
    };
  }
  const plan = planComplementTaker({
    yesAsk: input.yesAsk,
    noAsk: input.noAsk,
    yesDepth: input.yesDepth,
    noDepth: input.noDepth,
    feeRate: feeRateOf(input.category),
    minNet: input.minNet,
    sharesCap: 20,
    depthFrac: 0.2,
  });
  if (plan.rejectReason) {
    return { action: "skip", reason: plan.rejectReason, edge: plan.theoreticalNetPerShare, sizeHint: 0 };
  }
  return {
    action: "buy_set",
    reason: `仅理论同快照净边 ${plan.theoreticalNetPerShare.toFixed(4)}；必须 FOK 双腿，一腿失败立刻平残仓`,
    edge: plan.theoreticalNetPerShare,
    sizeHint: plan.size,
  };
}

export function mintMergeKernel(input: {
  yesAsk: number;
  noAsk: number;
  yesBid: number;
  noBid: number;
  yesAskDepth: number;
  noAskDepth: number;
  yesBidDepth: number;
  noBidDepth: number;
  category: string;
  minNet: number;
}): KernelSignal {
  const r = feeRateOf(input.category);
  const mint = planComplementTaker({
    yesAsk: input.yesAsk,
    noAsk: input.noAsk,
    yesDepth: input.yesAskDepth,
    noDepth: input.noAskDepth,
    feeRate: r,
    minNet: input.minNet,
    sharesCap: 20,
    depthFrac: 0.2,
  });
  const merge = mergeNet(input.yesBid, input.noBid, r);
  const mergeSize = Math.min(input.yesBidDepth * 0.2, input.noBidDepth * 0.2, 20);
  if (input.category === "crypto" && mint.rejectReason == null) {
    mint.rejectReason = "加密 taker mint 默认 theoretical";
  }
  if (mint.rejectReason == null && (mint.theoreticalNetPerShare >= merge || merge < input.minNet)) {
    return {
      action: "buy_set",
      reason: `mint 费后 ${mint.theoreticalNetPerShare.toFixed(4)}`,
      edge: mint.theoreticalNetPerShare,
      sizeHint: mint.size,
    };
  }
  if (merge >= input.minNet && mergeSize >= 5) {
    return {
      action: "buy_set",
      reason: `merge 费后 ${merge.toFixed(4)}（卖两边）`,
      edge: merge,
      sizeHint: mergeSize,
    };
  }
  return {
    action: "skip",
    reason: mint.rejectReason ?? "拆合费后无边",
    edge: Math.max(mint.theoreticalNetPerShare, merge),
    sizeHint: 0,
  };
}

export function implicationKernel(input: {
  noAskA: number;
  yesAskB: number;
  depthA: number;
  depthB: number;
  minNet: number;
  category: string;
}): KernelSignal {
  const r = feeRateOf(input.category);
  const net = implicationNet(input.noAskA, input.yesAskB, r);
  const size = Math.min(input.depthA * 0.2, input.depthB * 0.2, 20);
  if (net < input.minNet) {
    return { action: "skip", reason: "蕴含费后无边", edge: net, sizeHint: 0 };
  }
  if (size < 5) {
    return { action: "skip", reason: "短板深度不足 5 份", edge: net, sizeHint: 0 };
  }
  return {
    action: "buy_set",
    reason: `买 NO_A + YES_B，费后 ${net.toFixed(4)}。约束必须人工确认。`,
    edge: net,
    sizeHint: size,
  };
}

export function negRiskKernel(input: {
  asks: number[];
  depths: number[];
  minNet: number;
  category: string;
}): KernelSignal {
  const r = feeRateOf(input.category);
  const net = negRiskSetNet(input.asks, r);
  const depth = Math.min(...input.depths, Infinity);
  if (net < input.minNet) {
    return { action: "skip", reason: "完整集合费后无边", edge: net, sizeHint: 0 };
  }
  return { action: "buy_set", reason: "NegRisk 全结果买入，规模=最短板", edge: net, sizeHint: depth };
}

export function negRiskConvertKernel(input: {
  noAsk: number;
  noDepth: number;
  otherYesBids: number[];
  otherYesDepths: number[];
  minNet: number;
  category: string;
}): KernelSignal {
  const r = feeRateOf(input.category);
  const net = convertNet(input.noAsk, input.otherYesBids, r);
  const depth = Math.min(input.noDepth, ...input.otherYesDepths, Infinity);
  if (net < input.minNet) {
    return { action: "skip", reason: "convert 费后无边", edge: net, sizeHint: 0 };
  }
  if (!(depth >= 5)) {
    return { action: "skip", reason: "转换后卖出深度不足", edge: net, sizeHint: 0 };
  }
  return {
    action: "buy_set",
    reason: `NO→其余 YES，费后 ${net.toFixed(4)}。单向，规模=最短板`,
    edge: net,
    sizeHint: depth * 0.2,
  };
}

export function sportsDevigKernel(input: {
  pmYes: number;
  impliedHome: number;
  impliedAway: number;
  minEdge: number;
  maker: boolean;
}): KernelSignal {
  const fair = removeVig([input.impliedHome, input.impliedAway])[0];
  const r = input.maker ? 0 : feeRateOf("sports");
  const edge = netEdgeBuyYes(fair, input.pmYes, r);
  if (edge < input.minEdge) {
    return { action: "skip", reason: "去水后净边不足", edge, sizeHint: 0 };
  }
  return {
    action: "buy_yes",
    reason: input.maker
      ? "尖盘去水后挂 maker，成交必须对冲"
      : "taker 去水边会被费用吃掉，优先改挂单",
    edge,
    sizeHint: 25,
  };
}

export function volMapKernel(input: {
  pmYes: number;
  iv: number;
  spot: number;
  strike: number;
  hours: number;
}): KernelSignal {
  const years = Math.max(input.hours, 1) / (365 * 24);
  const fair = cashOrNothingFair(input.spot, input.strike, input.iv, years);
  const r = feeRateOf("finance");
  const up = netEdgeBuyYes(fair, input.pmYes, r);
  const down = netEdgeBuyNo(fair, input.pmYes, r);
  if (up > 0.02 && up >= down) {
    return {
      action: "buy_yes",
      reason: `cash-or-nothing Φ(d2)=${fair.toFixed(3)} vs ${input.pmYes.toFixed(3)}`,
      edge: up,
      sizeHint: 100 * halfKellyAfterFee(fair, input.pmYes, r),
    };
  }
  if (down > 0.02) {
    return {
      action: "buy_no",
      reason: `公允偏低，买 NO  Φ(d2)=${fair.toFixed(3)}`,
      edge: down,
      sizeHint: 100 * halfKellyAfterFee(1 - fair, 1 - input.pmYes, r),
    };
  }
  return { action: "skip", reason: "费后边不足 2¢", edge: Math.max(up, down), sizeHint: 0 };
}

function gaussianBandProb(mean: number, rmse: number, lo: number, hi: number): number {
  const s = Math.max(rmse, 0.4);
  const cdf = (x: number) => 0.5 * (1 + erfApprox((x - mean) / (s * Math.SQRT2)));
  return Math.max(0, Math.min(1, cdf(hi + 0.5) - cdf(lo - 0.5)));
}

export const KERNEL_CODE: Record<string, string> = {
  ladder: `function weatherLadderKernel(buckets, forecast, band) {
  const picks = buckets.filter(inBand);
  const cost = sum(yes_i + fee_i); // 一笔集合，不是 n 笔 YES
  return qHit > cost ? buySet : skip;
}`,
  nowcast: `function nowcastLockKernel(observedHigh, threshold, yes) {
  if (observedHigh < threshold) return skip;
  const q = 1 - stationErr - clockErr;
  return netEdgeBuyYes(q, yes, fee) >= 0.03 ? buyYes : skip;
}`,
  forecast: `function ensembleForecastKernel(members, bucket, yes) {
  const q = count(members in bucket) / n;
  return netEdgeBuyYes(q, yes, fee) > minEdge ? buyYes : skip;
}`,
  oracle: `function oracleMispriceKernel(forecast, other, bucket, yes) {
  const q = twoOracles ? conservativeQ(qA, qB) : gaussianP(bucket | N(forecast, rmse));
  if (q == null) return skip; // 分歧
  if (q >= 0.5) return netYes >= 0.03 ? buyYes : skip;
  return netNo >= 0.03 ? buyNo : skip;
}`,
  tail: `function tailKernel(yes, modelQ) {
  if (!inBand(yes)) return skip;
  return netEdgeBuyYes(modelQ, yes, fee) > 0 ? satellite : skip;
}`,
  structure_arb: `function yesNoArbKernel(yesAsk, noAsk) {
  const net = 1 - yesAsk - noAsk - fee(yes) - fee(no);
  return net > minNet ? buySet : skip; // 深度短板，不用 Kelly
}`,
  sharp_line: `function sportsDevigKernel(pmYes, impliedHome, impliedAway) {
  const fair = impliedHome / (impliedHome + impliedAway);
  return netEdgeBuyYes(fair, pmYes, maker ? 0 : sportsFee) > minEdge ? quote : skip;
}`,
  vol_map: `function volMapKernel(pmYes, iv, spot, strike, hours) {
  const fair = cashOrNothingPhi(d2);
  return max(netYes, netNo) > 0.02 ? trade : skip;
}`,
  in_play: `function soccerLive(state, fairNoGoal) {
  if (state.minute >= 30 && state.goals === 0 && state.noGoalYes + fee < fairNoGoal) return buyYes;
  return skip;
}`,
  maker: `function maker(mid, inventory) {
  quote({ bid: mid - spread/2 - 0.0004*inventory, ask: mid + spread/2 - 0.0004*inventory });
  if (newsShock) cancelAll();
}`,
  copy: `function copyWallet(fill, delayMs) {
  if (delayMs > 800 || fill.aggression === "market") return skip;
  return limit(fill.price, 0.25 * fill.size);
}`,
  news: `function newsWindow(q, pmYes) {
  if (q < 0.7) return skip;
  return netEdgeBuyYes(q, pmYes, feeRate) > 0.03 ? humanConfirm : skip;
}`,
  latency: `function latencyArb() { return skip; /* TWAP 后零售默认失效 */ }`,
  fair_value: `function twapFair(q, pmUp) {
  const edge = q - pmUp - 0.07 * pmUp * (1 - pmUp);
  return edge > 0 ? buyYes : skip;
}`,
  toolkit: `// 拆成单内核，不整仓照搬`,
  ai_agent: `// 只读分析师 → 风控否决 → 意图层`,
  data: `// 回测底座，不是交易内核`,
  calibration: `function favoriteLongshotKernel(yesMid, qIs, k) {
  if (yesMid <= 0.20) return qIs.no ? buyNo * k * kellyAfterFee : skip;
  if (yesMid >= 0.80) return qIs.yes ? buyYes * k * kellyAfterFee : skip;
  return skip; // 20¢/80¢ 分箱锁死，不扫
}`,
};
