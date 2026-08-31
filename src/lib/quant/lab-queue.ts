export type LabStatus = "tested" | "next" | "blocked";

export type LabRow = {
  id: string;
  name: string;
  family: string;
  status: LabStatus;
  tape: string;
  note: string;
};

/** What the 1-minute CLOB lab can and cannot run. Not a scorecard. */
export const LAB_QUEUE: LabRow[] = [
  {
    id: "favorite-longshot",
    name: "热门长尾反转",
    family: "校准",
    status: "tested",
    tape: "1 分钟中间价",
    note: "20¢/80¢ 锁死。混合与金融稳健 k 都是 0。",
  },
  {
    id: "complement_taker",
    name: "YES+NO 拆 / 合",
    family: "套利",
    status: "tested",
    tape: "YES 与 NO 各一根 1 分钟",
    note: "禁止 1−p。同分钟有边，60 秒后翻负。",
  },
  {
    id: "weather-nowcast",
    name: "天气 nowcast 死档",
    family: "天气",
    status: "tested",
    tape: "1 分钟 + IEM METAR",
    note: "锁仓 0 笔。死档买 NO 夏季/五月观察中，冬天未验证。",
  },
  {
    id: "negrisk-weather",
    name: "NegRisk 完整温度档",
    family: "套利",
    status: "next",
    tape: "同日全部 YES 1 分钟",
    note: "互斥档卖一之和 < $1。用现有天气带，不需要新交易所。",
  },
  {
    id: "weather-ladder",
    name: "天气阶梯",
    family: "天气",
    status: "tested",
    tape: "1 分钟 + 昨日站最高",
    note: "昨日最高温阶梯已跑。19 套、+12¢、只有 7–8 月，不足 3 个月。",
  },
  {
    id: "weather-ensemble",
    name: "天气集合",
    family: "天气",
    status: "blocked",
    tape: "缺集合成员",
    note: "q 必须来自成员工，不能从盘口反推。",
  },
  {
    id: "maker-complement",
    name: "Maker 双边挂单",
    family: "套利",
    status: "next",
    tape: "PMXT 小时 L2，6–530MB",
    note: "Kolberg 档案有买卖一。小时太大，只采样本，不是全书回放。",
  },
  {
    id: "negrisk-convert",
    name: "NegRisk 转换",
    family: "套利",
    status: "blocked",
    tape: "缺真实买一",
    note: "卖出腿用中间价会高估。先做完整集合买入。",
  },
  {
    id: "kalshi-xarb",
    name: "Kalshi 跨所",
    family: "跨所",
    status: "blocked",
    tape: "Kalshi 成交可拉，1 分钟 K 线未通",
    note: "KXHIGHNY 与 NYC 日高同事件。成交打印通，candlestick 还 400。",
  },
  {
    id: "sports-devig",
    name: "体育去水",
    family: "体育",
    status: "blocked",
    tape: "缺博彩赔率",
    note: "需要 Pinnacle 等平行盘，不是 Polymarket 自己的 p。",
  },
  {
    id: "crypto-momentum",
    name: "加密 5m/15m 动量",
    family: "加密",
    status: "blocked",
    tape: "协议不收",
    note: "短周期拥挤。taker 互补已证伪，动量默认研究项。",
  },
  {
    id: "news-alpha",
    name: "新闻 / 推文",
    family: "另类",
    status: "blocked",
    tape: "缺当时新闻带",
    note: "用事后标题回测是泄漏。",
  },
];
