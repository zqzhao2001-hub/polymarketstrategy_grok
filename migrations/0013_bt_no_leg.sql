alter table bt_series add column if not exists no_token_id text;
alter table bt_series add column if not exists no_points_json text not null default '[]';
alter table bt_series add column if not exists n_no_points integer;

insert into pipeline_events (strategy_id, event_type, detail)
select id, 'queued_backtest', 'YES+NO 互补：两边 1 分钟中间价，同分钟上界 vs 60 秒延迟。禁止 1−p。加密只记理论。'
from strategies where slug = 'yes-no-arb'
  and not exists (
    select 1 from pipeline_events e
    where e.strategy_id = strategies.id and e.detail like 'YES+NO 互补：两边 1 分钟%'
  );

update harvest_log set
  highlight = 'YES+NO 1 分钟互补：同分钟 vs 60 秒延迟',
  notes = 'NO 腿走 CLOB /markets/{conditionId} 拿真实 token，再拉 fidelity=1。禁止用 1−p。加密只记同分钟理论。规模按 1 份不是 Kelly。'
where month = '2026-08';
