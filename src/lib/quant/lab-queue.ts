export type LabStatus = "tested" | "next" | "blocked";

export type LabRow = {
  id: string;
  name: string;
  family: string;
  status: LabStatus;
  tape: string;
  note: string;
};

/**
 * What this lab can run.
 *
 * Kolberg / PMXT (evan-kolberg/prediction-market-backtesting) is Polymarket
 * hourly L2 parquet (best bid/ask). It is not Kalshi L2, not Pinnacle, not
 * Hourly L2 is sampled to 1-minute BBO. 404 hours are skipped.
 */
export const LAB_QUEUE: LabRow[] = [
  {
    id: "favorite-longshot",
    name: "热门长尾反转",
    family: "校准",
    status: "tested",
    tape: "CLOB 1 分钟中间价",
    note: "20¢/80¢ 锁死。不需要 PMXT。",
  },
  {
    id: "complement_taker",
    name: "YES+NO 拆 / 合",
    family: "套利",
    status: "tested",
    tape: "YES 与 NO 各一根 1 分钟中间价",
    note: "中间价上界。真实买卖一在 Maker 那一行。",
  },
  {
    id: "weather-nowcast",
    name: "天气 nowcast 死档",
    family: "天气",
    status: "tested",
    tape: "1 分钟 + IEM METAR",
    note: "观测来自 Iowa ASOS，不是 Kolberg。要 3 个成交月才算数。",
  },
  {
    id: "negrisk-weather",
    name: "NegRisk 完整温度档",
    family: "套利",
    status: "tested",
    tape: "同日全部 YES 1 分钟中间价",
    note: "用 Gamma 天气盘 + 中间价。PMXT 不提供档位结构。",
  },
  {
    id: "weather-ladder",
    name: "天气阶梯",
    family: "天气",
    status: "tested",
    tape: "1 分钟 + 昨日站最高",
    note: "预报是 IEM 持久性，不是集合预报。",
  },
  {
    id: "weather-ensemble",
    name: "天气集合",
    family: "天气",
    status: "blocked",
    tape: "缺 GEFS/ECMWF 成员工",
    note: "Kolberg 没有数值预报。q 不能从盘口反推。",
  },
  {
    id: "maker-complement",
    name: "Maker 双边挂单",
    family: "套利",
    status: "next",
    tape: "PMXT L2 → 1 分钟买卖一",
    note: "月历整点都下，只跳过 404。Maker/Taker 对照。不成交。",
  },
  {
    id: "negrisk-convert",
    name: "NegRisk 转换",
    family: "套利",
    status: "next",
    tape: "PMXT 1 分钟买一，对得上天气 token 才算",
    note: "会跑。公开小时大多是加密/政治，对不上就记 0 对，不编边。",
  },
  {
    id: "kalshi-xarb",
    name: "Kalshi 跨所",
    family: "跨所",
    status: "blocked",
    tape: "缺 Kalshi 历史 L2",
    note: "Kolberg 写明 Kalshi 没有公开可跑的回测路径。成交打印不是簿。",
  },
  {
    id: "sports-devig",
    name: "体育去水",
    family: "体育",
    status: "blocked",
    tape: "缺 Pinnacle 等平行盘",
    note: "PMXT 只有 Polymarket 簿，没有博彩赔率。",
  },
  {
    id: "crypto-momentum",
    name: "加密 5m/15m 动量",
    family: "加密",
    status: "blocked",
    tape: "协议不收",
    note: "不是缺数据。短周期拥挤，taker 互补已证伪。",
  },
  {
    id: "news-alpha",
    name: "新闻 / 推文",
    family: "另类",
    status: "blocked",
    tape: "缺当时新闻时钟",
    note: "Kolberg 没有新闻带。事后标题回测是泄漏。",
  },
];
