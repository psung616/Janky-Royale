-- 3단계(RC-063, database.md §4.8·4.9·§5): 보유 스킨·코인 원장.
-- 지금 가진 스킨은 source 'migration' 으로, 지금 잔액은 원장에 reason 'migration' 한 줄로 옮긴다(잔액 0 이면 줄 없음 — delta 는 0 이 될 수 없다).
-- 서버는 이 뒤로 코인이 바뀔 때마다(가입 보너스·경기 보상·스킨 구매) jr_accounts.coins 와 같은 트랜잭션에서 원장에 한 줄씩 쓴다. 원장은 UPDATE·DELETE 하지 않는다.
create table jr_account_skins (
  account_id bigint not null,
  skin_id text not null,
  source text not null,
  price_coins integer,
  acquired_at timestamptz not null default now(),
  meta jsonb not null default '{}',
  primary key (account_id, skin_id),
  constraint fk_jr_account_skins__account_id foreign key (account_id) references jr_accounts (id) on delete cascade,
  constraint ck_jr_account_skins__source check (source in ('purchase', 'default', 'admin', 'event', 'migration'))
);

create table jr_coin_transactions (
  id bigint generated always as identity primary key,
  account_id bigint not null,
  delta integer not null,
  balance_after integer not null,
  reason text not null,
  ref_type text,
  ref_id text,
  created_at timestamptz not null default now(),
  meta jsonb not null default '{}',
  constraint fk_jr_coin_transactions__account_id foreign key (account_id) references jr_accounts (id),
  constraint ck_jr_coin_transactions__delta_nonzero check (delta <> 0),
  constraint ck_jr_coin_transactions__balance_nonnegative check (balance_after >= 0),
  constraint ck_jr_coin_transactions__reason check (reason in ('match_reward', 'skin_purchase', 'signup_bonus', 'admin_adjust', 'migration')),
  constraint ck_jr_coin_transactions__ref_type check (ref_type is null or ref_type in ('match', 'skin'))
);
create index ix_jr_coin_transactions__account_id_created_at on jr_coin_transactions (account_id, created_at);

insert into jr_account_skins (account_id, skin_id, source)
select a.id, s.skin_id, 'migration'
from jr_accounts a cross join lateral jsonb_array_elements_text(case when jsonb_typeof(a.data->'skins') = 'array' then a.data->'skins' else '[]'::jsonb end) as s(skin_id)
on conflict do nothing;

insert into jr_coin_transactions (account_id, delta, balance_after, reason)
select id, coins, coins, 'migration' from jr_accounts where coins > 0;
