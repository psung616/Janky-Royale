-- 0단계(RC-045): RC-041 의 표 그대로. 이미 있는 DB 에서도 그대로 통과한다(if not exists).
create table if not exists jr_schema_migrations (
  version integer primary key,
  name text not null,
  applied_at timestamptz not null default now()
);

create table if not exists jr_accounts (
  id integer primary key,
  login_id text not null,
  email text not null,
  nickname text not null,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists jr_sessions (
  hash text primary key,
  account_id integer not null,
  expires bigint not null
);
