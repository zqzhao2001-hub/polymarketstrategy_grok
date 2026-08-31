create table if not exists strategy_scorecards (
  strategy_id integer primary key references strategies(id),
  net_edge integer not null,
  sharpness integer not null,
  calibration integer not null,
  clv integer not null,
  liquidity integer not null,
  atomicity integer not null,
  settlement integer not null,
  data_quality integer not null,
  crowding_resist integer not null,
  fee_fit integer not null,
  note text not null default ''
);
