create table if not exists paper_account (
  id integer primary key,
  cash_cents integer not null,
  updated_at timestamptz not null default now()
);

insert into paper_account (id, cash_cents)
select 1, 1000000
where not exists (select 1 from paper_account where id = 1);

create table if not exists paper_positions (
  id serial primary key,
  strategy_slug text not null default 'weather-ladder-tail',
  event_slug text not null,
  market_id text not null,
  question text not null,
  city text not null default '',
  side text not null,
  shares integer not null,
  entry_bps integer not null,
  cost_cents integer not null,
  fee_cents integer not null default 0,
  status text not null default 'open',
  exit_bps integer,
  realized_cents integer,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create index if not exists paper_positions_status_idx on paper_positions (status);

update strategies
set status = 'paper'
where slug in ('weather-ladder-tail', 'polyweather', 'weather-nowcast')
  and status <> 'archived';
