export type ArbKind =
  | "complement"
  | "merge"
  | "mint"
  | "negrisk"
  | "convert"
  | "implication"
  | "cross_venue"
  | "calibration";

export type ArbPlay = {
  key: string;
  kind: ArbKind;
  slug: string;
  title: string;
  oneLiner: string;
  formula: string;
  live: boolean;
  caveat: string;
};

export const ARB_PLAYS: ArbPlay[] = [
  {
    key: "complement_taker",
    kind: "complement",
    slug: "yes-no-arb",
    title: "YES+NO 吃单互补",
    oneLiner: "同一市场两边卖一之和小于 1，同时买入锁定。",
    formula: "net = 1 − ask_Y − ask_N − fee(Y) − fee(N)",
    live: true,
    caveat: "加密短周期：同快照有边，1 秒延迟常翻负。必须 FOK 双腿。",
  },
  {
    key: "maker_complement",
    kind: "complement",
    slug: "maker-complement",
    title: "Maker 双边挂单",
    oneLiner: "挂买卖两边，成交后合成完整集合。Maker 零 taker 费。",
    formula: "rest bid_Y + bid_N ≥ 1 + rebate；新闻冲击立即撤",
    live: false,
    caveat: "库存偏斜和被扫是主风险。不是瞬时无风险。",
  },
  {
    key: "mint_merge",
    kind: "mint",
    slug: "mint-merge-arb",
    title: "拆合 vs 订单簿",
    oneLiner: "链上 $1 拆成 YES+NO；盘口两边买比 1 便宜就拆，两边卖比 1 贵就合。",
    formula: "mint: ask_Y+ask_N<1；merge: bid_Y+bid_N>1",
    live: true,
    caveat: "合要用真实买一，禁止用 1−p 代替。Gas 会吃薄利。",
  },
  {
    key: "negrisk_set",
    kind: "negrisk",
    slug: "negrisk-arb",
    title: "NegRisk 完整集合",
    oneLiner: "互斥多结果所有 YES 卖一之和小于 1，买齐最短板。",
    formula: "net = 1 − Σ ask_i − Σ fee_i；size = min depth",
    live: true,
    caveat: "腿数多，流动性最短板决定规模。非原子。",
  },
  {
    key: "negrisk_convert",
    kind: "convert",
    slug: "negrisk-convert",
    title: "NegRisk 转换",
    oneLiner: "一张 NO 可换成其余全部 YES。这是历史上最大的结构通道。",
    formula: "net = Σ bid_YES_{j≠A} − ask_NO_A − fees",
    live: true,
    caveat: "适配器只支持 NO→YES 单向。IMDEA 统计约 $29M，公开后拥挤。",
  },
  {
    key: "implication",
    kind: "implication",
    slug: "implication-arb",
    title: "逻辑蕴含",
    oneLiner: "A 蕴含 B 则 P(A)≤P(B)。买 NO_A 和 YES_B，任意实现路径兑付 ≥1。",
    formula: "net = 1 − ask_NO_A − ask_YES_B − fees",
    live: true,
    caveat: "只扫 reach/at least 这类单调阈值。NegRisk 互斥档不当蕴含。约束仍要人工核对。",
  },
  {
    key: "election_atomic",
    kind: "implication",
    slug: "election-atomic",
    title: "原子结果覆盖",
    oneLiner: "总统+普选票拆成互斥原子，买覆盖组合。",
    formula: "任意真实世界结果都有腿兑付",
    live: false,
    caveat: "费用和盘口已变，必须用当前市场重写约束图。",
  },
  {
    key: "bregman",
    kind: "implication",
    slug: "bregman-arb",
    title: "组合投影",
    oneLiner: "边际多面体 + Bregman 投影抓跨市场逻辑错价。",
    formula: "投影到可行集后再看 VWAP 能否成交",
    live: false,
    caveat: "论文里多数组合套利未能成交。先做单约束。",
  },
  {
    key: "xarb_kalshi",
    kind: "cross_venue",
    slug: "kalshi-poly-xarb",
    title: "Kalshi ↔ Polymarket",
    oneLiner: "同事件一边买 YES、另一边买 NO，扣费后对锁。",
    formula: "ask_YES_A + ask_NO_B < 1 − fees_A − fees_B",
    live: false,
    caveat: "匹配经常对错。警报里大量 Delayed，纸面会高估一个数量级。",
  },
  {
    key: "xarb_rs",
    kind: "cross_venue",
    slug: "poly-kalshi-arb-rs",
    title: "跨所 Rust（含 Kalshi 费）",
    oneLiner: "检测式写进 Kalshi ceil(0.07 n p (1−p))，DRY_RUN 默认开。",
    formula: "四类：P-YES+K-NO、反向、同所互补",
    live: false,
    caveat: "比 Python 扫描更接近可执行，事件匹配仍是短板。",
  },
  {
    key: "xarb_sports",
    kind: "cross_venue",
    slug: "sports-xarb-rs",
    title: "体育跨所",
    oneLiner: "同一场比赛两边买相反结果。",
    formula: "同赛事 ID 对锁，先统计非 Delayed 成交率",
    live: false,
    caveat: "联赛名、盘口类型、结算源不一致是常态。",
  },
  {
    key: "xarb_limitless",
    kind: "cross_venue",
    slug: "limitless-xarb",
    title: "三所扫描",
    oneLiner: "Polymarket / Kalshi / Limitless 同事件价差。",
    formula: "三腿对锁，深度取最短板",
    live: false,
    caveat: "Limitless 深度未验证。三腿更难原子。",
  },
  {
    key: "wang",
    kind: "calibration",
    slug: "oracle3-wang",
    title: "Wang Transform 约束",
    oneLiner: "29 万合同校准 λ̂≈0.183：50/50 常被买到 0.57。约束套利 8 类。",
    formula: "p_mkt = Φ(Φ⁻¹(p*) + λ)",
    live: false,
    caveat: "约束腿非原子。短周期加密要单独估 λ。",
  },
  {
    key: "favorite_longshot",
    kind: "calibration",
    slug: "favorite-longshot",
    title: "热门长尾反转",
    oneLiner: "低概率 YES 被高估，高概率 YES 实现收益为正。与赛马方向相反。",
    formula: "按价格十分位看已实现收益，分板块",
    live: false,
    caveat: "全样本含做市。天气/加密可能符号不同，禁止混在一起下结论。",
  },
];

export const ARB_KIND_LABEL: Record<ArbKind, string> = {
  complement: "互补",
  merge: "合并",
  mint: "拆分",
  negrisk: "完整集合",
  convert: "转换",
  implication: "蕴含",
  cross_venue: "跨所",
  calibration: "校准",
};
