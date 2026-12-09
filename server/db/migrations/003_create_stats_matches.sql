-- 2단계(RC-063, database.md §4.4~4.7·§5): 시즌·누계·경기·경기 결과 표.
-- 지금까지의 누계(data.stats)는 통산(season_id 0) 행으로 옮긴다. data.recent 는 경기 번호가 없어 옮기지 않는다(data 에 그대로).
-- 서버는 계정을 쓸 때 통산 행도 같이 고쳐 쓰고(메모리의 누계 그대로 — 다시 써도 값이 같다), 경기가 끝나면 jr_matches·jr_match_results 에 한 트랜잭션으로 쓴다.
create table jr_seasons (
  id integer primary key,
  name text not null,
  starts_at timestamptz,
  ends_at timestamptz,
  meta jsonb not null default '{}',
  constraint ck_jr_seasons__period check (ends_at is null or starts_at < ends_at)
);
create unique index uq_jr_seasons__open on jr_seasons ((true)) where ends_at is null and id > 0;
insert into jr_seasons (id, name) values (0, '통산');

create table jr_account_stats (
  account_id bigint not null,
  season_id integer not null default 0,
  games integer not null default 0,
  wins integer not null default 0,
  top10_count integer not null default 0,
  kills integer not null default 0,
  damage bigint not null default 0,
  best_placement integer,
  play_sec integer not null default 0,
  coins_earned bigint not null default 0,
  last_played_at timestamptz,
  updated_at timestamptz not null default now(),
  meta jsonb not null default '{}',
  primary key (account_id, season_id),
  constraint fk_jr_account_stats__account_id foreign key (account_id) references jr_accounts (id) on delete cascade,
  constraint fk_jr_account_stats__season_id foreign key (season_id) references jr_seasons (id)
);
create index ix_jr_account_stats__season_id_wins_kills on jr_account_stats (season_id, wins desc, kills desc);

create table jr_matches (
  id bigint generated always as identity primary key,
  season_id integer not null default 0,
  mode text not null default 'solo',
  seed bigint not null,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  human_count integer not null,
  bot_count integer not null,
  end_reason text,
  winner_account_id bigint,
  server_version text,
  settings_rev text,
  meta jsonb not null default '{}',
  constraint fk_jr_matches__season_id foreign key (season_id) references jr_seasons (id),
  constraint fk_jr_matches__winner_account_id foreign key (winner_account_id) references jr_accounts (id) on delete set null,
  constraint ck_jr_matches__mode check (mode in ('solo')),
  constraint ck_jr_matches__end_reason check (end_reason is null or end_reason in ('last', 'humans_out')),
  constraint ck_jr_matches__period check (started_at <= ended_at)
);
create index ix_jr_matches__ended_at on jr_matches (ended_at);

create table jr_match_results (
  match_id bigint not null,
  account_id bigint not null,
  placement integer not null,
  kills integer not null default 0,
  damage integer not null default 0,
  survived_sec integer not null default 0,
  coins_earned integer not null default 0,
  skin text,
  meta jsonb not null default '{}',
  primary key (match_id, account_id),
  constraint fk_jr_match_results__match_id foreign key (match_id) references jr_matches (id) on delete cascade,
  constraint fk_jr_match_results__account_id foreign key (account_id) references jr_accounts (id),
  constraint ck_jr_match_results__placement_positive check (placement > 0)
);
create index ix_jr_match_results__account_id_match_id on jr_match_results (account_id, match_id desc);

-- 지금까지의 누계 → 통산 행 (경기를 한 번이라도 한 회원만)
insert into jr_account_stats (account_id, season_id, games, wins, top10_count, kills, damage, best_placement, play_sec, coins_earned, last_played_at)
select id, 0,
  coalesce(round((data->'stats'->>'games')::numeric)::integer, 0),
  coalesce(round((data->'stats'->>'wins')::numeric)::integer, 0),
  coalesce(round((data->'stats'->>'top10')::numeric)::integer, 0),
  coalesce(round((data->'stats'->>'kills')::numeric)::integer, 0),
  coalesce(round((data->'stats'->>'damage')::numeric)::bigint, 0),
  nullif(coalesce(round((data->'stats'->>'bestPlacement')::numeric)::integer, 0), 0),
  coalesce(round((data->'stats'->>'playSec')::numeric)::integer, 0),
  coalesce(round((data->'stats'->>'coinsEarned')::numeric)::bigint, 0),
  case when coalesce((data->'stats'->>'lastPlayedAt')::bigint, 0) > 0 then to_timestamp((data->'stats'->>'lastPlayedAt')::bigint / 1000.0) end
from jr_accounts
where coalesce(round((data->'stats'->>'games')::numeric)::integer, 0) > 0;
