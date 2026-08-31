alter table bt_series add column if not exists bar_sec integer;

update harvest_log set
  highlight = 'favorite-longshot 主带改为 1 分钟中间价',
  notes = 'CLOB prices-history fidelity=1。已结算盘 14 天窗口。扁平 K 压缩存储。12h 仅作未升级库存的后备。'
where month = '2026-08';
