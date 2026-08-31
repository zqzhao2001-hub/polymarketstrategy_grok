-- Taker prints (Data API) next to the 12h mid tape. Unowned research rows.

alter table bt_series add column if not exists prints_json text not null default '[]';
alter table bt_series add column if not exists n_prints integer;

update harvest_log set
  highlight = 'favorite-longshot：12h 中间价 + 成交打印对照，按板块拆 k',
  notes = '第五轮：主带仍是已结算盘 12h mid。对照为 Data API taker 成交价。q 与 k 按板块单独滚动，混合样本不作结论。'
where month = '2026-08';
