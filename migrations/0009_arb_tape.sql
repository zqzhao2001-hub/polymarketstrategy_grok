-- Arb desk + backtest tape. Unowned research snapshots (no user_id).

create table if not exists tape_runs (
  id serial primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'ok',
  events integer not null default 0,
  markets integer not null default 0,
  books integer not null default 0,
  trades integer not null default 0,
  history_points integer not null default 0,
  arb_hits integer not null default 0,
  notes text not null default ''
);

create table if not exists tape_markets (
  condition_id text primary key,
  market_id text not null,
  event_id text not null default '',
  event_title text not null default '',
  slug text not null default '',
  question text not null,
  category text not null default 'cross',
  neg_risk boolean not null default false,
  end_date text not null default '',
  volume24 double precision not null default 0,
  liquidity double precision not null default 0,
  yes_token text not null default '',
  no_token text not null default '',
  yes_price double precision,
  no_price double precision,
  updated_at timestamptz not null default now()
);

create table if not exists tape_books (
  id serial primary key,
  condition_id text not null,
  token_id text not null,
  side text not null,
  best_bid double precision,
  best_ask double precision,
  bid_depth double precision,
  ask_depth double precision,
  snapshot_at timestamptz not null default now()
);
create index if not exists tape_books_cond_idx on tape_books (condition_id, id desc);

create table if not exists tape_trades (
  id serial primary key,
  tx_hash text not null unique,
  condition_id text,
  token_id text,
  title text not null default '',
  outcome text not null default '',
  side text not null default '',
  price double precision,
  size double precision,
  ts bigint
);

create table if not exists tape_prices (
  token_id text not null,
  t bigint not null,
  p double precision not null,
  primary key (token_id, t)
);

create table if not exists arb_scans (
  id serial primary key,
  run_id integer,
  kind text not null,
  event_id text not null default '',
  title text not null,
  category text not null default 'cross',
  gross double precision not null default 0,
  net double precision not null default 0,
  size_hint double precision not null default 0,
  verdict text not null,
  reason text not null default '',
  legs_json text not null default '[]',
  snapshot_at timestamptz not null default now()
);
create index if not exists arb_scans_run_idx on arb_scans (run_id, net desc);

insert into strategies (slug, name, name_en, category, subcategory, status, priority, confidence, source_lang, source_date, github_url, stars, edge_type, family, paper_ready, fee_sensitive, summary, mechanism, risks, orbit_layer, next_action) values
('negrisk-convert', 'NegRisk 转换套利', 'NegRisk converter arb', 'politics', '多结果', 'queued_backtest', 1, 83, 'en', '2025-11', 'https://medium.com/@navnoorbawa/negrisk-market-rebalancing-how-29m-was-extracted-from-multi-condition-prediction-markets-2f1f91644c5b', 0, 'convert', 'structure_arb', true, true,
 '一张 NO 经 NegRisk Adapter 换成其余全部 YES。IMDEA 在 17218 个条件上统计：转换通道占套利利润约 73%（约 $29M），完整集合只占 27%。',
 '买 NO_A @ ask，convert → YES_{j≠A}，按买一卖掉。只支持 NO→YES 单向（arXiv:2608.00666）。',
 '公开后拥挤；非原子；转换合约与 CLOB 结算时差；短板流动性。',
 '确定性控制层', '活盘扫描 convert 净边，纸面只记能同时吃到的深度。'),
('implication-arb', '逻辑蕴含套利', 'Implication arb', 'politics', '逻辑依赖', 'evaluated', 2, 74, 'zh', '2026-08', '', 0, 'implication', 'structure_arb', true, true,
 '若 A 蕴含 B，则 P(A)≤P(B)。违反时买 NO_A 与 YES_B：A∧B 得 1，¬A∧B 得 2，¬A∧¬B 得 1，A∧¬B 不可能。',
 '人工确认蕴含 → 用真实 NO ask 和 YES ask，禁止 1−p → 费后净边≥阈值才进意图层。',
 '约束匹配错误等于方向暴露；多事件跨盘非原子。',
 '科学诚信与评估层', '先从同一事件内的提名⊂当选、加息 50⊂加息 任何 做白名单。'),
('mint-merge-arb', '拆合 vs 订单簿', 'Mint / merge vs CLOB', 'cross', '完整集合', 'queued_backtest', 1, 79, 'en', '2026-08', 'https://arxiv.org/html/2608.00666v1', 0, 'mint_merge', 'structure_arb', true, true,
 'CTF：$1 拆成 YES+NO。若两边卖一之和 < 1 则买齐（等价 mint 更便宜）；若两边买一之和 > 1 则卖齐/合并。',
 'mint 走 taker 双吃；merge 走 taker 双卖。费用按官方 p(1−p) 从两边扣。',
 '加密短周期 1s 延迟后 mint 常翻负；merge 需要真实买一深度。',
 '确定性控制层', '扫描同时给出 mint 与 merge，加密 mint 默认 theoretical。'),
('maker-complement', 'Maker 互补挂单', 'Maker complement rest', 'cross', '做市', 'evaluated', 2, 70, 'en', '2026-08', '', 0, 'complements', 'maker', true, false,
 '不吃单。在 YES 与 NO 双边挂限价，成交后库存是完整集合或受控残差。Maker 零 taker 费，还可吃奖励。',
 '报价 bid_Y + bid_N 贴近 1，库存偏斜时撤一边。新闻冲击全撤。',
 '被知情盘扫穿；奖励规则会变；不是瞬时锁利。',
 '执行路由层', '接到 complete-set-mm 与 lp-tool，只在高流动政治/体育纸面。')
on conflict (slug) do nothing;

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 83, '历史最大结构通道。必须用真实 NO ask 和其余 YES bid，单向 convert。纸面深度按最短板。'
from strategies where slug = 'negrisk-convert'
  and not exists (select 1 from evaluations e where e.strategy_id = strategies.id);

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 74, '数学干净。没有白名单约束图之前，自动匹配一律当研究。'
from strategies where slug = 'implication-arb'
  and not exists (select 1 from evaluations e where e.strategy_id = strategies.id);

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 79, '和互补是同一枚硬币的两面。加密 taker mint 已有 1s 延迟证伪，merge 与 maker 仍值得采盘。'
from strategies where slug = 'mint-merge-arb'
  and not exists (select 1 from evaluations e where e.strategy_id = strategies.id);

insert into evaluations (strategy_id, verdict, score, body)
select id, 'pass_with_conditions', 70, '费用拟合最好的互补形式。边来自 rebate 与价差，不是方向。'
from strategies where slug = 'maker-complement'
  and not exists (select 1 from evaluations e where e.strategy_id = strategies.id);

insert into pipeline_events (strategy_id, event_type, detail)
select id, 'catalogued', '套利专题：convert / 蕴含 / 拆合 / maker 互补'
from strategies where slug in ('negrisk-convert','implication-arb','mint-merge-arb','maker-complement')
  and not exists (
    select 1 from pipeline_events e
    where e.strategy_id = strategies.id and e.detail like '套利专题%'
  );

insert into strategy_notes (strategy_id, body)
select id, 'Adapter 只把 NO 转成其余 YES，反向不存在。扫描若用 1−yesAsk 代替 noAsk，会把不可成交写成可成交。'
from strategies where slug = 'negrisk-convert'
  and not exists (select 1 from strategy_notes n where n.strategy_id = strategies.id);

update harvest_log set
  scanned = scanned + 48,
  kept = kept + 4,
  spam = spam + 31,
  highlight = 'NegRisk convert / 蕴含 / 拆合 / maker 互补',
  notes = '第三轮：IMDEA $29M convert、蕴含约束、mint-merge、maker 互补入库。开始自采 Gamma+CLOB+成交回测带。'
where month = '2026-08';
