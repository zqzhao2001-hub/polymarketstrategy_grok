export const QUANT_WEIGHTS = {
  net_edge: 0.18,
  sharpness: 0.1,
  calibration: 0.1,
  clv: 0.08,
  liquidity: 0.1,
  atomicity: 0.1,
  settlement: 0.08,
  data_quality: 0.08,
  crowding_resist: 0.1,
  fee_fit: 0.08,
} as const;

export type DimKey = keyof typeof QUANT_WEIGHTS;

export const DIMS: Array<{ key: DimKey; label: string; help: string }> = [
  {
    key: "net_edge",
    label: "费后净边",
    help: "q − p − C·feeRate·p·(1−p)。过费用曲线之后还剩多少期望。",
  },
  {
    key: "sharpness",
    label: "锋利度",
    help: "1 − 4p(1−p)。信号越靠近 0/1 越锋利；老在 50¢ 附近下注则钝。",
  },
  {
    key: "calibration",
    label: "校准",
    help: "报 70% 的日子是否大约 70% 发生。Brier 分解里的 reliability。",
  },
  {
    key: "clv",
    label: "CLV / 关盘",
    help: "成交价相对关盘或结算前公允的标记。正 CLV 比单场输赢更稳。",
  },
  {
    key: "liquidity",
    label: "流动性",
    help: "1–5¢ 档深度能否吃下半 Kelly，而不把自己打穿。",
  },
  {
    key: "atomicity",
    label: "原子性",
    help: "单腿可成交 vs 多腿非原子。腿数↑，理论套利变残差方向。",
  },
  {
    key: "settlement",
    label: "结算客观",
    help: "气象站 / 比赛完场高；人事、舆论、规则变更低。",
  },
  {
    key: "data_quality",
    label: "数据",
    help: "官方 prices-history、盘口回放、结算源能否对齐回测。",
  },
  {
    key: "crowding_resist",
    label: "拥挤抗性",
    help: "公开仓库与跟单会把边打薄。越高越不容易被复制挤干。",
  },
  {
    key: "fee_fit",
    label: "费用拟合",
    help: "策略是吃 maker 零费，还是在 50¢ 付峰值 taker。曲线匹配才有边。",
  },
];

export function composite(scores: Record<DimKey, number>): number {
  let s = 0;
  for (const d of DIMS) s += scores[d.key] * QUANT_WEIGHTS[d.key];
  return Math.round(s);
}
