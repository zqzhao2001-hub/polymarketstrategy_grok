create table if not exists harvest_log (
  id serial primary key,
  month text not null unique,
  channel text not null default 'github+x+web',
  scanned integer not null,
  kept integer not null,
  spam integer not null,
  highlight text not null default '',
  notes text not null default ''
);

create index if not exists harvest_log_month_idx on harvest_log (month);

insert into harvest_log (month, channel, scanned, kept, spam, highlight, notes) values
('2025-11', 'github', 55, 2, 41, 'Becker 公开微观结构数据集', 'stars 排序挖到 Jon-Becker 3777★ 数据集与 MCP 交易服务器。大量 clone 仓丢掉。'),
('2025-12', 'github', 48, 1, 38, 'polybot HFT 逆向', 'ent0n29/polybot 964★，拆 Distinct-Baguette / Gabagool 类延迟库存。'),
('2026-01', 'github+web', 92, 3, 74, 'pmxt 统一 API + 11 亿成交', 'SII-WANGZJ 1.1B tape、pmxt-dev/pmxt、15m 助手。0 星 SEO 仓约 70 个。'),
('2026-02', 'github', 88, 2, 71, 'GFS 31 成员天气 667★', 'suislanchez 天气+Kelly；aulekator 15m BTC。PolyWeather 已在库，未重复。'),
('2026-03', 'github+x', 124, 6, 98, 'Trump 解码 / 宏观先知 / 新闻管道', '本月新策略最多。丢弃 rust/weather SEO 克隆（描述词重复 20 遍）。'),
('2026-04', 'github', 116, 4, 94, 'Nothing Ever Happens + 天气买 NO', 'sterlingcrispin 985★ 梗策略；BallesJr 用 METAR 证伪极端 YES。5m 动量仓入观察。'),
('2026-05', 'github+web', 82, 1, 68, 'Kalshi↔Polymarket 跨所', 'ImMike 跨平台扫描。多数 copy-trading 仓与已有 smart-money-bot 重复。'),
('2026-06', 'x', 64, 1, 52, '电竞盘跨所价差', 'X 上 @KalshiPolyArb 整月在报 CS2/LoL 的 K vs P 价差，延迟标注很常见。'),
('2026-07', 'x+github', 71, 0, 58, '延迟神话未入库', 'Gravia $0.9→$40 万、Binance 滞后故事与已有 latency-arb 同类。无钱包对账，本月零入库。'),
('2026-08', 'github+x', 97, 1, 81, 'Limitless 三所扫描', 'connectcomputers/arb-bot 覆盖 Polymarket/Kalshi/Limitless。其余为当日新建 SEO 空壳。');

insert into strategies (slug, name, name_en, category, subcategory, status, priority, confidence, source_lang, source_date, github_url, stars, edge_type, family, paper_ready, fee_sensitive, summary, mechanism, risks, orbit_layer, next_action) values
('weather-gfs-kelly', 'GFS 31 成员天气 + Kelly', 'polymarket-kalshi-weather-bot', 'weather', '集合预报', 'queued_backtest', 1, 82, 'en', '2026-02', 'https://github.com/suislanchez/polymarket-kalshi-weather-bot', 667, 'ensemble_bias', 'forecast', true, true,
 '31 成员 GFS 集合对 Kalshi KXHIGH 与 Polymarket 温度档同时扫描，edge>8% 才下，15% 分数 Kelly。声称纸面最高约 $1.8k。',
 'Open-Meteo 集合成员落入阈值的比例即 q；BTC 5m 另用 RSI/动量/VWAP 合成，天气与加密两套阈值。',
 '纽约站写成 KNYC 不是 KLGA。跨 Kalshi 结算源不同。公开后拥挤。',
 'AI 策略构建层', '对齐 Orbit 结算站表后再 paper，禁止用 KNYC 代替 KLGA。'),
('weather-edge-no', '天气极端 YES 买 NO', 'polymarket-weather-edge', 'weather', '长尾偏差', 'evaluated', 2, 78, 'en', '2026-04', 'https://github.com/BallesJr/polymarket-weather-edge', 5, 'longshot_fade', 'nowcast', true, true,
 '发现温度市场系统性高估极端 YES。只用 T+0 买 NO，价格带 15–40¢。METAR 与结算一致率 93%，ERA5 网格只有 66%。',
 '高斯模型 + 城市滚动胜率过滤 + 半 Kelly。作者主动拆掉失效的随机森林（推理特征镜像导致输出锁在 0.5）。',
 '2026-06 清洗后前月 +$157，7–8 月 −$592。热浪肥尾被高斯低估。巴黎结算是 Le Bourget 不是 CDG。',
 '科学诚信与评估层', '复现 T+0 买 NO 带，按城市校准肥尾，不要上 T+1/T+2。'),
('nothing-ever-happens', 'Nothing Ever Happens 买 NO', 'nothing-ever-happens', 'cross', '基率', 'catalogued', 4, 42, 'en', '2026-04', 'https://github.com/sterlingcrispin/nothing-ever-happens', 985, 'base_rate', 'news', true, true,
 '梗策略：对独立非体育 YES/NO 一律买 NO。985★，娱乐向，作者反复声明不是投资建议。',
 '扫描 standalone 市场，NO 价格低于上限才进，纸面交易所默认，三开关全开才实盘。',
 '黑天鹅一击致命；政治/国际市场基率并不稳定；费用在 50¢ 附近最重。',
 '策略与意图层', '只作对照基线，禁止当主策略。'),
('trump-code', '特朗普帖子解码', 'trump-code', 'politics', '舆情', 'ai_reading', 3, 58, 'zh', '2026-03', 'https://github.com/sstklen/trump-code', 798, 'news', 'news', false, true,
 '用 3150 万次模型穷举特朗普帖子与资产映射，自称命中率 61.3%。开源信号研究，不是下单核。',
 'Truth Social / 帖子文本 → 特征 → 方向概率，可接到政治与金融合约。',
 '过拟合与叙事回测；信息窗口已被知情盘抢先；命中率未按 Polymarket 结算复现。',
 'AI 策略构建层', '只取事件时间戳做研究信号，人工确认后再进意图层。'),
('digital-oracle', '数字先知宏观概率', 'digital-oracle', 'finance', '宏观', 'catalogued', 3, 61, 'zh', '2026-03', 'https://github.com/komako-workshop/digital-oracle', 799, 'macro_prior', 'news', false, false,
 'Agent skill：从 Polymarket、Kalshi、CFTC、SEC 等 13 源挖住房/黄金/BTC/地缘概率，给 Claude/Cursor 用。',
 '多源隐含概率合成宏观问题的先验，不下单。',
 '源之间结算定义不同；LLM 综述会抹平分歧。',
 '数据与审计层', '接到 FOMC/衰退类市场的研究管道，不当交易信号。'),
('news-pipeline-brody', '突发新闻自动交易管线', 'polymarket-pipeline', 'politics', '新闻冲击', 'ai_reading', 3, 56, 'en', '2026-03', 'https://github.com/brodyautomates/polymarket-pipeline', 367, 'news', 'news', true, true,
 '实时盯突发新闻，Claude 判断市场冲击，自动交易小众 Polymarket。',
 '新闻流 → 冲击分类 → 小众合约下单。强调小众是为了避开知情盘。',
 '幻觉与滞后；小众流动性差；与已有 news-alpha 同类，但事件驱动更干净。',
 'AI 策略构建层', '对照 news-alpha 做窗口回测，禁止市价追第一跳。'),
('becker-pm-dataset', '预测市场微观结构数据集', 'prediction-market-analysis', 'infra', '数据', 'catalogued', 1, 91, 'en', '2025-11', 'https://github.com/Jon-Becker/prediction-market-analysis', 3777, 'data', 'data', false, false,
 '目前最大的公开 Polymarket + Kalshi 市场与成交数据集，附微观结构论文框架。',
 '采集 + 分析框架，不是策略。回测与拥挤研究的底库。',
 '快照不等于可成交；短周期加密尤其不能当 L3。',
 '数据与审计层', '作为 Orbit 历史成交对照，优先于第三方付费档。'),
('wangzj-tape', '11 亿笔成交带', 'Polymarket_data', 'infra', '数据', 'catalogued', 2, 84, 'en', '2026-01', 'https://github.com/SII-WANGZJ/Polymarket_data', 811, 'data', 'data', false, false,
 '约 11 亿笔 Polymarket 成交，清洗成多格式，含用户视角变换。',
 '原始成交 → 统一 token 视角 → 用户级面板，给行为与拥挤研究。',
 '无队列、无盘口；跟单研究最多看到 tape。',
 '数据与审计层', '抽样本核对官方 Data API，再给 copy/拥挤模块用。'),
('pmxt-unified', 'PMXT 统一交易 API', 'pmxt', 'infra', '执行', 'evaluated', 2, 80, 'en', '2026-01', 'https://github.com/pmxt-dev/pmxt', 2103, 'infrastructure', 'data', true, false,
 '预测市场版 CCXT：Polymarket、Kalshi 等统一接口。2103★，issue 很多说明有人在真用。',
 '统一市场发现、下单、持仓，给跨所套利当执行层。',
 '抽象层会吃延迟；费用与 NegRisk 语义要对齐各所。',
 '执行路由层', '跨所扫描先走 PMXT 只读，再考虑下单适配。'),
('polybot-re', 'Polybot HFT 逆向套件', 'polybot', 'crypto', '延迟库存', 'ai_reading', 2, 69, 'en', '2025-12', 'https://github.com/ent0n29/polybot', 964, 'latency', 'latency', true, true,
 '公开逆向 Gabagool / Distinct-Baguette 一类高频钱包：完整集合库存 + 微结构。Java 主实现。',
 '多服务采集 + 策略拆解 + 研究脚本。X 上 @gabagool22 仍在用这套叙事。',
 'TWAP 后纯延迟失效；逆向公开等于拥挤。小资金 Gas 占比高。',
 '执行路由层', '只抽完整集合库存逻辑，延迟腿标成反面教材。'),
('btc-15m-aulekator', 'BTC 15 分钟多信号 bot', 'Polymarket-BTC-15-Minute-Trading-Bot', 'crypto', '15m', 'catalogued', 4, 51, 'en', '2026-02', 'https://github.com/aulekator/Polymarket-BTC-15-Minute-Trading-Bot', 573, 'fair_value', 'fair_value', true, true,
 '七阶段架构的 15m BTC 涨跌 bot，多信号 + 风控 + 自称自学习。573★。',
 '外部价格与技术指标合成公平概率，阈值触发。',
 '短周期 bot 占比极高；公开参数衰减快；需 TWAP 后数据重做。',
 'AI 策略构建层', '降为观察项，必须用改版后 15m 数据重跑。'),
('btc-15m-krajekis', 'BTC 15 分钟交易助手', 'PolymarketBTC15mAssistant', 'crypto', '15m', 'catalogued', 4, 47, 'en', '2026-01', 'https://github.com/FrondEnt/PolymarketBTC15mAssistant', 987, 'fair_value', 'fair_value', false, true,
 '实时 15m BTC 助手，987★。偏辅助决策，不是完整执行核。',
 '盘口与外部价格对照，给人工下单提示。',
 '无严格回测披露；助手类产品容易变成追涨。',
 '策略与意图层', '只作盘口可视化对照，不自动下单。'),
('btc-5m-momentum', 'BTC 5 分钟动量技能', '5min-btc-polymarket', 'crypto', '5m', 'catalogued', 5, 44, 'en', '2026-04', 'https://github.com/Novals83/5min-btc-polymarket', 746, 'momentum', 'fair_value', true, true,
 'OpenClaw skill：BTC 5m 动量，可配风控与对冲。746★。',
 '短窗动量 + 可选对冲。技能形态方便 Agent 调用。',
 '5m 是拥挤最严重的市场；动量在费用峰值附近。',
 '策略与意图层', '默认归档观察，除非 TWAP 后仍有稳定 CLV。'),
('btc-5m-ml-ensemble', 'BTC 5 分钟 LGBM/XGB/LSTM', 'nadnad250 polymarket-bot', 'crypto', '5m', 'catalogued', 5, 48, 'en', '2026-04', 'https://github.com/nadnad250/polymarket-bot', 3, 'ml_ensemble', 'fair_value', true, true,
 '星少但机制独特：LightGBM + XGBoost + LSTM 集成，GitHub Actions 自动训练，Pages 仪表盘。',
 'K 线特征进三个模型，投票或加权得到涨跌概率。',
 '样本外几乎必然衰减；训练-交易泄漏风险；3★ 维护不确定。',
 '科学诚信与评估层', '先查训练窗口是否避开成交时刻，再谈纸面。'),
('mcp-poly-trade', 'Polymarket MCP 交易服务器', 'polymarket-mcp-server', 'infra', 'Agent 工具', 'catalogued', 3, 63, 'en', '2025-11', 'https://github.com/caiovicentino/polymarket-mcp-server', 655, 'ai_framework', 'ai_agent', true, false,
 '给 Claude 的 MCP：45 个工具，实时监控与安全阀。655★。',
 '市场发现、下单、持仓、风控封装成 Agent 工具，不是 alpha。',
 'Agent 乱下单；官方 Polymarket/agents 已归档，生态改走 MCP。',
 'AI 策略构建层', '只读工具可接 Orbit 研究，写单工具默认关闭。'),
('paper-agent-next', 'Agent 纸面交易 MCP', 'polymarket-paper-trader', 'infra', '纸面', 'evaluated', 2, 76, 'en', '2026-03', 'https://github.com/agent-next/polymarket-paper-trader', 377, 'infrastructure', 'data', true, false,
 '专为 AI Agent 做的纸面模拟：MCP、活盘口、策略回测。npx clawhub 可装。',
 '活盘口驱动纸面撮合，给 Agent 一个不会真亏钱的执行沙盒。',
 '纸面成交 ≠ 实盘队列；仍缺 taker 费与 TWAP 模型。',
 '科学诚信与评估层', '对照 Nautilus 回测底座，看能否复用盘口回放。'),
('kalshi-poly-xarb', 'Kalshi ↔ Polymarket 跨所', 'polymarket-arbitrage', 'cross', '跨所', 'evaluated', 2, 73, 'en', '2026-05', 'https://github.com/ImMike/polymarket-arbitrage', 0, 'cross_venue', 'structure_arb', true, true,
 '扫 1 万+ 市场找同事件在 Kalshi 与 Polymarket 的价差。X 上 PredictX 同类警报整月在喊 10¢+ 缺口。',
 '匹配同事件 → 扣费后价差 → 两边对锁。体育/电竞最肥，加密 15m 也常见。',
 '匹配经常对错事件；资金分割与提现延迟；警报里大量 Delayed。非原子。',
 '确定性控制层', '先做事件 ID 对照表，纸面只记 Delayed=不可成交。'),
('esports-book-arb', '电竞跨所价差', 'KalshiPolyArb CS2/LoL', 'sports', '电竞', 'catalogued', 3, 64, 'en', '2026-06', '', 0, 'cross_venue', 'sharp_line', true, true,
 '2026-06 X 检索：@KalshiPolyArb 持续报 CS2 地图与 LoL 的 Kalshi vs Polymarket 价差，ROI 常见 0.3–1.4%，多数标记 Delayed。',
 '同一局地图/比赛两边买相反结果，吃价差。延迟标注说明多数窗口零售追不到。',
 '地图结算源不一致；延迟后价差消失；电竞盘深度薄。',
 '执行路由层', '只统计非 Delayed 样本的真实可成交率，再谈接入。'),
('trader-profiler', '地址级交易员画像 CLI', 'polymarket-toolkit', 'cross', '跟单研究', 'catalogued', 3, 60, 'en', '2026-03', 'https://github.com/runesleo/polymarket-toolkit', 189, 'copy_trading', 'copy', false, false,
 '从地址画像 Polymarket 交易员：CLI + AI Skills。比盲跟单多一层筛选。',
 '拉成交与持仓，算胜率、品类、持仓时间，输出可跟名单。',
 '历史胜率不可复现；跟单仍慢一跳。',
 '数据与审计层', '接到 smart-money-bot 的前筛，禁止市价追单。'),
('geo-osint-sim', '地缘 OSINT 仿真', 'hermes-geopolitical-market-sim', 'world', '地缘', 'catalogued', 3, 54, 'en', '2026-03', 'https://github.com/nativ3ai/hermes-geopolitical-market-sim', 129, 'news', 'news', false, true,
 'WorldOSINT + Polymarket + MiroFish 工作流，把开源情报仿真接到地缘合约。',
 '情报图 → 情景仿真 → 市场隐含概率对照。',
 '仿真不是结算源；叙事市流动性两极。',
 '策略与意图层', '只对高流动性冲突/制裁合约做人工对照。'),
('limitless-xarb', '三所套利扫描', 'arb-bot', 'cross', '跨所', 'catalogued', 3, 62, 'en', '2026-08', 'https://github.com/connectcomputers/arb-bot', 0, 'cross_venue', 'structure_arb', true, true,
 '2026-08 新仓：同时扫 Polymarket / Kalshi / Limitless。机制与 ImMike 同类，多一个 Limitless 腿。',
 '三所同事件价差，扣费后对锁。',
 'Limitless 深度与费用未验证；三腿更难原子。',
 '确定性控制层', '并入跨所对照表，Limitless 单独测深度。');

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 82, '集合计数即 q，和 weather-ensemble-nate 同族但多了 Kalshi 腿与 Kelly。必须先修纽约结算站，否则预报再准也亏。'
from strategies where slug = 'weather-gfs-kelly';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 78, '少见的把失效模型拆掉并公布纸面回撤的天气仓。T+0 买 NO 带值得复现；7–8 月亏损说明高斯肥尾要改。'
from strategies where slug = 'weather-edge-no';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'research_only', 42, '梗策略，基率在政治市场上不可靠。只作对照，不上实盘。'
from strategies where slug = 'nothing-ever-happens';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 91, '数据层优先级仅次于官方 CLOB 历史。所有拥挤/跟单/短周期结论应先在这套公开成交上对过。'
from strategies where slug = 'becker-pm-dataset';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 73, '跨所价差真实存在，但 X 警报大量 Delayed。没有事件对照表之前，纸面利润会高估一个数量级。'
from strategies where slug = 'kalshi-poly-xarb';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'research_only', 44, '5m 动量公开技能。默认视为拥挤失效，除非改版后数据给出稳定正 CLV。'
from strategies where slug = 'btc-5m-momentum';

insert into pipeline_events (strategy_id, event_type, detail)
select id, 'catalogued', '2026-08 按月检索入库（GitHub+X，已剔除 SEO 空壳）'
from strategies where slug in (
  'weather-gfs-kelly','weather-edge-no','nothing-ever-happens','trump-code','digital-oracle',
  'news-pipeline-brody','becker-pm-dataset','wangzj-tape','pmxt-unified','polybot-re',
  'btc-15m-aulekator','btc-15m-krajekis','btc-5m-momentum','btc-5m-ml-ensemble','mcp-poly-trade',
  'paper-agent-next','kalshi-poly-xarb','esports-book-arb','trader-profiler','geo-osint-sim','limitless-xarb'
);

insert into pipeline_events (strategy_id, event_type, detail)
select id, 'evaluated', '月度入库后完成初评'
from strategies where slug in (
  'weather-gfs-kelly','weather-edge-no','becker-pm-dataset','pmxt-unified','paper-agent-next','kalshi-poly-xarb'
);

insert into strategy_notes (strategy_id, body)
select id, '结算站：作者表写 NYC=KNYC。Orbit 天气规则是 KLGA。未改对照表前不得 paper 纽约档。'
from strategies where slug = 'weather-gfs-kelly';

insert into strategy_notes (strategy_id, body)
select id, '作者审计：日最高温用结算站 METAR 与市场结算一致 93%，ERA5 网格 66%。巴黎是 Le Bourget 不是 CDG。这点应写进所有天气策略的站点表。'
from strategies where slug = 'weather-edge-no';

insert into strategy_notes (strategy_id, body)
select id, '2026-07 X 上 Gravia 延迟暴富帖与本仓同类。无钱包哈希，按月检索决定不入库新延迟 bot。'
from strategies where slug = 'polybot-re';

insert into data_sources (name, kind, url, coverage, notes, priority) values
('Jon-Becker PM dataset', 'archive', 'https://github.com/Jon-Becker/prediction-market-analysis', 'Polymarket + Kalshi 市场与成交公开集', '回测对照优先用这个，而不是付费 tick', 1),
('SII-WANGZJ 1.1B tape', 'archive', 'https://github.com/SII-WANGZJ/Polymarket_data', '约 11 亿笔成交多格式', '无 L2，跟单/拥挤研究用', 2),
('PMXT', 'vendor', 'https://github.com/pmxt-dev/pmxt', 'Polymarket/Kalshi 统一 API', '跨所只读扫描', 2),
('PredictX / KalshiPolyArb', 'vendor', 'https://predictxglobal.com', 'Kalshi vs Polymarket 实时价差警报', '大量 Delayed，不能当可成交记录', 3);
