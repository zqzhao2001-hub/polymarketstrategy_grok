create table if not exists strategies (
  id serial primary key,
  slug text not null unique,
  name text not null,
  name_en text not null,
  category text not null,
  subcategory text not null default '',
  status text not null default 'catalogued',
  priority integer not null default 3,
  confidence integer not null default 50,
  source_lang text not null default 'en',
  source_date text not null default '',
  github_url text not null default '',
  stars integer not null default 0,
  edge_type text not null default '',
  paper_ready boolean not null default false,
  fee_sensitive boolean not null default true,
  summary text not null default '',
  mechanism text not null default '',
  risks text not null default '',
  orbit_layer text not null default '',
  next_action text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists strategies_category_idx on strategies (category);
create index if not exists strategies_status_idx on strategies (status);
create index if not exists strategies_priority_idx on strategies (priority);

create table if not exists evaluations (
  id serial primary key,
  strategy_id integer not null references strategies(id),
  verdict text not null,
  score integer not null default 0,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists strategy_notes (
  id serial primary key,
  strategy_id integer not null references strategies(id),
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists pipeline_events (
  id serial primary key,
  strategy_id integer not null references strategies(id),
  event_type text not null,
  detail text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists data_sources (
  id serial primary key,
  name text not null,
  kind text not null,
  url text not null default '',
  coverage text not null default '',
  notes text not null default '',
  priority integer not null default 3
);

insert into strategies (slug, name, name_en, category, subcategory, status, priority, confidence, source_lang, source_date, github_url, stars, edge_type, paper_ready, fee_sensitive, summary, mechanism, risks, orbit_layer, next_action) values
('backtest-nautilus', '预测市场回测框架', 'prediction-market-backtesting', 'infra', '回测', 'queued_backtest', 1, 92, 'en', '2026-04', 'https://github.com/evan-kolberg/prediction-market-backtesting', 1200, 'infrastructure', true, false,
 '基于 NautilusTrader 的 Polymarket 回测扩展，含费用、滑点、延迟与 maker rebate 建模。',
 '自定义交易所适配器 + 历史盘口回放 + Optuna 优化 + 多市场联合组合回测。',
 'Kalshi L2 历史不全；短周期加密市场需按 TWAP 改版重校准。',
 '科学诚信与评估层', '优先接入 Orbit 回测引擎，作为所有策略的统一验证底座。'),
('trading-agents', '多智能体交易框架', 'TradingAgents', 'infra', 'AI 编排', 'evaluated', 1, 88, 'en', '2026-07', 'https://github.com/TauricResearch/TradingAgents', 99800, 'ai_framework', true, false,
 '分析师/研究员/交易员/风控/组合管理多智能体，已支持 Polymarket 数据源。',
 'LangGraph 角色辩论 + 多 LLM + 决策日志与 checkpoint。',
 '通用金融框架，需为预测市场重写 Trader 与结算语义。',
 'AI 策略构建层 / 编排监督', '映射到 Orbit 七个 Agent 角色，先做只读分析。'),
('polyweather', 'PolyWeather 天气量化', 'PolyWeather', 'weather', '温度档位', 'queued_backtest', 1, 86, 'zh', '2026-08', 'https://github.com/yangyuan-zhen/PolyWeather', 277, 'forecast_mispricing', true, true,
 '聚合多源预报与 METAR，DEB 模型校准城市温度概率桶。',
 '结算源优先观测 + TAF 时序叠加 + 市场档位映射 + Kelly 仓位。',
 '结算气象站可能变更；城市偏差需单独校准。',
 'AI 策略构建层', '用历史温度结算对齐 NOAA/ASOS，先 paper。'),
('weather-ensemble-nate', '173 成员集合预报天气 bot', 'polymarket-weather-bot', 'weather', '集合预报', 'evaluated', 1, 84, 'en', '2026-05', 'https://github.com/natestokens/polymarket-weather-bot', 0, 'ensemble_bias', true, true,
 'ECMWF/GEFS/ICON 集合 + 城市偏差校正，对温度档位找定价缺口。',
 '集合成员落入档位计数为概率，edge>阈值买入，用 ASOS 复盘。',
 '样本短；城市偏差不稳定；公开 edge 易被挤薄。',
 'AI 策略构建层', '复现偏差表，限制白名单城市。'),
('weather-ladder-tail', '天气阶梯与尾部风险', 'Weather ladder + tail', 'weather', '结构策略', 'evaluated', 1, 83, 'zh', '2026-04', '', 0, 'ladder_tail', true, true,
 '文档核心玩法：相邻 3–4 档小额包围；远尾极端温度在别人回避时埋伏。',
 '多档 YES 覆盖结算区间，一档命中覆盖成本；尾部买低价远档博凸性。',
 '过早扫低价档可能全军覆没；尾部流动性极差。',
 '策略与意图层', '写成 DSL 规则：档位数、总代价上限、尾部价格带。'),
('weather-nowcast', 'METAR 锁仓 nowcast', 'polyWeather nowcast', 'weather', '当日锁定', 'ai_reading', 2, 80, 'en', '2026-06', 'https://github.com/vulfff/polyWeather', 0, 'observation_lock', true, false,
 '当日最高温只升不降，观测越过阈值后市场若未充分定价即可锁边。',
 'Iowa Mesonet METAR 轮询 + 与结算站对齐 + 结构套利检测。',
 '错误机场/错误结算源会把正确预报做成亏损。',
 '确定性控制层', '建立结算站对照表，禁止近似机场。'),
('weather-extreme', '极端值天气下注', 'Extreme value weather', 'weather', '低价 YES', 'catalogued', 3, 62, 'en', '2026-04', 'https://github.com/idlepraxis/polymarket-weather-bot', 0, 'longshot', true, true,
 '买 3–12¢ 的 YES，或在 YES>50¢ 时买 NO，配合 NWS 10% 最小 edge。',
 '价格纪律 + 质量优于数量，限制每日笔数。',
 '次 3¢ 陷阱与逆向选择；公开策略易拥挤。',
 '策略与意图层', '仅作为尾部模块，不单独做主策略。'),
('kalshi-weather-ml', 'Kalshi 天气误差学习', 'Kalshi Weather Model', 'weather', '跨平台', 'catalogued', 2, 70, 'en', '2026-06', 'https://github.com/AruneshDev/Automated-Trading-System-Kalshi-Weather-Model', 127, 'model_error', true, true,
 '学习多天气源在不同城市的历史误差，修正后再交易。',
 'XGBoost 预测次日最高温，Kalshi API 自动下单。',
 'Kalshi 与 Polymarket 结算源不同，不可直接搬仓。',
 '科学诚信与评估层', '迁移误差学习思路到 Polymarket 温度市场。'),
('cloddsbot', 'CloddsBot 多策略 Agent', 'CloddsBot', 'general', '工具箱', 'ai_reading', 2, 74, 'en', '2026-06', 'https://github.com/alsk1992/CloddsBot', 740, 'multi_strategy', true, true,
 '118+ 策略：延迟、Momentum、Penny Clipper、Smart Routing、DCA、Expiry Fade。',
 '自托管 Claude Agent，跨 Polymarket/Kalshi/CEX/DEX。',
 '覆盖面广但单策略深度不一；免费开源 edge 衰减快。',
 'AI 策略构建层', '抽取可回测的子策略模块，不整仓照搬。'),
('lp-tool', '限价单流动性工具', 'polymarket_lp_tool', 'general', '做市奖励', 'evaluated', 2, 78, 'zh', '2026-06', 'https://github.com/lihanyu81/polymarket_lp_tool', 407, 'maker_rebate', true, false,
 '自动管理限价单，最大化流动性奖励，Rust 主实现。',
 '按盘口深度与奖励 δ 重定价，防狙击与冷却。',
 '库存偏斜与新闻冲击时会被扫。',
 '执行路由层 / 确定性控制层', '作为 maker 执行底座，不作为方向判断。'),
('smart-money-bot', 'Smart Money 跟单 bot', 'Polymarket-bot', 'general', '跟单', 'ai_reading', 2, 68, 'en', '2026-01', 'https://github.com/MrFadiAi/Polymarket-bot', 537, 'copy_trading', true, true,
 '筛选高胜率高盈亏比钱包生成跟单列表，含套利与 DipArb。',
 '多层日/月/回撤风控 + dashboard + dry/live。',
 '跟单永远慢一区块；高手成交即把价格推高。',
 '策略与意图层', '只作信号输入，禁止市价追单。'),
('toolkits-harrier', '预测市场交易工具箱', 'Prediction Markets Trading Bot Toolkits', 'general', '工具箱', 'evaluated', 2, 76, 'en', '2026-06', 'https://github.com/HarrierOnChain/Prediction-Markets-Trading-Bot-Toolkits', 408, 'multi_strategy', true, true,
 'Rust 生产级，10 策略：跟单、套利、鲸鱼、做市、体育、sniper。',
 '单执行核 + 多交易所适配 + dry-run + 熔断。',
 '体育与短周期加密竞争激烈。',
 '执行路由层', '复用执行核与 dry-run，策略逐个接入评估。'),
('awesome-pm-tools', '预测市场工具目录', 'Awesome Prediction Market Tools', 'infra', '目录', 'catalogued', 3, 60, 'en', '2026-06', 'https://github.com/aarora4/Awesome-Prediction-Market-Tools', 696, 'index', false, false,
 '30+ AI Agent、分析、API、仪表盘、跟单、告警合集。',
 '社区维护索引，不是单一策略。',
 '条目质量参差，需人工筛选。',
 '数据与审计层', '作为持续挖矿入口，不入库为可交易策略。'),
('yes-no-arb', 'YES+NO 互补套利', 'karb complementary arb', 'general', '无风险套利', 'evaluated', 2, 71, 'en', '2026-08', 'https://github.com/kmizzi/karb', 0, 'complements', true, true,
 '当 YES 与 NO 买价之和小于 1 时同时买入锁定利润。',
 'WebSocket 多连接扫盘 + 低延迟并行下单 + 流动性过滤。',
 '非原子执行；CLOB 上双 taker 经常买不到理论价差；手续费吞噬薄利。',
 '确定性控制层', '只在 VWAP+费用后利润≥5¢ 且深度足够时执行。'),
('latency-arb', 'Binance 延迟套利', 'latency arb 2.7s', 'crypto_short', '延迟', 'catalogued', 4, 48, 'en', '2026-08', 'https://github.com/ZeroPointIntel/polymarket-arbitrage-trading-bot', 0, 'latency', true, true,
 '利用 Binance 现货与 Polymarket 预言机约 2.7 秒滞后。',
 '热路径零分配 + Kelly + dump-hedge 完整集合。',
 'TWAP 改版与 taker 延迟使纯延迟策略大幅失效；需机房共址。',
 '执行路由层', '降为研究项，不作为零售主策略。'),
('twap-external', 'TWAP 后外部定价', 'Post-TWAP fair value', 'crypto_short', '5m/15m', 'ai_reading', 3, 64, 'en', '2026-08', 'https://github.com/Benjam1nCup/Polymarket-trading-bot-python-V2', 0, 'fair_value', true, true,
 '用外部 BTC/ETH 动量、波动、盘口失衡估计公平概率，自适应 TWAP 执行。',
 '模型概率 vs 市场价格，edge 消失即停。',
 '短周期市场 bot 占比极高，回测好看实盘冲击大。',
 'AI 策略构建层', '必须用 TWAP 结算后的数据重做回测。'),
('complete-set-mm', '完整集合做市', 'Complete-set inventory', 'crypto_short', '做市', 'catalogued', 3, 66, 'en', '2026-08', '', 0, 'inventory', true, false,
 '公开 HFT 钱包拆解：多数仓位做成 Up+Down<1，残差做方向。',
 '分阶段限价买两侧，匹配完整集合，留下受控方向敞口。',
 '需要高频成交与精细库存；小资金 Gas 占比过高。',
 '确定性控制层', '先在 paper 复现完整集合逻辑。'),
('bregman-arb', '组合市场数学套利', 'Bregman / Frank-Wolfe arb', 'politics', '逻辑依赖', 'ai_reading', 1, 81, 'zh', '2026-08', '', 0, 'combinatorial', true, true,
 '用边际多面体、Bregman 投影与整数规划捕捉跨市场逻辑定价错误。',
 'LLM 初筛依赖关系 + Gurobi/近似求解 + VWAP 执行验证。',
 '工程门槛极高；非原子多腿；论文统计多数组合套利未能成交。',
 '科学诚信与评估层', '先实现单市场互补 + 简单蕴含约束，再考虑投影。'),
('negrisk-arb', 'NegRisk 多结果套利', 'NegRisk scanner', 'politics', '多结果', 'evaluated', 2, 75, 'en', '2026-06', 'https://github.com/matthewnyc2/arbitrage', 0, 'categorical', true, true,
 '分类事件所有结果 best-ask 之和 < 1 时买入完整集合。',
 '走订单簿深度真实 sizing，扣费用与 gas，paper 模式。',
 '腿数多、流动性最短板决定规模。',
 '确定性控制层', '接入大选/提名类市场扫描。'),
('election-atomic', '大选原子结果对冲', 'Election atomic outcomes', 'politics', '结构对冲', 'catalogued', 2, 72, 'zh', '2024-11', 'https://github.com/m0wer/polyarb', 0, 'logical_hedge', true, true,
 '把总统+普选票拆成互斥原子结果，买入覆盖组合锁定价差。',
 'OR 关系配置多腿，使任意真实世界结果都兑付。',
 '历史案例；机制与费用已变，需用当前市场重建约束。',
 '策略与意图层', '用当前政治市场重写约束图。'),
('poly-maker-pol', '政治市场做市', 'poly-maker', 'politics', '做市', 'catalogued', 3, 63, 'en', '2026-06', 'https://github.com/warproxxx/poly-maker', 0, 'market_making', true, false,
 '仅 maker，按奖励与波动筛选政治市场，双边报价。',
 '微价格 + 库存偏斜 + 新闻冲击时撤报价。',
 '新闻跳空会留下有毒库存。',
 '执行路由层', '仅在奖励覆盖价差与库存风险时开启。'),
('news-alpha', '新闻语义 Alpha', 'Polymoney news alpha', 'politics', '舆情', 'ai_reading', 3, 58, 'en', '2026-06', 'https://github.com/natekali/polymoney', 0, 'news', true, true,
 '七源新闻抓取，语义匹配市场，DeepSeek 决策，Kelly 下单。',
 '置信度与 edge 双阈值；兼做互补套利。',
 '新闻滞后与幻觉；政治市场常已被知情交易抢先。',
 'AI 策略构建层', '只作研究信号，人工确认后再入意图层。'),
('sports-devig', '体育博彩去水对冲', 'polymm de-vig', 'sports', '跨场所', 'evaluated', 2, 77, 'en', '2026-06', 'https://github.com/kachence/polymm', 0, 'sharp_line', true, true,
 '用体育博彩公平概率在 Polymarket 挂单，成交后对冲锁套利。真实钱包约 +$5k。',
 'the-odds-api 去水 → 优于盘口 1¢ 挂单 → 单边成交后对侧锁仓。',
 '作者明确：原样跑会输给更快 bot；方向残差会亏钱。',
 '执行路由层', '复现去水定价，强制成交后对冲，禁止裸方向。'),
('soccer-live', '足球盘中结构', 'Soccer live archetypes', 'sports', '盘中', 'catalogued', 3, 67, 'en', '2026-05', '', 0, 'in_play', true, true,
 '赛前平局价值、30 分钟后无进球锚定、红牌反应、半场 fade。',
 '时间衰减快于市场价格重估时买入/卖出对应合约。',
 '需要实时事件源；一粒进球翻转全部论点。',
 '策略与意图层', '先做赛前平局 mispricing，盘中后置。'),
('sports-clv', '体育 CLV 与伤停窗口', 'Sports CLV / injury', 'sports', '信息', 'catalogued', 3, 61, 'en', '2026-06', '', 0, 'news_window', true, true,
 '对照 Pinnacle 等尖盘；伤停新闻后 60–120 秒人群过激。',
 '正 CLV 作为长期 edge 指标；不追第一跳。',
 '零售速度难赢 bot；需限价而非市价。',
 'AI 策略构建层', '建立尖盘对照与记者源，不自动市价。'),
('us-bs-binary', '美股二元定价', 'Equity binary BS', 'us_stocks', '单日涨跌', 'ai_reading', 2, 73, 'zh', '2026-05', '', 0, 'option_pricing', true, true,
 '文档方案：用 Black-Scholes/波动率把期权链映射到预测市场概率，区分日盘夜盘。',
 '数字现金或无期权定价；SVI 曲面插值到期；比较市场隐含概率。',
 '美股相关 Polymarket 合约较少；波动率制度切换。',
 '科学诚信与评估层', '先接一条期权链 API，对单日涨跌合约做定价残差扫描。'),
('last30days', '30 日舆情研究技能', 'last30days-skill', 'infra', '舆情', 'catalogued', 3, 65, 'en', '2026-04', 'https://github.com/mvanhorn/last30days-skill', 59200, 'research', false, false,
 '跨 Reddit/X/YouTube/HN/Polymarket 合成近 30 天舆情。',
 '按真实参与度排序，输出带证据的摘要。',
 '不是交易策略，是信号层输入。',
 '数据与审计层', '接到政治/美股事件的研究管道。'),
('clob-history', '官方价格历史 API', 'CLOB prices-history', 'infra', '数据', 'queued_backtest', 1, 90, 'en', '2026-06', 'https://docs.polymarket.com/api-reference/markets/get-prices-history', 0, 'data', true, false,
 '官方 CLOB 按 token 拉取价格时间序列，支持 interval 与 fidelity。',
 'Gamma 发现市场 + CLOB 历史 + Data API 成交。',
 '超长历史与 L2 深度有限，需第三方补全。',
 '数据与审计层', '封装为 Orbit 数据层统一客户端。');

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 90, '回测底座优先级最高。缺少它则所有公开 bot 都无法科学评估。需补 TWAP 结算与动态 taker 费模型。'
from strategies where slug = 'backtest-nautilus';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 86, '天气是当前最适合 Orbit 先落地的细分：结算客观、日频复利、文档已有阶梯/尾部方法论，公开代码可对照。'
from strategies where slug = 'polyweather';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'research_only', 48, '延迟套利对零售不友好。TWAP 与 taker 延迟后，公开延迟 bot 默认视为失效案例。'
from strategies where slug = 'latency-arb';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 81, '数学框架正确，但不能直接上实盘。先做约束图与单市场互补，再考虑投影求解。'
from strategies where slug = 'bregman-arb';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 77, '少见的带公开钱包对账的体育代码。核心可迁移的是去水定价 + 强制对冲，而不是原仓库参数。'
from strategies where slug = 'sports-devig';

insert into pipeline_events (strategy_id, event_type, detail)
select id, 'catalogued', '从核心推文与三语检索入库' from strategies;

insert into pipeline_events (strategy_id, event_type, detail)
select id, 'evaluated', '完成初评，进入待回测'
from strategies where status in ('evaluated', 'queued_backtest', 'ai_reading');

insert into data_sources (name, kind, url, coverage, notes, priority) values
('Polymarket CLOB prices-history', 'official_api', 'https://docs.polymarket.com/api-reference/markets/get-prices-history', '单 token 价格序列', '免费，历史深度有限', 1),
('Polymarket Gamma API', 'official_api', 'https://gamma-api.polymarket.com', '市场发现、标签、结算规则', '天气/体育 tag 过滤', 1),
('Polymarket Data API', 'official_api', 'https://data-api.polymarket.com', '成交与用户历史', '无完整 L2', 1),
('polyReplay', 'vendor', 'https://polyreplay.dev/', 'BTC/ETH Up-Down tick', '采集止于 2026-07-17', 2),
('LuciferForge historical', 'vendor', 'https://github.com/LuciferForge/polymarket-historical-data', '15 分钟快照 22k 市场', '含体育/政治/加密分类', 2),
('PMData', 'vendor', 'https://pmdata.dev/polymarket-data', 'L2 盘口与成交 parquet', '适合执行建模', 2),
('Telonex', 'vendor', 'https://telonex.io/', 'tick 成交/盘口/链上 fill', '多年深度，付费', 3),
('Open-Meteo / NOAA / ECMWF', 'weather', 'https://open-meteo.com', '集合预报与观测', '必须对齐结算气象站', 1),
('the-odds-api', 'sports', 'https://the-odds-api.com', '博彩公平概率', '体育去水', 2),
('期权链 API（文档方案）', 'equities', '', '美股隐含波动率与二元定价', '日盘/夜盘需分波动率', 2);

insert into strategy_notes (strategy_id, body)
select id, '用户文档：阶梯买入相邻温度区间，使单一命中覆盖整组成本；尾部在他人回避时寻找 10–20 倍机会。'
from strategies where slug = 'weather-ladder-tail';

insert into strategy_notes (strategy_id, body)
select id, '用户文档：美股单日涨跌用 BS 定价，关键参数是波动率，且日盘夜盘不同，后来接入完整期权链。'
from strategies where slug = 'us-bs-binary';

insert into strategy_notes (strategy_id, body)
select id, '评论共识：免费开源多半红利期已过，学结构、严格回测，不要假设能印钞。'
from strategies where slug = 'cloddsbot';
