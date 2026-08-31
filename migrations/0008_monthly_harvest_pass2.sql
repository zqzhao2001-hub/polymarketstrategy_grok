-- Second monthly pass: 2024-09 and 2025-07..2025-10 backfill,
-- plus unique mechanisms missed in 0007 (Wang Transform, Rust xarb, tennis, logit MM).

insert into harvest_log (month, channel, scanned, kept, spam, highlight, notes) values
('2024-09', 'github', 22, 1, 14, 'Kalshi 简易做市', '回扫到 rodlaf/KalshiMarketMaker 324★。机制简单，只作 Kalshi 做市对照。'),
('2025-07', 'github', 68, 2, 49, 'Kalshi 独立概率 + 官方做市 keeper', 'OctagonAI 深研究+Kelly+五闸；官方 poly-market-maker 作执行参考。SEO 克隆丢掉。'),
('2025-08', 'github', 54, 1, 41, 'Polyseer 贝叶斯双边研究', 'yorkeccak/Polyseer 668★。不是下单核，是证据分级研究层。'),
('2025-09', 'github', 47, 0, 38, '本月新机制为零', 'Harrier 工具箱已在初版目录。其余为 copy/sniper SEO。'),
('2025-10', 'github', 81, 2, 62, 'poly_data 订单事件 + 临近结算买热门', 'warproxxx/poly_data 2305★；near-end 只买 0.90–0.98。dr-manhattan 与 PMXT 重复未入库。');

update harvest_log set scanned = 73, kept = 3, spam = 53,
  highlight = 'Becker 数据集 + BTC 1h 跨所',
  notes = '第二轮补 CarlosIbCu 1h BTC Kalshi↔Poly。MCP 仍在。'
where month = '2025-11';

update harvest_log set scanned = 70, kept = 3, spam = 52,
  highlight = 'polybot 逆向 + Rust 跨所 + RL 融合',
  notes = '补 taetaehoho Rust SIMD 跨所、humanplane PPO 融 Binance 进 15m。延迟仓仍不入库。'
where month = '2025-12';

update harvest_log set scanned = 112, kept = 4, spam = 90,
  highlight = 'pmxt + 11 亿成交 + 体育跨所',
  notes = '补 meloner3 体育 Kalshi↔Poly Rust。5m 助手仍只观察。'
where month = '2026-01';

update harvest_log set scanned = 123, kept = 6, spam = 93,
  highlight = 'Wang Transform + logit 做市核',
  notes = '补 oracle3（291k 合同校准）、bs-p AVX-512 做市核、sports-skills、官方 CLI。GFS 天气仍在。'
where month = '2026-02';

update harvest_log set scanned = 76, kept = 2, spam = 60,
  highlight = '电竞价差 + 热门长尾反转',
  notes = '补 arXiv:2606.04217：Polymarket 低概率 YES 被高估，与赛马长尾方向相反。'
where month = '2026-06';

update harvest_log set scanned = 112, kept = 2, spam = 91,
  highlight = 'Limitless 三所 + 网球盘中对照',
  notes = '补 livetennisapi 只读网球工具。退休/退赛结算 Poly 与 Kalshi 不同。SEO 空壳仍丢掉。'
where month = '2026-08';

insert into strategies (slug, name, name_en, category, subcategory, status, priority, confidence, source_lang, source_date, github_url, stars, edge_type, family, paper_ready, fee_sensitive, summary, mechanism, risks, orbit_layer, next_action) values
('oracle3-wang', 'Wang Transform 定价引擎', 'oracle3', 'cross', '偏差校准', 'queued_backtest', 1, 84, 'en', '2026-02', 'https://github.com/YichengYang-Ethan/oracle3', 249, 'wang_transform', 'structure_arb', true, true,
 '用 Wang Transform 把真实概率映到市场价格。291,309 份已结算合同校准 λ̂≈0.183，即 50/50 合同常被买到 0.57。8 类概率约束套利 + Kelly。633 测试。',
 'p_mkt = Φ(Φ⁻¹(p*)+λ)。分层模型随成交量、天数、距离 0.5 调整 λ。约束：跨所同价、互斥和、蕴含、条件概率、事件求和。',
 '约束腿非原子；Solana 腿与 Polymarket 结算源不同；论文 λ 是全样本，短周期加密要单拆。',
 '科学诚信与评估层', '先复现 λ 在天气/政治/体育子集，跨所腿记 Delayed=不可成交。'),
('poly-kalshi-arb-rs', 'Rust 跨所套利（含 Kalshi 费）', 'poly-kalshi-arb', 'cross', '跨所', 'evaluated', 2, 76, 'en', '2025-12', 'https://github.com/taetaehoho/poly-kalshi-arb', 443, 'cross_venue', 'structure_arb', true, true,
 'Rust 实现 Kalshi↔Polymarket。检测式：A 所 YES 卖一 + B 所 NO 卖一 < 1。Kalshi 费 ceil(0.07×n×p×(1-p)) 写进检测。SIMD、熔断、DRY_RUN。',
 '四类：poly YES+kalshi NO、反向、同所 YES+NO。锁盘口缓存，两边并发下单。',
 '匹配会错事件；资金分割；Polymarket 已不是零费。非原子。',
 '确定性控制层', '并入跨所事件对照表，Kalshi 费按现行公式重算后再 paper。'),
('tennis-live', '网球盘中比分对照', 'polymarket-tennis', 'sports', '盘中', 'evaluated', 2, 74, 'en', '2026-08', 'https://github.com/livetennisapi/polymarket-tennis', 247, 'in_play', 'in_play', true, true,
 '只读：Gamma 发现网球盘，和 Live Tennis 比分/发球/破发点对齐。400+ 单打盘。作者声明永不下单。',
 '球员名+日期匹配，歧义返回空。破发点=接发占 AD 或 40 且发球方 0/15/30，抢七除外。',
 '厂商数据层；免费档 100 次/日；退休/退赛：polymarket.com 走 50-50，Polymarket US / Kalshi 走最后公允价。',
 '数据与审计层', '先做退休规则对照，纸面只记破发点后的价格移动，禁止自动下单。'),
('logit-mm-kernel', 'logit 空间做市核', 'polymarket-kernel / bs-p', 'crypto', '做市', 'evaluated', 2, 79, 'en', '2026-02', 'https://github.com/holypolyfoundation/bs-p', 159, 'avellaneda_stoikov', 'maker', true, false,
 'AVX-512/NEON 做市核：概率进 logit，用 Avellaneda-Stoikov 报双边。论文 Toward Black-Scholes for Prediction Markets (Shaw & Dalen 2025)。',
 'logit 报价 + 库存偏移 + 隐含信念波动率反演。热路径零分配。',
 '核不是完整策略；新闻跳空必须撤；零售延迟接不住 HFT 报价。',
 '执行路由层', '接到 complete-set-mm 的库存腿，只在高流动加密/政治纸面。'),
('fusion-rl-15m', 'Binance→Polymarket RL 融合', 'cross-market-state-fusion', 'crypto', '15m', 'catalogued', 4, 46, 'en', '2025-12', 'https://github.com/humanplane/cross-market-state-fusion', 384, 'rl_lag', 'fair_value', true, true,
 'PPO 把 Binance 期货订单流和 Polymarket 盘口融成 18 维状态，做 15m BTC/ETH/SOL/XRP。作者承认纸面按份额 PnL，不是结算。',
 '在线 PPO（MLX），动作 HOLD/BUY UP/BUY DOWN。自称胜率 23%，靠不对称赔率赚钱。',
 '纸面中间价成交；训练泄漏；TWAP 后信息滞后被压缩；公开后拥挤。',
 '科学诚信与评估层', '必须用结算结果而不是份额 PnL 重跑，否则当失效。'),
('near-end-favorite', '临近结算买热门', 'polymarket-near-end-bot', 'crypto', '短周期', 'catalogued', 4, 44, 'zh', '2025-10', 'https://github.com/liberal-laird/polymarket-near-end-bot', 31, 'resolution_fade', 'fair_value', true, true,
 '扫 1–6 分钟内结束的 Up/Down，只在 0.90–0.98 买热门。每小时 10/25/40/55 分跑一次。',
 '时间窗过滤 + 高价热门阈值 + 固定 2 USDC。',
 '费用在 90¢ 以上最重；15m 最后几分钟仍会翻转；作者未公开赎回。',
 '策略与意图层', '用官方 fee 曲线算 0.94 买入的净期望，低于费用则归档。'),
('poly-data-live', '订单事件实时采集', 'poly_data', 'infra', '数据', 'catalogued', 1, 88, 'en', '2025-10', 'https://github.com/warproxxx/poly_data', 2305, 'data', 'data', false, false,
 'Polymarket 市场、订单事件、成交结构化采集。2305★。比静态成交带多一层订单事件。',
 '拉市场目录 + 订单事件 + 成交，整理成分析表。',
 '不是 L3 队列；快照不等于可成交。',
 '数据与审计层', '作为 Orbit 订单事件底库，优先于付费 tick。'),
('favorite-longshot', '热门长尾反转', 'favorite-longshot reversal', 'cross', '校准', 'queued_backtest', 1, 80, 'en', '2026-06', 'https://arxiv.org/html/2606.04217v1', 0, 'calibration', 'structure_arb', true, true,
 'arXiv:2606.04217：Polymarket 低概率 token 实现收益为负（被高估），高概率 token 为正。与赛马长尾方向相反。作者称为 favorite-longshot reversal。',
 '按价格十分位看已实现收益。做多高概率、做空低概率 YES，按板块分层。',
 '全样本含做市与知情盘；加密短周期和天气日频可能符号不同；费用在两端不对称。',
 '科学诚信与评估层', '按天气/政治/体育/加密分别复现十分位收益，禁止混在一起下结论。'),
('btc-1h-xarb', 'BTC 1 小时跨所', 'polymarket-kalshi-btc-arbitrage-bot', 'crypto', '1h', 'catalogued', 3, 61, 'en', '2025-11', 'https://github.com/CarlosIbCu/polymarket-kalshi-btc-arbitrage-bot', 241, 'cross_venue', 'structure_arb', true, true,
 '只扫 Bitcoin 1-Hour 在 Polymarket 与 Kalshi 的价差。窗口比 5m 宽，机制仍是跨所对锁。',
 '同事件 1h 涨跌两边买相反结果，扣费后对锁。',
 '1h 结算源要对齐；非原子；警报延迟。',
 '确定性控制层', '并入跨所表，只统计非 Delayed 的 1h 样本。'),
('octagon-kalshi', 'Kalshi 独立概率 CLI', 'kalshi-trading-bot-cli', 'finance', '基本面', 'ai_reading', 3, 64, 'en', '2025-07', 'https://github.com/OctagonAI/kalshi-trading-bot-cli', 375, 'research_edge', 'news', true, true,
 '对 Kalshi 做深研究，生成独立概率，和活盘口比价，Kelly + 五道风控闸。375★。',
 '研究 → q → edge vs book → Kelly → 五闸。不是跟单。',
 'LLM 先验会编；Kalshi 结算与 Polymarket 不同；闸的阈值未公开回测。',
 'AI 策略构建层', '只取研究时间戳和独立 q，人工确认后再进意图层。'),
('polyseer-bayes', 'Polyseer 贝叶斯双边研究', 'Polyseer', 'infra', '研究', 'catalogued', 3, 58, 'en', '2025-08', 'https://github.com/yorkeccak/Polyseer', 668, 'research', 'news', false, false,
 '把 Polymarket/Kalshi 链接拆成正反两边证据，按 A/B/C/D 分级，贝叶斯合成概率。668★。不下单。',
 '规划 → 双边检索 → 批评补洞 → 对数似然更新。',
 '检索依赖付费 Valyu；LLM 会平滑分歧；不是成交。',
 '数据与审计层', '接到政治/宏观研究管道，不当交易信号。'),
('sports-skills-live', '足球/F1 实况技能', 'sports-skills', 'sports', '实况', 'catalogued', 3, 66, 'en', '2026-02', 'https://github.com/machina-sports/sports-skills', 210, 'live_data', 'in_play', false, false,
 '无密钥的足球、F1、Kalshi、Polymarket Agent 技能。给盘中结构提供实况，不是下单核。',
 '公开源拉比赛状态，接到预测市场问题。',
 '实况源延迟和覆盖未审计；F1 与足球结算源不同。',
 '数据与审计层', '先对一场足球做时间戳对照，再接到 soccer-live。'),
('official-mm-keeper', '官方做市 Keeper', 'poly-market-maker', 'cross', '做市', 'evaluated', 2, 77, 'en', '2025-07', 'https://github.com/Polymarket/poly-market-maker', 322, 'market_making', 'maker', true, false,
 'Polymarket 官方 CLOB 做市 keeper。322★。执行参考，不是 alpha。',
 '双边报价 + 库存管理 + 链上 keeper 循环。',
 '官方仓不一定跟上现行费用和奖励；新闻冲击必须撤。',
 '执行路由层', '对照 bs-p 核与 lp-tool 奖励，拆出可复用的撤单纪律。'),
('kalshi-mm-simple', 'Kalshi 简易做市', 'KalshiMarketMaker', 'cross', '做市', 'catalogued', 3, 60, 'en', '2024-09', 'https://github.com/rodlaf/KalshiMarketMaker', 324, 'market_making', 'maker', true, false,
 '在 Kalshi 部署简单做市。324★。费用和合约规格与 Polymarket 不同。',
 '双边报价，参数化价差与库存。',
 'Kalshi 费是 p(1-p) 函数；不能把 Poly 参数原样搬过去。',
 '执行路由层', '只作 Kalshi 腿对照，禁止直接复用 Poly 价差。'),
('sports-xarb-rs', '体育跨所 Rust', 'poly-kalshi-sports-bot', 'sports', '跨所', 'catalogued', 3, 67, 'zh', '2026-01', 'https://github.com/meloner3/poly-kalshi-sports-bot', 138, 'cross_venue', 'sharp_line', true, true,
 'Kalshi↔Polymarket 体育套利，Rust。比电竞 X 警报多一层可执行代码。',
 '匹配同一场比赛两边买相反结果，吃价差。',
 '联赛/盘口匹配错误常见；Delayed；电竞与球类结算源不同。',
 '执行路由层', '先统计非 Delayed 成交率，和 sports-devig 去水对冲对照。'),
('polymarket-cli', '官方 Polymarket CLI', 'polymarket-cli', 'infra', '执行', 'catalogued', 2, 82, 'en', '2026-02', 'https://github.com/Polymarket/polymarket-cli', 2868, 'infrastructure', 'data', false, false,
 '官方 Rust CLI，2868★。发现、下单、持仓的执行入口，不是策略。',
 '官方接口封装。研究只读，写单默认关。',
 'CLI 版本与费用文档可能不同步。',
 '执行路由层', '跨所只读扫描优先走官方 CLI / PMXT，不走 SEO 包装 SDK。');

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 84, '有论文和 29 万合同校准，是本轮最干净的定价模型。约束套利必须按可成交过滤，否则纸面高一个数量级。'
from strategies where slug = 'oracle3-wang';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 76, '比 ImMike 的 Python 扫描更接近可执行：费用进检测、熔断、DRY_RUN。事件匹配仍是短板。'
from strategies where slug = 'poly-kalshi-arb-rs';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 74, '只读盘中层写得很老实。破发点与退休规则值得接到 soccer-live 同类的盘中结构。'
from strategies where slug = 'tennis-live';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 79, '做市数学核，不是策略。和官方 keeper、lp-tool 一起看执行层。'
from strategies where slug = 'logit-mm-kernel';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 80, '全样本校准结论清楚：低概率 YES 被高估。必须分板块复现，不能直接当通用 fade 长尾。'
from strategies where slug = 'favorite-longshot';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 88, '订单事件比纯成交带更接近回测需要的东西。不产生交易边。'
from strategies where slug = 'poly-data-live';

insert into evaluations (strategy_id, verdict, score, body)
select id, 'research_only', 46, '纸面份额 PnL 和结算不是一回事。23% 胜率叙事在费用后大概率翻负。'
from strategies where slug = 'fusion-rl-15m';

insert into pipeline_events (strategy_id, event_type, detail)
select id, 'catalogued', '2026-08 第二轮按月检索入库（补 2024-09 与 2025-07–10，并回填漏掉的独立机制）'
from strategies where slug in (
  'oracle3-wang','poly-kalshi-arb-rs','tennis-live','logit-mm-kernel','fusion-rl-15m',
  'near-end-favorite','poly-data-live','favorite-longshot','btc-1h-xarb','octagon-kalshi',
  'polyseer-bayes','sports-skills-live','official-mm-keeper','kalshi-mm-simple','sports-xarb-rs','polymarket-cli'
);

insert into pipeline_events (strategy_id, event_type, detail)
select id, 'evaluated', '第二轮入库后完成初评'
from strategies where slug in (
  'oracle3-wang','poly-kalshi-arb-rs','tennis-live','logit-mm-kernel','favorite-longshot','poly-data-live'
);

insert into pipeline_events (strategy_id, event_type, detail)
select id, 'queued_backtest', '优先复现 λ 分层与十分位收益'
from strategies where slug in ('oracle3-wang','favorite-longshot');

insert into strategy_notes (strategy_id, body)
select id, 'λ̂=0.183 来自全样本。天气日频、政治 NegRisk、加密 5m 应分开估 λ，不能用同一个 0.57。'
from strategies where slug = 'oracle3-wang';

insert into strategy_notes (strategy_id, body)
select id, '退休/退赛：polymarket.com 走 50-50，Polymarket US 与 Kalshi 走最后公允价（ITF $0.50）。未写进对照表前不要纸面网球。'
from strategies where slug = 'tennis-live';

insert into strategy_notes (strategy_id, body)
select id, '作者自己写了纸面按份额 PnL、中间价成交、单次会话。这三条任意一条不成立，宣称的 2500% ROI 就作废。'
from strategies where slug = 'fusion-rl-15m';

insert into data_sources (name, kind, url, coverage, notes, priority) values
('warproxxx/poly_data', 'archive', 'https://github.com/warproxxx/poly_data', '市场、订单事件、成交结构化采集', '比静态成交带多订单事件', 1),
('Live Tennis API', 'sports', 'https://livetennisapi.com', '网球比分/发球/破发点', '免费 100 次/日；厂商数据', 2),
('Yang 2026 Wang Transform', 'archive', 'https://github.com/YichengYang-Ethan/prediction-market-pricing', '291k 已结算合同的 λ 校准', '全样本，分板块重估', 1),
('Polymarket-v1 Database', 'archive', 'https://arxiv.org/html/2606.04217v1', '微观结构与十分位收益', '热门长尾反转的出处', 2);
