/**
 * Postgres(Neon) 계정 저장소 (RC-041).
 *
 * 게임 서버는 한 대뿐이라, 계정·로그인은 메모리에 두고(MemoryAccountStore) 서비스 코드는 지금처럼 동기식으로 쓴다.
 * - 시작: open() 이 마이그레이션(server/db/migrations, RC-045)을 돌리고 계정·로그인을 모두 읽는다. 다 읽기 전에는 서버가 열리지 않는다.
 * - 바뀜: 바뀐 계정·로그인만 표시해 두었다가 잠깐 모아서(flushMs) DB 에 쓴다. 실패하면 그대로 두고 점점 늦게 다시 쓴다.
 * - 종료: close() 가 남은 것을 마저 쓴다 (Render 재배포 때 SIGTERM).
 *
 * 계정은 통째로 jsonb 한 칸(data)에 넣고 읽을 때도 data 만 읽는다(normalizeData 가 기본값을 채움).
 * 1단계(RC-045)부터 목표 열(password_hash·coins·equipped_skin·…_at)도 같이 쓴다 — 이름 대응은 database.md §4.11.
 * 이메일·아이디·닉네임 중복은 서비스가 먼저 막고, DB 유일 인덱스가 한 번 더 막는다.
 * pg.Pool 과 PGlite(테스트) 둘 다 SqlClient 모양이라 그대로 넣을 수 있다.
 * 표·열 이름 규칙과 목표 구조(2단계)는 docs/design/database.md — 표를 바꾸기 전에 그 문서부터 (D-020).
 */
import { migrate } from '../db/migrate.ts';
import { MemoryAccountStore, normalizeData, type Account, type LedgerEvent, type Session, type StoreData, type StoreInfo } from './store.ts';

type Query = (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export interface SqlClient {
  query: Query;
  /** 여러 문장 한 번에 (PGlite — 마이그레이션용). pg.Pool 은 없어도 됨 */
  exec?(sql: string): Promise<unknown>;
  /** 트랜잭션용 연결 하나 빌리기 (pg.Pool). 없으면(PGlite — 연결 하나) 그대로 begin/commit (RC-063) */
  connect?(): Promise<{ query: Query; release(): void }>;
}

/** 코드의 ms 숫자(0 = 없음) → timestamptz */
const ts = (key: string) => `case when coalesce((x->>'${key}')::bigint, 0) > 0 then to_timestamp((x->>'${key}')::bigint / 1000.0) end`;
const UPSERT_ACCOUNTS = `insert into jr_accounts (id, login_id, email, nickname, data, updated_at,
    password_hash, coins, equipped_skin, last_login_at, password_reset_at, reset_token_hash, reset_expires_at, created_at)
  select (x->>'id')::integer, x->>'loginId', x->>'email', x->>'nickname', x, now(),
    coalesce(x->>'passHash', ''), greatest(0, coalesce(round((x->>'coins')::numeric)::integer, 0)), coalesce(x->>'skin', ''),
    ${ts('lastLoginAt')}, ${ts('pwResetAt')}, nullif(x->>'resetHash', ''), ${ts('resetExpires')}, coalesce(${ts('createdAt')}, now())
  from jsonb_array_elements($1::jsonb) as x
  on conflict (id) do update set login_id = excluded.login_id, email = excluded.email, nickname = excluded.nickname, data = excluded.data, updated_at = now(),
    password_hash = excluded.password_hash, coins = excluded.coins, equipped_skin = excluded.equipped_skin, last_login_at = excluded.last_login_at,
    password_reset_at = excluded.password_reset_at, reset_token_hash = excluded.reset_token_hash, reset_expires_at = excluded.reset_expires_at, created_at = excluded.created_at`;
const UPSERT_SESSIONS = `insert into jr_sessions (hash, account_id, expires)
  select x->>'hash', (x->>'accountId')::integer, (x->>'expires')::bigint from jsonb_array_elements($1::jsonb) as x
  on conflict (hash) do update set account_id = excluded.account_id, expires = excluded.expires`;
const DELETE_SESSIONS = `delete from jr_sessions where hash in (select jsonb_array_elements_text($1::jsonb))`;
/** 통산(season 0) 누계 = 메모리 누계 그대로 (다시 써도 같은 값, RC-063) */
const UPSERT_STATS = `insert into jr_account_stats (account_id, season_id, games, wins, top10_count, kills, damage, best_placement, play_sec, coins_earned, last_played_at, updated_at)
  select (x->>'id')::integer, 0, coalesce(round((s->>'games')::numeric)::integer, 0), coalesce(round((s->>'wins')::numeric)::integer, 0), coalesce(round((s->>'top10')::numeric)::integer, 0),
    coalesce(round((s->>'kills')::numeric)::integer, 0), coalesce(round((s->>'damage')::numeric)::bigint, 0), nullif(coalesce(round((s->>'bestPlacement')::numeric)::integer, 0), 0),
    coalesce(round((s->>'playSec')::numeric)::integer, 0), coalesce(round((s->>'coinsEarned')::numeric)::bigint, 0),
    case when coalesce((s->>'lastPlayedAt')::bigint, 0) > 0 then to_timestamp((s->>'lastPlayedAt')::bigint / 1000.0) end, now()
  from jsonb_array_elements($1::jsonb) as x cross join lateral (select x->'stats' as s) as t
  where coalesce((x->'stats'->>'games')::numeric, 0) > 0
  on conflict (account_id, season_id) do update set games = excluded.games, wins = excluded.wins, top10_count = excluded.top10_count, kills = excluded.kills,
    damage = excluded.damage, best_placement = excluded.best_placement, play_sec = excluded.play_sec, coins_earned = excluded.coins_earned,
    last_played_at = excluded.last_played_at, updated_at = now()`;
/** 같은 경기·원장 묶음을 이만큼 연달아 못 쓰면 버리고 로그 (계정 저장이 막히지 않게, RC-063) */
const MAX_EVENT_TRIES = 6;
/** 코드의 끝난 이유 → DB 값 (database.md §4.11). 모르는 값은 null */
const END_REASON_DB: Record<string, string> = { last: 'last', humansOut: 'humans_out' };
const INSERT_MATCH = `insert into jr_matches (seed, started_at, ended_at, human_count, bot_count, end_reason, winner_account_id, server_version, meta)
  values ($1, to_timestamp($2 / 1000.0), to_timestamp($3 / 1000.0), $4, $5, $6, $7, $8, $9::jsonb) returning id`;
const INSERT_RESULTS = `insert into jr_match_results (match_id, account_id, placement, kills, damage, survived_sec, coins_earned, skin)
  select $1, (x->>'accountId')::integer, round((x->>'placement')::numeric)::integer, round((x->>'kills')::numeric)::integer, round((x->>'damage')::numeric)::integer,
    round((x->>'survivedSec')::numeric)::integer, round((x->>'coins')::numeric)::integer, x->>'skin'
  from jsonb_array_elements($2::jsonb) as x
  on conflict (match_id, account_id) do nothing`;
const INSERT_SKINS = `insert into jr_account_skins (account_id, skin_id, source, price_coins, acquired_at)
  select (x->>'accountId')::integer, x->>'skinId', 'purchase', (x->>'price')::integer, to_timestamp((x->>'at')::bigint / 1000.0)
  from jsonb_array_elements($1::jsonb) as x on conflict do nothing`;
const INSERT_COINS = `insert into jr_coin_transactions (account_id, delta, balance_after, reason, ref_type, ref_id, created_at, meta)
  select (x->>'accountId')::integer, (x->>'delta')::integer, (x->>'balanceAfter')::integer, x->>'reason', x->>'refType', x->>'refId',
    to_timestamp((x->>'at')::bigint / 1000.0), coalesce(x->'meta', '{}'::jsonb)
  from jsonb_array_elements($1::jsonb) as x`;

export interface PgStoreOptions {
  /** 바뀐 것을 모았다가 쓰기까지 (ms) */
  flushMs?: number;
  /** DB 가 비어 있을 때 한 번 옮겨 넣을 계정 (예: 예전 JSON 파일) */
  seed?: StoreData | null;
  log?: (msg: string) => void;
  now?: () => number;
}

export class PgAccountStore extends MemoryAccountStore {
  private readonly db: SqlClient;
  private readonly flushMs: number;
  private readonly log: (msg: string) => void;
  private readonly dirtyAccounts = new Set<number>();
  private readonly dirtySessions = new Set<string>();
  /** 아직 DB 에 못 쓴 원장·경기 기록 (일어난 순서대로, RC-063) */
  private events: LedgerEvent[] = [];
  /** 경기·원장 기록이 연달아 실패한 횟수 (MAX_EVENT_TRIES 면 버림) */
  private eventFailures = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private failures = 0;
  private lastError = '';
  private closed = false;

  private constructor(db: SqlClient, data: StoreData, opts: PgStoreOptions) {
    super(data);
    this.db = db;
    this.flushMs = opts.flushMs ?? 300;
    this.log = opts.log ?? ((m) => console.log(m));
  }

  /** 표를 만들고 계정·로그인을 모두 읽는다. 연결이 안 되면 예외 */
  static async open(db: SqlClient, opts: PgStoreOptions = {}): Promise<PgAccountStore> {
    const now = (opts.now ?? Date.now)();
    await migrate(db, undefined, opts.log ?? ((m) => console.log(m)));
    await db.query('delete from jr_sessions where expires <= $1', [now]);
    const accounts = (await db.query('select data from jr_accounts order by id')).rows.map((r) => parseJson(r.data) as Partial<Account>);
    const sessions = (await db.query('select hash, account_id, expires from jr_sessions')).rows.map((r): Session => ({ hash: String(r.hash), accountId: Number(r.account_id), expires: Number(r.expires) }));
    const store = new PgAccountStore(db, normalizeData({ accounts, sessions }, now), opts);
    const seed = opts.seed;
    if (accounts.length === 0 && seed && seed.accounts.length > 0) {
      // 처음 DB 를 붙일 때: 예전 파일의 계정을 옮겨 넣는다 (DB 에 계정이 하나라도 있으면 하지 않는다)
      store.data = normalizeData(seed, now);
      for (const a of store.data.accounts) store.dirtyAccounts.add(a.id);
      for (const s of store.data.sessions) store.dirtySessions.add(s.hash);
      await store.flush();
      store.log(`[db] 예전 계정 파일에서 ${seed.accounts.length}명을 DB 로 옮김`);
    }
    return store;
  }

  protected accountChanged(a: Account): void {
    this.dirtyAccounts.add(a.id);
    this.schedule(this.flushMs);
  }

  protected sessionsChanged(hashes: readonly string[]): void {
    for (const h of hashes) this.dirtySessions.add(h);
    this.schedule(this.flushMs);
  }

  protected override ledger(e: LedgerEvent): void {
    this.events.push(e);
    this.schedule(this.flushMs);
  }

  info(): StoreInfo {
    return { kind: 'postgres', pending: this.dirtyAccounts.size + this.dirtySessions.size + this.events.length, ...(this.lastError ? { lastError: this.lastError } : {}) };
  }

  private schedule(ms: number): void {
    if (this.timer || this.closed) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, ms);
    this.timer.unref?.();
  }

  /** 지금까지 바뀐 것을 DB 에 쓴다. 이미 쓰는 중이면 그게 끝난 뒤에 이어서 */
  async flush(): Promise<void> {
    while (this.running) await this.running;
    if (this.dirtyAccounts.size === 0 && this.dirtySessions.size === 0 && this.events.length === 0) return;
    const accIds = [...this.dirtyAccounts];
    const hashes = [...this.dirtySessions];
    const events = this.events;
    this.dirtyAccounts.clear();
    this.dirtySessions.clear();
    this.events = [];
    // 쓰는 순간의 최신 상태를 쓴다 (여러 번 바뀌어도 한 번만)
    const accounts = accIds.map((id) => this.byId(id)).filter((a): a is Account => a !== undefined);
    const live: Session[] = [];
    const gone: string[] = [];
    for (const h of hashes) {
      const s = this.session(h);
      if (s) live.push(s);
      else gone.push(h);
    }
    this.running = (async () => {
      let stage = 'accounts';
      try {
        // ① 계정·통산 누계·로그인을 한 트랜잭션으로. ② 경기·원장은 따로 한 트랜잭션 — 원장 쪽 한 건이 계속 실패해도 계정 저장은 막히지 않게
        await this.transaction(async (q) => {
          if (accounts.length) {
            await q(UPSERT_ACCOUNTS, [JSON.stringify(accounts)]);
            await q(UPSERT_STATS, [JSON.stringify(accounts)]);
          }
          if (live.length) await q(UPSERT_SESSIONS, [JSON.stringify(live)]);
          if (gone.length) await q(DELETE_SESSIONS, [JSON.stringify(gone)]);
        });
        stage = 'events';
        if (events.length) {
          try {
            await this.transaction((q) => this.writeEvents(q, events));
            this.eventFailures = 0;
          } catch (e) {
            this.eventFailures++;
            const msg = e instanceof Error ? e.message : String(e);
            if (this.eventFailures >= MAX_EVENT_TRIES) {
              // 같은 기록이 계속 실패하면(데이터 문제) 버리고 로그에 남긴다 — 계정 자체(잔액·누계)는 이미 ①에서 저장됨
              this.log(`[db] 경기·원장 기록 ${events.length}건을 ${MAX_EVENT_TRIES}번 못 써서 버림 (${msg}): ${JSON.stringify(events).slice(0, 2000)}`);
              this.eventFailures = 0;
            } else {
              throw e;
            }
          }
        }
        if (this.failures > 0) this.log(`[db] 다시 연결됨 — 밀린 ${accounts.length + live.length + gone.length + events.length}건 저장`);
        this.failures = 0;
        this.lastError = '';
      } catch (e) {
        if (stage === 'events') {
          // 계정은 저장됐으니 기록만 다시
          this.events = [...events, ...this.events];
          this.failures++;
          this.lastError = e instanceof Error ? e.message : String(e);
          this.log(`[db] 경기·원장 기록 실패 ${this.failures}번째 (${this.lastError}) — 다시 시도`);
          if (!this.closed) this.schedule(Math.min(30_000, 1000 * 2 ** (this.failures - 1)));
          return;
        }
        // 못 쓴 것은 다시 표시해 두고 점점 늦게(1초, 2초, 4초 … 최대 30초) 다시 시도
        for (const id of accIds) this.dirtyAccounts.add(id);
        for (const h of hashes) this.dirtySessions.add(h);
        this.events = [...events, ...this.events];
        this.failures++;
        this.lastError = e instanceof Error ? e.message : String(e);
        this.log(`[db] 저장 실패 ${this.failures}번째 (${this.lastError}) — 다시 시도`);
        if (!this.closed) this.schedule(Math.min(30_000, 1000 * 2 ** (this.failures - 1)));
      }
    })();
    try {
      await this.running;
    } finally {
      this.running = null;
    }
  }

  /** pg.Pool 이면 연결 하나를 빌려 begin … commit, PGlite(연결 하나)면 그대로 */
  private async transaction(fn: (q: Query) => Promise<void>): Promise<void> {
    const conn = this.db.connect ? await this.db.connect() : null;
    const q: Query = conn ? (t, p) => conn.query(t, p) : (t, p) => this.db.query(t, p);
    try {
      await q('begin');
      await fn(q);
      await q('commit');
    } catch (e) {
      await q('rollback').catch(() => {});
      throw e;
    } finally {
      conn?.release();
    }
  }

  /** 원장·경기 기록: 경기를 먼저 넣어 번호를 받고, 그 번호로 코인 원장의 ref_id 를 채운다 */
  private async writeEvents(q: Query, events: LedgerEvent[]): Promise<void> {
    // 경기와 그 보상 원장은 finishMatch 한 번에 같이 쌓이므로 늘 같은 묶음에 있다
    const ids = new Map<number, number>();
    for (const e of events) {
      if (e.type !== 'match') continue;
      const i = e.info;
      const r = await q(INSERT_MATCH, [i.seed, i.startedAt, i.endedAt, i.humanCount, i.botCount, i.endReason ? (END_REASON_DB[i.endReason] ?? null) : null, i.winnerAccountId, i.serverVersion ?? null, JSON.stringify(i.meta ?? {})]);
      const id = Number(r.rows[0]!.id);
      ids.set(e.key, id);
      if (e.results.length) await q(INSERT_RESULTS, [id, JSON.stringify(e.results)]);
    }
    const skins = events.filter((e) => e.type === 'skin');
    if (skins.length) await q(INSERT_SKINS, [JSON.stringify(skins)]);
    const coins = events
      .filter((e) => e.type === 'coin')
      .map((e) => (e.matchKey !== undefined ? { ...e, refId: ids.has(e.matchKey) ? String(ids.get(e.matchKey)) : undefined } : e));
    if (coins.length) await q(INSERT_COINS, [JSON.stringify(coins)]);
  }

  /** 서버를 끌 때: 남은 것을 마저 쓴다 (실패해도 예외 없이) */
  async close(): Promise<void> {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.flush();
  }
}

function parseJson(v: unknown): unknown {
  return typeof v === 'string' ? JSON.parse(v) : v;
}
