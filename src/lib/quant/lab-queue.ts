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
    id: "weather-oracle",
    name: "天气预报偏差",
    family: "天气",
    status: "tested",
    tape: "1 分钟 + 昨日最高 + GFS 日最高 + 气候态",
    note: "两台同侧才下，q 取更靠近 0.5 的。网格不是结算站。不是 GEFS 成员。",
  },
  {
    id: "weather-precip",
    name: "降雨偏差",
    family: "天气",
    status: "next",
    tape: "IEM p01i + 可测雨盘 1 分钟",
    note: "湿日频率已接。英寸总量没有分布，不编。盘入库后才有成交。",
  },
  {
    id: "weather-ensemble",
    name: "天气集合",
    family: "天气",
    status: "blocked",
    tape: "缺 GEFS/ECMWF 成员工",
    note: "日最高均值不是集合。成员落到档内的比例才是 q。Open-Meteo 成员只留约 3 天。",
  },
  {
    id: "maker-complement",
    name: "Maker 双边挂单",
    family: "套利",
    status: "tested",
    tape: "PMXT 整月 1ms tick，按月文件",
    note: "0.5¢ 门后 60s 仍约 +10¢ 纸面。不成交。",
  },
  {
    id: "negrisk-convert",
    name: "NegRisk 转换",
    family: "套利",
    status: "tested",
    tape: "PMXT 1ms + Gamma 对照表",
    note: "宇宙为负，0.5¢ 信号 0 笔。对不上不编边。",
  },
  {
    id: "implication-arb",
    name: "逻辑蕴含",
    family: "套利",
    status: "tested",
    tape: "对照表问句 reach/$/%，不要体育分差",
    note: "0.5¢ 信号 0 笔。",
  },
  {
    id: "kalshi-xarb",
    name: "Kalshi 跨所",
    family: "跨所",
    status: "tested",
    tape: "Kalshi 1 分钟买卖价 × PM 1 分钟中间价",
    note: "BTC 15m，3 天 288 窗。过 0.5¢ 的 25 笔，60s 后约 −1¢。PM 是中间价，正边偏乐观。",
  },
  {
    id: "copy-delay",
    name: "跟单 60 秒",
    family: "跟单",
    status: "tested",
    tape: "已开奖 15m 成交 + 60s 中间价",
    note: "184 窗 643 笔等权 +6.9¢。相对他的价 −6.5¢（中间价不是他的吃单价）。不是滚动，不成交。",
  },
  {
    id: "news-alpha",
    name: "新闻 / 推文",
    family: "另类",
    status: "tested",
    tape: "GDELT 15 分钟事件表 × PM 1 分钟中间价",
    note: "36h、16 盘，过 0.5¢ 的 4 笔。跟随 60m −0.9¢，消退 −0.5¢。68 个尖峰没推动盘口。薄，不成交。",
  },
  {
    id: "maker-fills",
    name: "做市成交",
    family: "做市",
    status: "tested",
    tape: "data-api 前 10 分钟 maker 行",
    note: "184 窗。Maker 1287 笔结算 −2.4¢，60s 记账 +0.4¢。Taker 同窗 +0.5¢。反向选择。不成交。",
  },
  {
    id: "soccer-inplay",
    name: "盘中进球",
    family: "体育",
    status: "tested",
    tape: "StatsBomb 分钟进球 × 重叠赛盘",
    note: "女子欧洲杯淘汰赛 17 笔进球后 60s 等权 +10.6¢。欧锦赛/美洲杯对上场但没填上。中间价，薄，不是去水。不成交。",
  },
  {
    id: "sports-devig",
    name: "体育去水",
    family: "体育",
    status: "blocked",
    tape: "缺 Pinnacle 等平行盘",
    note: "The Odds API 历史要付费。活赔率不能当去年的尖盘。",
  },
  {
    id: "crypto-momentum",
    name: "加密 5m/15m 动量",
    family: "加密",
    status: "blocked",
    tape: "协议不收",
    note: "不是缺数据。短周期拥挤，taker 互补已证伪。",
  },
];
