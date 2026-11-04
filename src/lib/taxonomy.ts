export type MarketKey =
  | "politics"
  | "sports"
  | "weather"
  | "crypto"
  | "finance"
  | "culture"
  | "science"
  | "tech"
  | "world"
  | "cross"
  | "infra";

export type FamilyKey =
  | "structure_arb"
  | "forecast"
  | "nowcast"
  | "ladder"
  | "tail"
  | "sharp_line"
  | "in_play"
  | "vol_map"
  | "maker"
  | "copy"
  | "news"
  | "latency"
  | "fair_value"
  | "toolkit"
  | "ai_agent"
  | "data";

export const MARKETS: Array<{
  key: MarketKey;
  label: string;
  poly: string;
  kind: "venue" | "support";
  body: string;
  fits: FamilyKey[];
}> = [
  {
    key: "politics",
    label: "政治",
    poly: "Politics / Elections",
    kind: "venue",
    body: "选举、提名、人事、立法。多结果 NegRisk 与逻辑依赖最肥，新闻只作研究信号。",
    fits: ["structure_arb", "news", "maker"],
  },
  {
    key: "sports",
    label: "体育",
    poly: "Sports · NFL / NBA / MLB / Soccer / UFC",
    kind: "venue",
    body: "对照尖盘去水后挂单，成交必须对冲。盘中结构依赖实时事件，正 CLV 比单场输赢重要。",
    fits: ["sharp_line", "in_play", "news"],
  },
  {
    key: "weather",
    label: "天气",
    poly: "Weather · 城市温度档",
    kind: "venue",
    body: "结算客观、日频。观测锁仓、昨日最高对盘口、阶梯集合。降雨解析已接，盘还没入库。集合预报要成员工，METAR 不能当 q。必须对齐结算气象站。",
    fits: ["forecast", "nowcast", "ladder", "tail"],
  },
  {
    key: "crypto",
    label: "加密",
    poly: "Crypto · BTC/ETH Up-Down、周度行权",
    kind: "venue",
    body: "5m/15m 与做市竞争最烈。TWAP 改版后早期 sniper 基本失效，只保留公允定价与完整集合库存。",
    fits: ["fair_value", "maker", "latency", "structure_arb"],
  },
  {
    key: "finance",
    label: "金融",
    poly: "Finance / Economy · FOMC、衰退、美股二元",
    kind: "venue",
    body: "宏观决议与个股涨跌。把期权链波动率映射成预测市场概率，区分日盘/夜盘。",
    fits: ["vol_map", "news", "structure_arb"],
  },
  {
    key: "culture",
    label: "文娱",
    poly: "Culture / Pop culture",
    kind: "venue",
    body: "奖项、票房、名人事件。知情盘与舆情噪声大，适合结构扫描，不适合硬预测。",
    fits: ["structure_arb", "news"],
  },
  {
    key: "science",
    label: "科学",
    poly: "Science",
    kind: "venue",
    body: "航天、气候纪录、疫情统计。部分与天气标签重叠，结算源要单独核对。",
    fits: ["forecast", "structure_arb"],
  },
  {
    key: "tech",
    label: "科技",
    poly: "Tech / AI",
    kind: "venue",
    body: "产品发布、模型时间表、公司人事。信息窗口短，更适合新闻纪律而不是高频。",
    fits: ["news", "structure_arb"],
  },
  {
    key: "world",
    label: "国际",
    poly: "World / Geopolitics",
    kind: "venue",
    body: "冲突、制裁、领导人去留。常与政治共用 NegRisk 结构，流动性两极分化。",
    fits: ["structure_arb", "news"],
  },
  {
    key: "cross",
    label: "跨市场",
    poly: "不绑单一板块",
    kind: "support",
    body: "YES+NO、跟单、工具箱、流动性奖励。当作模块库，按市场裁剪后才能用。",
    fits: ["structure_arb", "maker", "copy", "toolkit"],
  },
  {
    key: "infra",
    label: "基础设施",
    poly: "数据 / 回测 / 编排",
    kind: "support",
    body: "不是交易策略。回测引擎、官方价格历史、多智能体骨架，给所有板块共用。",
    fits: ["data", "ai_agent"],
  },
];

export const FAMILIES: Array<{
  key: FamilyKey;
  label: string;
  body: string;
  venues: MarketKey[];
}> = [
  {
    key: "structure_arb",
    label: "结构套利",
    body: "YES+NO 互补、拆合、NegRisk 完整集合与转换、逻辑蕴含。不赌方向，赌定价约束被打破。",
    venues: ["politics", "world", "culture", "cross"],
  },
  {
    key: "forecast",
    label: "预报定价",
    body: "集合预报或误差模型给出概率，再和市场档位比价。",
    venues: ["weather", "science"],
  },
  {
    key: "nowcast",
    label: "观测锁仓",
    body: "结算只升不降时，观测越过阈值后锁边。错机场等于把正确预报做成亏损。",
    venues: ["weather"],
  },
  {
    key: "ladder",
    label: "阶梯包围",
    body: "相邻 3–4 档小额覆盖结算区间，一档命中覆盖整组成本。",
    venues: ["weather"],
  },
  {
    key: "tail",
    label: "尾部凸性",
    body: "远档低价 YES，博极端值。流动性差，只能当卫星仓。",
    venues: ["weather"],
  },
  {
    key: "sharp_line",
    label: "尖盘去水",
    body: "用博彩公平概率在 Polymarket 挂单，成交后对侧对冲。禁止裸方向。",
    venues: ["sports"],
  },
  {
    key: "in_play",
    label: "盘中结构",
    body: "无进球、红牌、半场 fade。时间衰减快于价格重估才有边。",
    venues: ["sports"],
  },
  {
    key: "vol_map",
    label: "波动率映射",
    body: "期权链 / BS 把美股二元合同映射成公允概率，日盘夜盘分制度。",
    venues: ["finance"],
  },
  {
    key: "maker",
    label: "做市与奖励",
    body: "双边报价、完整集合库存、吃流动性积分。新闻冲击时必须撤。",
    venues: ["crypto", "politics", "cross"],
  },
  {
    key: "copy",
    label: "跟单",
    body: "跟踪高胜率钱包。永远慢一跳，只作信号，禁止市价追单。",
    venues: ["cross"],
  },
  {
    key: "news",
    label: "舆情窗口",
    body: "新闻或伤停后的短暂错价。人工确认后再进意图层。",
    venues: ["politics", "sports", "finance", "tech"],
  },
  {
    key: "latency",
    label: "延迟",
    body: "CEX 与预言机时差。TWAP 改版后对零售基本失效，只作反面教材。",
    venues: ["crypto"],
  },
  {
    key: "fair_value",
    label: "外部公允",
    body: "用外部价格、动量、盘口失衡估计公平概率，edge 消失即停。",
    venues: ["crypto"],
  },
  {
    key: "toolkit",
    label: "工具箱",
    body: "多策略仓库。拆模块回测，不整仓照搬。",
    venues: ["cross"],
  },
  {
    key: "ai_agent",
    label: "多智能体",
    body: "分析 / 风控 / 交易员角色编排。先只读，再映射到 Orbit 各层。",
    venues: ["infra"],
  },
  {
    key: "data",
    label: "数据底座",
    body: "价格历史、回测引擎、目录。所有策略的验证入口。",
    venues: ["infra"],
  },
];

export const MARKET_LABEL: Record<string, string> = Object.fromEntries(
  MARKETS.map((m) => [m.key, m.label]),
);

export const FAMILY_LABEL: Record<string, string> = Object.fromEntries(
  FAMILIES.map((f) => [f.key, f.label]),
);

export const MARKET_KEYS = MARKETS.map((m) => m.key);
export const FAMILY_KEYS = FAMILIES.map((f) => f.key);
