import {
  cashOrNothingFair,
  convertNet,
  erfApprox,
  feeRateOf,
  halfKelly,
  halfKellyAfterFee,
  implicationNet,
  mergeNet,
  netEdgeBuyNo,
  netEdgeBuyYes,
  negRiskSetNet,
  planComplementTaker,
  removeVig,
  takerFee,
} from "@/lib/quant/engine";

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
  ladder: weatherLadderKernel.toString(),
  nowcast: nowcastLockKernel.toString(),
  forecast: ensembleForecastKernel.toString(),
  tail: tailKernel.toString(),
  structure_arb: yesNoArbKernel.toString(),
  sharp_line: sportsDevigKernel.toString(),
  vol_map: volMapKernel.toString(),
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
};
