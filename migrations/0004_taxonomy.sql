alter table strategies add column if not exists family text not null default 'toolkit';

update strategies set category = 'finance' where category = 'us_stocks';
update strategies set category = 'crypto' where category = 'crypto_short';
update strategies set category = 'cross' where category = 'general';

update strategies set family = 'data' where slug in ('backtest-nautilus', 'awesome-pm-tools', 'last30days', 'clob-history');
update strategies set family = 'ai_agent' where slug = 'trading-agents';
update strategies set family = 'forecast' where slug in ('polyweather', 'weather-ensemble-nate', 'kalshi-weather-ml');
update strategies set family = 'ladder' where slug = 'weather-ladder-tail';
update strategies set family = 'nowcast' where slug = 'weather-nowcast';
update strategies set family = 'tail' where slug = 'weather-extreme';
update strategies set family = 'toolkit' where slug in ('cloddsbot', 'toolkits-harrier');
update strategies set family = 'maker' where slug in ('lp-tool', 'poly-maker-pol', 'complete-set-mm');
update strategies set family = 'copy' where slug = 'smart-money-bot';
update strategies set family = 'structure_arb' where slug in ('yes-no-arb', 'bregman-arb', 'negrisk-arb', 'election-atomic');
update strategies set family = 'latency' where slug = 'latency-arb';
update strategies set family = 'fair_value' where slug = 'twap-external';
update strategies set family = 'news' where slug in ('news-alpha', 'sports-clv');
update strategies set family = 'sharp_line' where slug = 'sports-devig';
update strategies set family = 'in_play' where slug = 'soccer-live';
update strategies set family = 'vol_map' where slug = 'us-bs-binary';

create index if not exists strategies_family_idx on strategies (family);
