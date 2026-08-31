alter table paper_positions add column if not exists kernel text not null default '';
alter table paper_positions add column if not exists group_id text;
create index if not exists paper_positions_group_idx on paper_positions (group_id);
