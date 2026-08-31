-- Resolved-market tape for the favorite-longshot sizing backtest.
-- Unowned research rows (no user_id).

create table if not exists bt_series (
  token_id text primary key,
  condition_id text not null,
  question text not null,
  category text not null default 'cross',
  resolved smallint not null,
  volume double precision not null default 0,
  created_ts bigint not null,
  closed_ts bigint not null,
  n_points integer not null default 0,
  points_json text not null default '[]',
  harvested_at timestamptz not null default now()
);

create table if not exists bt_runs (
  id serial primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'ok',
  series_n integer not null default 0,
  trade_n integer not null default 0,
  robust_k double precision,
  notes text not null default '',
  report_json text not null default '{}'
);

insert into pipeline_events (strategy_id, event_type, detail)
select id, 'queued_backtest', '热门长尾反转：锁死 20¢/80¢ 分箱，只扫 Kelly 乘数，按时间切样本外。'
from strategies where slug = 'favorite-longshot'
  and not exists (
    select 1 from pipeline_events e
    where e.strategy_id = strategies.id and e.detail like '热门长尾反转：锁死%'
  );

update harvest_log set
  highlight = 'favorite-longshot 防过拟合回测：只扫 k',
  notes = '第四轮：已结算盘首 14 天 12h K 线。分箱先验锁死，Kelly 乘数 IS/OOS 稳健选取，样本内最优不当结论。'
where month = '2026-08';
