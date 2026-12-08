-- 1단계(RC-045): jr_accounts 에 목표 열을 더하고(null 허용·기본값) data 에서 값을 채운 뒤, 중복을 DB 에서도 막는다.
-- data 는 그대로 둔다(서버는 아직 data 를 읽는다). 쓸 때는 pg_store.ts 가 열과 data 를 둘 다 쓴다.
-- 중복이 있으면 유일 인덱스 만들기에서 실패하고 이 파일 전체가 되돌려진다 → docs/design/database.md §8 중복 검사 쿼리로 찾아 고친다.
alter table jr_accounts
  add column if not exists password_hash text not null default '',
  add column if not exists coins integer not null default 0,
  add column if not exists equipped_skin text not null default '',
  add column if not exists last_login_at timestamptz,
  add column if not exists password_reset_at timestamptz,
  add column if not exists reset_token_hash text,
  add column if not exists reset_expires_at timestamptz,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz,
  add column if not exists meta jsonb not null default '{}';

update jr_accounts set
  password_hash = coalesce(data->>'passHash', ''),
  coins = greatest(0, coalesce((data->>'coins')::integer, 0)),
  equipped_skin = coalesce(data->>'skin', ''),
  last_login_at = case when coalesce((data->>'lastLoginAt')::bigint, 0) > 0 then to_timestamp((data->>'lastLoginAt')::bigint / 1000.0) end,
  password_reset_at = case when coalesce((data->>'pwResetAt')::bigint, 0) > 0 then to_timestamp((data->>'pwResetAt')::bigint / 1000.0) end,
  reset_token_hash = nullif(data->>'resetHash', ''),
  reset_expires_at = case when coalesce((data->>'resetExpires')::bigint, 0) > 0 then to_timestamp((data->>'resetExpires')::bigint / 1000.0) end,
  created_at = case when coalesce((data->>'createdAt')::bigint, 0) > 0 then to_timestamp((data->>'createdAt')::bigint / 1000.0) else updated_at end;

alter table jr_accounts add constraint ck_jr_accounts__coins_nonnegative check (coins >= 0);

create unique index uq_jr_accounts__login_id on jr_accounts (login_id);
create unique index uq_jr_accounts__email_lower on jr_accounts (lower(email));
create unique index uq_jr_accounts__nickname_lower on jr_accounts (lower(nickname));
create unique index uq_jr_accounts__reset_token_hash on jr_accounts (reset_token_hash) where reset_token_hash is not null;
