# DB 설계 — 명명 규칙 · 표 구조 · 확장 계획

회원 DB(Neon Postgres, D-019)의 **명명 규칙**과 **모든 표의 구조**를 정한 문서다.
새 표·열을 만들거나 바꾸기 전에 이 문서를 먼저 고치고(규칙 확인 → 표 정의 갱신), 그다음 마이그레이션·코드를 쓴다.

- DB: Neon Postgres 18, 프로젝트 `steep-leaf-02615757`(AWS us-west-2), 브랜치 `production`, 데이터베이스 `neondb`, 스키마 `public` (RC-042)
- 연결: 서버는 `DATABASE_URL` 만 읽는다(`server/index.ts` → `server/auth/pg_store.ts`)
- 상태 표시: ✅ 사용 중 · 📐 설계만(아직 코드 없음) · ⚠️ 규칙과 다른 점(이행 계획 있음)
- 관련 결정: D-004(무엇을 저장하나) · D-013(회원) · D-014(코인·스킨) · D-019(Neon) · D-020(이 문서의 규칙)
- 문서 이력: §9

---

## 1. 명명 규칙

### 1.1 공통
| 규칙 | 예 | 이유 |
|---|---|---|
| 소문자 영어 + `_` (snake_case)만. 따옴표가 필요한 이름 금지 | `match_results` ⭕ `MatchResults` ❌ `"매치"` ❌ | Postgres 는 따옴표 없는 이름을 소문자로 바꾼다 — 대소문자 섞으면 매번 따옴표 |
| 숫자로 시작 금지, 이름 길이 40자 이내 | `top10_count` ⭕ `10_top` ❌ | Postgres 이름 한도 63바이트 — 제약 이름(접두사+표+열)까지 들어가야 함 |
| 줄임말 금지. 아래 허용 목록만 | `account_id` ⭕ `acc_id` ❌ `pw_reset_at` ❌ | 처음 보는 사람이 읽혀야 함 |
| 단어는 코드(TypeScript)의 이름과 같은 뜻으로 | 코드 `loginId` ↔ DB `login_id` | 변환이 기계적(camelCase ↔ snake_case). 기계적으로 안 되는 것은 §4.11 대응표에 적는다 |
| SQL 예약어를 그대로 이름으로 쓰지 않는다 | `accounts` ⭕ `user` ❌ `order` ❌ `group` ❌ | 따옴표가 필요해진다 |

허용 줄임말: `id`, `ip`, `url`, `json`(형식 이름일 때만), `sec`·`ms`(단위), `top10`.

### 1.2 스키마 · 표
| 규칙 | 예 |
|---|---|
| 게임 표는 스키마 `public` 에 **`jr_` 접두사** | `jr_accounts` |
| 다른 스키마는 건드리지 않는다. 특히 **`neon_auth` 는 Neon Auth 가 관리**(RC-042에서 켬, 게임 회원은 안 씀) | — |
| 표 이름 = **복수 명사** (한 행 = 그것 하나) | `jr_accounts`, `jr_matches` |
| 두 표를 잇는 표 = `jr_<주인 단수>_<대상 복수>` | `jr_account_skins` (계정이 가진 스킨들) |
| 쌓기만 하는 기록 표(append-only) = 사건을 뜻하는 복수 명사 또는 `_logs` | `jr_coin_transactions`, `jr_admin_audit_logs` |
| 한 표의 부속 1:1 정보는 `jr_<주인 단수>_<무엇>` | `jr_account_stats` |
| 뷰 `_v`, 구체화 뷰 `_mv` 로 끝냄 | `jr_season_rankings_mv` |

`jr_`(Janky Royale) 접두사를 붙이는 이유: 같은 데이터베이스에 Neon Auth 표·나중의 다른 기능 표가 함께 있어도 게임 표가 한눈에 구분되고, 이름이 예약어와 부딪히지 않는다.

### 1.3 열
| 종류 | 규칙 | 예 |
|---|---|---|
| 기본 키 | 한 열이면 `id` | `jr_matches.id` |
| 외래 키 | `<가리키는 표의 단수>_id` | `account_id`, `match_id`, `season_id` |
| 시각 | `_at` + `timestamptz`(UTC) | `created_at`, `last_login_at`, `expires_at` |
| 날짜만 | `_on` + `date` | `starts_on` |
| 참·거짓 | `is_` / `has_` + `boolean` | `is_bot`, `has_mail` |
| 길이·시간 양 | **단위를 이름 끝에** | `survived_sec`, `play_sec`, `ttl_ms`, `distance_m` |
| 개수 | 복수 명사. 명사로 어색하면 `_count` | `games`, `wins`, `kills`, `top10_count` |
| 코인 등 재화 | `integer`, 이름에 재화 이름 | `coins`, `coins_earned`, `price_coins` |
| 해시 | 무엇의 해시인지 + `_hash` | `password_hash`, `token_hash`, `reset_token_hash` |
| 고정 목록 값 | `status`·`kind`·`reason`·`source` 같은 명사 + `text` + CHECK | `reason in ('match_reward','skin_purchase', …)` |
| 확장용 자유 칸 | **`meta jsonb not null default '{}'`** — 모든 표에 하나씩 (예외는 아래) | `jr_matches.meta` |
| 모든 바뀌는 표의 공통 열 | `created_at`, `updated_at` (기록 표는 `created_at` 만) | — |
| 지운 표시(필요한 표만) | `deleted_at timestamptz null` | `jr_accounts.deleted_at` |

공통 열 예외(일부러 뺀 것 — 체크리스트 §7 에서 걸리지 않게):
| 표 | 빠진 열 | 이유 |
|---|---|---|
| `jr_schema_migrations` | `id`·`meta`·`created_at` | 도구용 표. PK = `version`, 시각 = `applied_at` |
| `jr_seasons` | `created_at`·`updated_at` | 사람이 드물게 넣는 설정성 행. `starts_at`·`ends_at` 이 시각 정보 |
| `jr_sessions` | `id`·`updated_at` | PK = `token_hash`. 만들고 지우기만 함(`last_seen_at` 만 갱신) |
| `jr_admin_audit_logs` | `meta` | 쌓기만 하는 기록. 부가 정보는 `detail` jsonb |
| 이어 주는 표·누계 표 | `id` | 복합 PK(`account_id` + …) |

### 1.4 자료형
| 쓰는 것 | 쓰지 않는 것 | 이유 |
|---|---|---|
| 새 표의 `id`: `bigint generated always as identity` | `serial`, 앱에서 매긴 번호 | 번호 재사용·충돌 없음 |
| `text` + 길이는 CHECK | `varchar(n)` | 길이를 바꿀 때 CHECK 만 교체 |
| `timestamptz` | `timestamp`(시간대 없음), 숫자 ms | 앱의 ms 숫자는 DB 경계에서 바꾼다(`to_timestamp(ms / 1000.0)`). 앱의 `0` = "없음"은 DB 에서 `null` |
| 고정 목록: `text` + CHECK | Postgres `enum` 형 | enum 은 값 빼기·이름 바꾸기가 어렵다. CHECK 는 마이그레이션에서 바꿔 끼우면 끝 |
| 재화·점수: `integer` / 큰 누계 `bigint` | `real`, `double` | 소수 오차 없음 |
| 반쯤 정해진 정보: `jsonb` | `json`, 쉼표로 이은 `text` | 인덱스·연산 가능 |
| IP: `inet` | `text` | 검사·범위 검색 |

### 1.5 제약 · 인덱스 이름
형식: `<종류>_<표>__<열들>` — 표와 열 사이는 **밑줄 두 개**(표 이름 안의 `_` 와 구분).

| 종류 | 이름 | 예 |
|---|---|---|
| 기본 키 | Postgres 기본값 `<표>_pkey` (따로 이름 안 붙임) | `jr_accounts_pkey` |
| 유일 | `uq_<표>__<열>` | `uq_jr_accounts__email_lower` |
| 인덱스 | `ix_<표>__<열1>_<열2>` | `ix_jr_match_results__account_id_match_id` |
| 외래 키 | `fk_<표>__<열>` | `fk_jr_sessions__account_id` |
| 검사 | `ck_<표>__<규칙>` | `ck_jr_coin_transactions__reason` |

식(lower 등)에 건 인덱스는 열 이름 뒤에 식을 붙인다: `uq_jr_accounts__nickname_lower`.

### 1.6 마이그레이션 (📐 — RC-041은 `create table if not exists` 로 시작함, §5에서 이 방식으로 옮긴다)
- 파일: `server/db/migrations/NNN_<동사>_<대상>.sql` — 세 자리 번호, 영어 snake_case. 예: `001_create_accounts_sessions.sql`, `002_add_account_columns.sql`
- 적용 기록: `jr_schema_migrations` 표(§4.1). 서버가 켜질 때 아직 안 한 것만 번호 순서대로, 각각 한 트랜잭션 안에서
- 서버 두 대가 동시에 켜져도 한 번만 돌게 실행기는 `pg_advisory_xact_lock(<고정 번호>)` 을 잡고 시작한다
- **이미 적용한 파일은 고치지 않는다.** 고칠 게 있으면 새 번호로
- 시험은 Neon **브랜치**에서 먼저(`neon.ts`: 새 브랜치는 7일 뒤 자동 삭제) → 통과하면 `production`. 자동 테스트는 PGlite(`tests/server/pg_store.test.ts`)로 같은 파일을 돌린다

---

## 2. 확장성 원칙

1. **바꾸지 말고 더한다(expand → contract).** 열 이름 바꾸기·삭제·자료형 변경은 한 번에 하지 않는다: ① 새 열 추가 ② 값 채우기 ③ 코드가 새 열을 쓰게 배포 ④ 옛 열 삭제(다음 마이그레이션). 서버 재배포 중에도 옛 코드·새 코드가 같이 돌 수 있게.
2. **새 열은 null 허용이거나 기본값이 있다.** `not null` 새 열은 `default` 와 함께.
3. **1:N 은 표로.** jsonb 배열에 목록을 쌓지 않는다(예: 최근 경기 20판 → `jr_match_results`). jsonb 는 "검색·집계하지 않는 부가 정보"에만.
4. **`meta` 는 실험 칸.** 새 정보는 일단 `meta` 에 넣어 써 보고, 검색·정렬·집계가 필요해지면 정식 열로 올린다(expand 순서대로).
5. **고정 목록은 CHECK 로.** 값 추가 = CHECK 교체 한 줄. 목록 자체가 설정(스킨 id 등 `data/*.json`)이면 DB 는 외래 키를 걸지 않고 앱이 검사한다(PRINCIPLES 2 — 수치·목록은 JSON 이 원본).
6. **기간 축(시즌)을 처음부터 둔다.** 누계는 `season_id` 를 키에 넣고 `0 = 통산`. 시즌을 시작해도 표를 바꿀 필요가 없다.
7. **돈 같은 것은 원장으로.** 코인 잔액(`jr_accounts.coins`)은 캐시이고, 모든 변화는 `jr_coin_transactions` 에 한 줄씩 남는다 → 문의·버그 때 되짚을 수 있다.
8. **개인정보는 한곳에.** 이메일은 `jr_accounts` 에만. 다른 표는 `account_id` 로만 가리킨다 → 탈퇴 때 한 행만 익명화하면 된다.
9. **ID 는 다시 쓰지 않는다.** 지운 계정 번호도 비워 둔다(identity).
10. **서버가 여러 대가 될 수 있게.** 지금은 서버 한 대 + 메모리(D-019). 표 설계는 DB 를 바로 읽고 써도 맞게 한다(유일 제약·외래 키를 DB 에도 건다 — 앱만 믿지 않음).

---

## 3. 표 목록

| 표 | 하는 일 | 상태 | 늘어나는 속도 |
|---|---|---|---|
| `jr_schema_migrations` | 적용한 마이그레이션 기록 | ✅ (RC-045) | 마이그레이션마다 1줄 |
| `jr_accounts` | 회원 계정 | ✅ (1단계 적용 — 목표 열·유일 인덱스 있음, `data` 는 아직 남음) | 가입마다 1줄 |
| `jr_sessions` | 로그인 상태(토큰 해시) | ✅ (⚠️) | 로그인마다 1줄, 30일 뒤 지움 |
| `jr_seasons` | 시즌(기간). 0 = 통산 | ✅ (RC-063, 0 행만) | 시즌마다 1줄 |
| `jr_account_stats` | 계정의 시즌별 경기 누계 · 랭킹 | ✅ (RC-063 — 통산 행만, 계정을 쓸 때 메모리 누계로 같이 씀. 서버는 아직 `data.stats` 를 읽음) | 계정 × 시즌 |
| `jr_matches` | 경기 한 판 요약 | ✅ (RC-063) | 회원이 낀 판마다 1줄 |
| `jr_match_results` | 경기 한 판의 회원별 결과 | ✅ (RC-063 — 쓰기만. 화면의 최근 경기는 아직 `data.recent`) | 판 × 회원 |
| `jr_account_skins` | 계정이 가진 스킨 | ✅ (RC-063 — 쓰기만, 서버는 아직 `data.skins` 를 읽음) | 구매마다 1줄 |
| `jr_coin_transactions` | 코인 원장(모든 증감) | ✅ (RC-063) | 보상·구매마다 1줄 |
| `jr_admin_audit_logs` | 관리자 행동 기록 | 📐 | 관리자 작업마다 1줄 |

같은 데이터베이스의 게임 밖 표: `neon_auth` 스키마(Neon Auth, RC-042) — 게임 코드는 읽지도 쓰지도 않는다.

### 3.1 DB 에 두지 않는 것 (일부러)
| 무엇 | 어디에 | 이유 |
|---|---|---|
| 게임 설정(`data/*.json`) | GitHub 커밋이 원본(D-017) | 변경 이력·되돌리기가 공짜, 어드민이 커밋 |
| 봇 학습 결과 | `training-results` 브랜치(D-018) | 큰 JSON·보고서, 적용 전에 사람이 비교 |
| 가입·찾기 인증번호(6자리, 해시) · 가입 진행표(ticket) | 서버 메모리 10분(`server/auth/service.ts`) | 짧게 살고 서버가 다시 켜지면 다시 받으면 됨 |
| IP 횟수 제한 · 로그인 10번 실패 잠금 | 서버 메모리 | 서버가 다시 켜지면 풀려도 됨(남용 방지용) |
| 관리자 로그인 토큰(8시간) | 서버 메모리(D-017) | 관리자는 환경변수 계정 하나 |
| 게스트·봇의 경기 기록 | 저장 안 함(D-004) | 회원만 기록 |
| 진행 중인 경기 상태 | 서버 메모리(`server/room.ts`) | 30Hz 로 바뀜 — 끝난 결과만 저장 |

서버가 여러 대가 되면(원칙 10) 위의 메모리 항목 중 인증번호·잠금·관리자 토큰은 표(`jr_auth_codes` 등)로 옮겨야 한다 — 그때 이 목록과 §3·§4 를 먼저 고친다.

### 관계도
```mermaid
erDiagram
  jr_accounts ||--o{ jr_sessions : "로그인"
  jr_accounts ||--o{ jr_account_stats : "시즌별 누계"
  jr_seasons ||--o{ jr_account_stats : ""
  jr_seasons ||--o{ jr_matches : ""
  jr_matches ||--o{ jr_match_results : "회원별 결과"
  jr_accounts ||--o{ jr_match_results : ""
  jr_accounts ||--o{ jr_account_skins : "보유 스킨"
  jr_accounts ||--o{ jr_coin_transactions : "코인 증감"
  jr_accounts |o--o{ jr_matches : "1등(winner)"
```

---

## 4. 표 정의

열 표의 `null`: ⭕ = null 허용, — = not null.

### 4.1 `jr_schema_migrations` ✅ (RC-045, `server/db/migrate.ts`)
| 열 | 자료형 | null | 기본값 | 설명 |
|---|---|---|---|---|
| `version` | `integer` | — | | 파일 번호(PK) |
| `name` | `text` | — | | 파일 이름 |
| `applied_at` | `timestamptz` | — | `now()` | |

### 4.2 `jr_accounts` — 회원 계정

**처음 구조(RC-041, 마이그레이션 `001`)** — 계정 전체를 `data` jsonb 한 칸에 넣고, 콘솔에서 보기 쉽게 몇 칸만 따로 적는다. 서버가 시작할 때 전부 읽어 메모리에 두는 방식(D-019)에 맞춘 구조. 정의 = `server/db/migrations/001_create_accounts_sessions.sql`.

| 열 | 자료형 | null | 설명 |
|---|---|---|---|
| `id` | `integer` | — | PK. 앱이 매김(최대+1) ⚠️ |
| `login_id` | `text` | — | `data.loginId` 복사 |
| `email` | `text` | — | `data.email` 복사 |
| `nickname` | `text` | — | `data.nickname` 복사 |
| `data` | `jsonb` | — | 계정 전체(`server/auth/store.ts` Account). ⚠️ 규칙상 자유 칸은 `meta` — 1단계 예외 |
| `updated_at` | `timestamptz` | — | `now()` |

✅ **RC-045(`002`, 운영 DB 2026-12-08 적용)**: 아래 목표 열 중 `id` 형식 변경을 뺀 열이 모두 추가됐고 유일 인덱스 4개·`ck_jr_accounts__coins_nonnegative` 가 걸렸다. 서버는 쓸 때 열과 `data` 를 둘 다 쓰고, 읽을 때는 아직 `data` 만 읽는다. `login_id` 형식·닉네임 길이 검사, `id` → `bigint` identity, `data` 삭제는 남음(5단계).

**목표 구조** (✅ 열 추가됨 · 📐 `id` 형식·형식 검사·`ix_jr_accounts__last_login_at` 는 남음)
| 열 | 자료형 | null | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | `bigint` identity | — | | PK. 옮길 때 기존 번호 유지 후 시퀀스를 최대값 다음으로 |
| `login_id` | `text` | — | | 영문 소문자 4~16자 `ck_jr_accounts__login_id_format` |
| `email` | `text` | — | | 소문자로 저장. 탈퇴 시 `deleted+<id>@invalid` |
| `nickname` | `text` | — | | 2~12자 `ck_jr_accounts__nickname_length` |
| `password_hash` | `text` | — | `''` | `scrypt$솔트$해시`. `''` = 관리자가 초기화함 |
| `coins` | `integer` | — | `0` | 잔액(원장의 캐시) `ck_jr_accounts__coins_nonnegative` |
| `equipped_skin` | `text` | — | `''` | 장착 스킨 id(`data/economy.json`). `''` = 기본 |
| `character_id` 📐 | `text` | — | `''` | 고른 캐릭터 id(`src/core/characters.ts`). `''` = 자동. **아직 열 없음** — RC-173 은 `data.character` 에만 저장(마이그레이션 없음, 조회할 일이 없어서) |
| `last_login_at` | `timestamptz` | ⭕ | | |
| `password_reset_at` | `timestamptz` | ⭕ | | 관리자 초기화 시각 |
| `reset_token_hash` | `text` | ⭕ | | 재설정 링크 표의 sha256 |
| `reset_expires_at` | `timestamptz` | ⭕ | | |
| `created_at` | `timestamptz` | — | `now()` | |
| `updated_at` | `timestamptz` | — | `now()` | |
| `deleted_at` | `timestamptz` | ⭕ | | 탈퇴(행은 남기고 개인정보 지움) |
| `meta` | `jsonb` | — | `'{}'` | 확장 칸 |

인덱스: `uq_jr_accounts__login_id`, `uq_jr_accounts__email_lower`(`lower(email)`), `uq_jr_accounts__nickname_lower`(`lower(nickname)`), `uq_jr_accounts__reset_token_hash`(null 아닌 것만), `ix_jr_accounts__last_login_at`(어드민 '24시간 안 로그인'·정렬 — 메모리 적재를 그만두는 5단계부터 필요).
확장 포인트: 휴대폰 인증·소셜 로그인이 생기면 `jr_account_identities(account_id, provider, subject)` 표를 더한다(계정 표는 그대로). 차단·정지는 `status text` + CHECK(`active`·`banned`) 열 추가.

### 4.3 `jr_sessions` — 로그인 상태
**지금 ✅**
| 열 | 자료형 | null | 설명 |
|---|---|---|---|
| `hash` | `text` | — | PK. 로그인 토큰의 sha256 (토큰 자체는 저장 안 함). ⚠️ 규칙상 `token_hash` |
| `account_id` | `integer` | — | ⚠️ 외래 키 없음 |
| `expires` | `bigint` | — | 만료(ms). ⚠️ 규칙상 `expires_at timestamptz` |

끝난 행은 서버가 시작할 때 지운다(`delete … where expires <= now`).

**목표 📐**
| 열 | 자료형 | null | 기본값 | 설명 |
|---|---|---|---|---|
| `token_hash` | `text` | — | | PK |
| `account_id` | `bigint` | — | | `fk_jr_sessions__account_id` → `jr_accounts(id)` on delete cascade |
| `expires_at` | `timestamptz` | — | | 30일 |
| `created_at` | `timestamptz` | — | `now()` | |
| `last_seen_at` | `timestamptz` | ⭕ | | 마지막 사용(선택) |
| `client` | `text` | ⭕ | | `web-pc`·`app-mobile` 등(`hello.client`), 표시용 |
| `meta` | `jsonb` | — | `'{}'` | |

인덱스: `ix_jr_sessions__account_id`, `ix_jr_sessions__expires_at`(정리용). 끝난 행은 서버가 시작할 때·하루 한 번 지운다.

### 4.4 `jr_seasons` ✅ (RC-063)
| 열 | 자료형 | null | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | `integer` | — | | PK. **0 = 통산**(처음부터 넣어 둠), 1부터 시즌 |
| `name` | `text` | — | | 예: `통산`, `시즌 1` |
| `starts_at` | `timestamptz` | ⭕ | | 통산은 null |
| `ends_at` | `timestamptz` | ⭕ | | 진행 중이면 null |
| `meta` | `jsonb` | — | `'{}'` | 보상 규칙 등 |

검사: `ck_jr_seasons__period`(`ends_at is null or starts_at < ends_at`). 진행 중 시즌은 하나만 — `uq_jr_seasons__open`(`ends_at is null and id > 0` 인 행에 대한 부분 유일 인덱스, 식 `((true))`).

### 4.5 `jr_account_stats` — 시즌별 누계 · 랭킹 ✅ (RC-063 — 통산 행만)
코드 `AccountStats`(`src/core/account.ts`)와 같은 항목. 경기가 끝나면 `season_id = 0`(통산)과 진행 중 시즌 두 줄을 더한다.

| 열 | 자료형 | null | 기본값 | 설명 |
|---|---|---|---|---|
| `account_id` | `bigint` | — | | PK①, FK → `jr_accounts` on delete cascade |
| `season_id` | `integer` | — | `0` | PK②, FK → `jr_seasons` |
| `games` | `integer` | — | `0` | 판수 |
| `wins` | `integer` | — | `0` | 1등 |
| `top10_count` | `integer` | — | `0` | 10위 안 |
| `kills` | `integer` | — | `0` | |
| `damage` | `bigint` | — | `0` | 딜 합 |
| `best_placement` | `integer` | ⭕ | | 최고 순위(경기 전엔 null — 코드의 `0`) |
| `play_sec` | `integer` | — | `0` | 살아 있던 시간 합 |
| `coins_earned` | `bigint` | — | `0` | 보상 코인 합 |
| `last_played_at` | `timestamptz` | ⭕ | | |
| `updated_at` | `timestamptz` | — | `now()` | |
| `meta` | `jsonb` | — | `'{}'` | 새 지표를 먼저 여기에 |

인덱스: `ix_jr_account_stats__season_id_wins_kills`(`season_id, wins desc, kills desc`) — 랭킹. 랭킹 화면이 무거워지면 `jr_season_rankings_mv` 구체화 뷰를 경기 끝날 때마다 새로 고친다.
확장 포인트: 모드가 생기면(듀오 등) 결과는 `jr_matches.mode` 로 나누고, 누계 표는 `mode text not null default 'solo'` 열을 PK 에 추가하는 마이그레이션 1개.

### 4.6 `jr_matches` — 경기 한 판 ✅ (RC-063 — `settings_rev`·`server_version` 은 아직 비움)
회원이 한 명이라도 낀 판만 기록한다(게스트·봇만 있는 판은 기록 안 함 — D-004).

| 열 | 자료형 | null | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | `bigint` identity | — | | PK |
| `season_id` | `integer` | — | `0` | FK → `jr_seasons` |
| `mode` | `text` | — | `'solo'` | `ck_jr_matches__mode` (`solo`) |
| `seed` | `bigint` | — | | 매치 시드(섬·봇이 같게 재현) |
| `started_at` | `timestamptz` | — | | |
| `ended_at` | `timestamptz` | — | | |
| `human_count` | `integer` | — | | 사람 수(게스트 포함) |
| `bot_count` | `integer` | — | | |
| `end_reason` | `text` | ⭕ | | 끝난 이유(코드 `EndReason`) `ck_jr_matches__end_reason` (`last` 최후의 1인 · `humans_out` 사람이 모두 나감) |
| `winner_account_id` | `bigint` | ⭕ | | 1등이 회원이면. `fk_jr_matches__winner_account_id` `on delete set null` |
| `server_version` | `text` | ⭕ | | 배포 커밋(재현용) |
| `settings_rev` | `text` | ⭕ | | 경기에 쓴 설정 커밋(어드민 저장 이력과 연결) |
| `meta` | `jsonb` | — | `'{}'` | 자기장 단계·봇 유형 비율 등 |

검사: `ck_jr_matches__period`(`started_at <= ended_at`). 인덱스: `ix_jr_matches__ended_at`.
참가 인원(코드 `MatchRecord.players`) = `human_count + bot_count` — 결과 표에 따로 두지 않는다.

### 4.7 `jr_match_results` — 판별 회원 결과 ✅ (RC-063)
코드 `MatchRecord` 와 같은 항목. 최근 경기 목록은 이 표에서 `account_id` 로 최신 20개를 읽는다.

| 열 | 자료형 | null | 기본값 | 설명 |
|---|---|---|---|---|
| `match_id` | `bigint` | — | | PK①, FK → `jr_matches` on delete cascade |
| `account_id` | `bigint` | — | | PK②, FK → `jr_accounts` |
| `placement` | `integer` | — | | 순위 `ck_jr_match_results__placement_positive` |
| `kills` | `integer` | — | `0` | |
| `damage` | `integer` | — | `0` | |
| `survived_sec` | `integer` | — | `0` | |
| `coins_earned` | `integer` | — | `0` | |
| `skin` | `text` | ⭕ | | 그 판에 입은 스킨 |
| `meta` | `jsonb` | — | `'{}'` | 무기별 처치·헤드샷 등 |

인덱스: `ix_jr_match_results__account_id_match_id`(`account_id, match_id desc`) — 최근 경기.
확장 포인트: 사람이 아닌 게스트·봇까지 남기고 싶어지면 `account_id` 를 null 허용으로 바꾸지 말고 `jr_match_participants` 를 따로 둔다(회원 표의 유일성 유지).

### 4.8 `jr_account_skins` — 보유 스킨 ✅ (RC-063)
| 열 | 자료형 | null | 기본값 | 설명 |
|---|---|---|---|---|
| `account_id` | `bigint` | — | | PK①, FK → `jr_accounts` on delete cascade |
| `skin_id` | `text` | — | | PK②. `data/economy.json` 의 id — FK 없음(원칙 5) |
| `source` | `text` | — | | `ck_jr_account_skins__source` (`purchase`·`default`·`admin`·`event`·`migration` — 004 에서 옮긴 것, 값을 모름) |
| `price_coins` | `integer` | ⭕ | | 산 값 (RC-171 부터 상자 값 — `source` 는 그대로 `purchase`) |
| `acquired_at` | `timestamptz` | — | `now()` | |
| `meta` | `jsonb` | — | `'{}'` | |

기본 캐릭터는 행을 만들지 않는다(코드가 항상 가진 것으로 침 — 지금과 같음).

### 4.9 `jr_coin_transactions` — 코인 원장 ✅ (RC-063, 쌓기만)
| 열 | 자료형 | null | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | `bigint` identity | — | | PK |
| `account_id` | `bigint` | — | | FK → `jr_accounts` |
| `delta` | `integer` | — | | 증감(0 아님 `ck_jr_coin_transactions__delta_nonzero`) |
| `balance_after` | `integer` | — | | 이 거래 뒤 잔액 `ck_jr_coin_transactions__balance_nonnegative` |
| `reason` | `text` | — | | `ck_jr_coin_transactions__reason` (`match_reward`·`skin_purchase`·`signup_bonus`·`admin_adjust`·`migration`) |
| `ref_type` | `text` | ⭕ | | 무엇 때문인지: `match`·`skin` (`ck_jr_coin_transactions__ref_type`) |
| `ref_id` | `text` | ⭕ | | 경기 번호·스킨 id |
| `created_at` | `timestamptz` | — | `now()` | |
| `meta` | `jsonb` | — | `'{}'` | 보상 내역(참가·처치·순위) 등 |

인덱스: `ix_jr_coin_transactions__account_id_created_at`. 랜덤 상자(RC-171)는 한 번에 한 줄 — `reason = 'skin_purchase'`, `ref_id` = 나온 스킨, `delta` = −값 + 돌려받은 것, `meta` = `{box, price, duplicate?, refund?}`. 규칙: UPDATE·DELETE 하지 않는다. `jr_accounts.coins` 와 같은 트랜잭션에서 쓴다.
옮길 때(§5 3단계) 지금 잔액은 `reason = 'migration'` 한 줄로 넣는다(관리자가 바꾼 것과 구분).

### 4.10 `jr_admin_audit_logs` — 관리자 기록 📐 (쌓기만)
| 열 | 자료형 | null | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | `bigint` identity | — | | PK |
| `admin_login` | `text` | — | | 관리자 아이디(환경변수 계정 — 회원 표와 무관, FK 없음) |
| `action` | `text` | — | | `<대상>.<동사>`: `account.reset_password`·`settings.save`·`training.start`·`training.apply`·`brain.upload` |
| `target_type` | `text` | ⭕ | | `account`·`settings`·`bot_type` |
| `target_id` | `text` | ⭕ | | |
| `detail` | `jsonb` | — | `'{}'` | 바뀐 값 요약(비밀번호·토큰·재설정 링크는 절대 넣지 않음) |
| `ip` | `inet` | ⭕ | | 1년 뒤 지움(개인정보) |
| `created_at` | `timestamptz` | — | `now()` | |

인덱스: `ix_jr_admin_audit_logs__created_at`, `ix_jr_admin_audit_logs__target_type_target_id`.

### 4.11 코드 ↔ DB 이름 대응표
camelCase ↔ snake_case 로 기계적으로 안 바뀌는 것만 적는다(나머지는 그대로 변환: `loginId` ↔ `login_id`). 시각은 코드가 ms 숫자, DB 가 `timestamptz` — `0` 은 `null`.

| 코드(TypeScript) | DB 열(목표) | 왜 다른가 |
|---|---|---|
| `Account.passHash` | `jr_accounts.password_hash` | 줄임말 금지(`pass`) |
| `Account.pwResetAt` | `jr_accounts.password_reset_at` | 줄임말 금지(`pw`) |
| `Account.skin` | `jr_accounts.equipped_skin` | `skin` 하나로는 보유인지 장착인지 모호 |
| `Account.character` | (열 없음 — `data.character` 에만) → 목표 `jr_accounts.character_id` | 고른 캐릭터(RC-173). 5단계에서 `data` 를 없앨 때 열로 옮긴다 |
| `Account.skins` | `jr_account_skins` 행들 | 1:N 은 표로(원칙 3) |
| `Account.resetHash` / `resetExpires` | `reset_token_hash` / `reset_expires_at` | 무엇의 해시인지 · 시각은 `_at` |
| `Account.stats` | `jr_account_stats` (`season_id = 0`) | 1:1 부속 + 시즌 축 |
| `Account.recent` | `jr_match_results` 최신 20개 | 1:N 은 표로 |
| `AccountStats.top10` | `top10_count` | 개수 규칙 |
| `MatchRecord.coins` | `jr_match_results.coins_earned` | 잔액과 구분 |
| `MatchRecord.at` | `jr_matches.ended_at` | 경기 쪽 시각 |
| `EndReason` `'humansOut'` | `jr_matches.end_reason = 'humans_out'` | 값도 snake_case |
| `MatchRecord.players` | `jr_matches.human_count + bot_count` | 판 정보라 결과 표에 중복 저장 안 함 |
| `Session.hash` / `expires` | `jr_sessions.token_hash` / `expires_at` | 지금 표는 ⚠️ `hash`·`expires`(bigint ms) |

코드 이름을 DB 에 맞춰 바꾸는 건 하지 않는다(원칙 1 — 바꾸지 말고 더하기). 대응은 `pg_store.ts` 한 곳에서.

---

## 5. 지금 구조 → 목표 구조 옮기기 (📐 계획 — 사람이 시작을 정함)

| 단계 | 마이그레이션 | 코드 |
|---|---|---|
| 0 ✅ RC-045 | `001_create_accounts_sessions.sql` = 지금 표 그대로 + `jr_schema_migrations` | `pg_store.ts` 의 `SCHEMA_SQL` 을 마이그레이션 실행기로 바꿈(이미 있는 DB 는 001 을 '적용됨'으로 기록) |
| 1 ✅ RC-045 | `002_add_account_columns.sql`: `jr_accounts` 에 목표 열 추가(null 허용·기본값) + `data` 에서 값 채우기 + 유일 인덱스. 채우기 전에 중복(`lower(email)`·`lower(nickname)`)을 찾는 쿼리를 먼저 돌려 0건인지 확인 | 쓸 때 열과 `data` 둘 다 씀 |
| 2 ✅ RC-063 | `003_create_stats_matches.sql`: `jr_seasons`(0 행) · `jr_account_stats` · `jr_matches` · `jr_match_results` + `data.stats` 를 통산 행으로 옮김(`data.recent` 는 경기 번호가 없으니 옮기지 않고 그대로 둠) | 경기 끝날 때 새 표에 씀(한 트랜잭션) |
| 3 ✅ RC-063 | `004_create_skins_coins.sql`: `jr_account_skins` · `jr_coin_transactions`(옮길 때 현재 잔액을 `migration` 한 줄로) | 구매·보상이 원장을 거침 |
| 4 | `005_fix_sessions.sql`: `token_hash`·`expires_at`·FK 로 바꾼 새 표 → 옮기기 → 옛 표 삭제 | |
| 5 | `006_drop_account_data.sql`: 코드가 `data` 를 더 안 읽게 배포한 **다음** 삭제 | 메모리 전체 적재 대신 필요한 것만 읽기(서버 여러 대 가능) |
| — | `007_create_admin_audit_logs.sql` — 순서 무관, 필요할 때 | 어드민 저장·초기화·학습에서 한 줄씩 |

주의: 1단계부터는 한 번의 변경이 여러 표에 걸치므로 `pg_store.ts` 의 "문장 하나씩" 쓰기를 **트랜잭션**(pool 에서 클라이언트를 빌려 `begin … commit`)으로 바꿔야 한다.
되돌리기: 마이그레이션은 앞으로만 간다. 단계마다 Neon 브랜치(또는 시점 복원)로 되돌릴 수 있게, `production` 에 적용하기 직전 브랜치를 하나 만들어 둔다(`neon checkout before-NNN --create`, 7일 TTL).

---

## 6. 운영

- **용량**(무료 1GB): 계정 1줄 ≈ 1~2KB(1단계 jsonb), 경기 결과 1줄 ≈ 150B(인덱스 포함). 회원 1만 명 × 1,000판 = 결과 1천만 줄 ≈ 1.5GB 가 되면 오래된 `jr_match_results` 를 정리(통산 누계는 `jr_account_stats` 에 남음)하거나 요금제를 사람이 정한다.
- **보존**: 로그인 30일 · 관리자 기록 IP 1년 · 경기 결과는 용량이 찰 때까지.
- **개인정보**: 이메일은 `jr_accounts` 에만. 비밀번호·토큰은 해시만. 관리자 화면 API 는 `password_hash`(지금 `passHash`)·`reset_token_hash`(지금 `resetHash`)를 보내지 않는다(테스트가 잡음). 연결 문자열은 Render Environment·`.env.local`(git 제외)에만.
- **권한**: 앱은 `DATABASE_URL` 계정 하나. 표 만들기·바꾸기는 마이그레이션으로만(Neon 콘솔에서 손으로 바꾸지 않음 — 바꿨다면 같은 내용을 마이그레이션 파일로 남긴다).
- **브랜치**: 위험한 마이그레이션은 Neon 브랜치(`neon checkout <이름> --create`, 7일 TTL)에서 실제 데이터 복사본으로 먼저.
- **이 PC 에서 운영 DB 로 서버 띄우기**: `ACCOUNTS_FILE=없는경로 node --env-file=.env.local server/index.ts` — `ACCOUNTS_FILE` 을 꼭 바꾼다(DB 가 비어 있으면 이 PC 의 테스트 계정 파일이 옮겨진다, `docs/process/DEPLOY.md`).

## 7. 새 표·열 체크리스트
1. 이 문서 §1 규칙에 맞는 이름인가 (`jr_` · 복수형 · 단위 · `_at` · 줄임말 · 제약 이름)
2. `id`·`created_at`·`meta` (바뀌는 표는 `updated_at`) 가 있는가 — 없으면 §1.3 예외 표에 이유를 적었는가
3. 1:N 을 jsonb 배열로 넣지 않았는가
4. 개인정보가 `jr_accounts` 밖으로 나가지 않는가
5. 이 문서 §3 목록·§4 정의를 먼저 고쳤는가 (기계적으로 안 바뀌는 이름은 §4.11 에)
6. 새 번호 마이그레이션 파일(옛 파일 수정 금지) + Neon 브랜치에서 시험
7. 코드의 TS 이름 ↔ 열 이름이 camelCase ↔ snake_case 로 맞는가
8. `npm run check`(PGlite 테스트) 통과

## 8. 자주 쓰는 확인 쿼리
```sql
-- 게임 표와 행 수
select relname as table, n_live_tup as rows from pg_stat_user_tables where relname like 'jr\_%' order by relname;
-- 회원 수 · 최근 가입
select count(*) from jr_accounts;
select id, login_id, nickname, data->>'createdAt' as created_ms from jr_accounts order by id desc limit 10;
-- 아직 살아 있는 로그인
select count(*) from jr_sessions where expires > (extract(epoch from now()) * 1000)::bigint;
-- 중복 검사(2단계 전 반드시 0건)
select lower(email), count(*) from jr_accounts group by 1 having count(*) > 1;
select lower(nickname), count(*) from jr_accounts group by 1 having count(*) > 1;
```
Neon 콘솔 → SQL Editor 에서 읽기 전용으로 돌린다. 이메일이 나오는 쿼리 결과는 채팅·이슈에 붙이지 않는다.

## 9. 문서 이력
| 날짜 | RC | 내용 |
|---|---|---|
| 2026-12-08 | RC-043 | 처음 작성(명명 규칙·확장성 원칙·표 10개·옮기기 계획·운영·체크리스트) |
| 2026-12-08 | RC-045 | 0~1단계 적용(마이그레이션 실행기, `002` — 목표 열·유일 인덱스), 상태 표시 갱신 |
| 2026-12-09 | RC-063 | 2·3단계 적용(`003`·`004` — 시즌·통산 누계·경기·결과·보유 스킨·코인 원장). 쓰기는 계정 저장(①)과 경기·원장(②) 두 트랜잭션(`pg_store.ts`, pg.Pool 은 연결을 빌려 begin…commit, ②가 6번 연달아 실패하면 버리고 로그). 읽기는 아직 `data`. 스킨 `source` 에 `migration` 추가 |
| 2026-12-08 | RC-044 | 검토 보완: 줄임말 규칙에 맞게 `pass_hash`→`password_hash`·`pw_reset_at`→`password_reset_at`, 공통 열 예외 표(§1.3), DB 에 두지 않는 것(§3.1), 1단계 유일 인덱스 없음 ⚠️, 코드↔DB 대응표(§4.11), `jr_matches.end_reason`·기간 검사, 시즌 하나만 진행 검사, 순위·잔액 검사, 원장 `migration` 이유, `ix_jr_accounts__last_login_at`, 마이그레이션 동시 실행 잠금·되돌리기 브랜치, 확인 쿼리(§8) |
| 2026-12-22 | RC-173 | 고른 캐릭터 `data.character`(열·마이그레이션 없음), 목표 열 `character_id` 와 대응표 한 줄 |
