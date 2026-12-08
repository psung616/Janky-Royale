/**
 * Postgres(Neon) 계정 저장소 (RC-041).
 *
 * 게임 서버는 한 대뿐이라, 계정·로그인은 메모리에 두고(MemoryAccountStore) 서비스 코드는 지금처럼 동기식으로 쓴다.
 * - 시작: open() 이 표를 만들고(없으면) 계정·로그인을 모두 읽는다. 다 읽기 전에는 서버가 열리지 않는다.
 * - 바뀜: 바뀐 계정·로그인만 표시해 두었다가 잠깐 모아서(flushMs) DB 에 쓴다. 실패하면 그대로 두고 점점 늦게 다시 쓴다.
 * - 종료: close() 가 남은 것을 마저 쓴다 (Render 재배포 때 SIGTERM).
 *
 * 계정은 통째로 jsonb 한 칸(data)에 넣는다 → 필드가 늘어도 표를 바꿀 필요가 없다(읽을 때 normalizeData 가 기본값을 채움).
 * login_id·email·nickname 은 Neon 콘솔에서 보기 쉽게 따로 적어 둘 뿐이다(중복 검사는 서비스가 한다).
 * pg.Pool 과 PGlite(테스트) 둘 다 SqlClient 모양이라 그대로 넣을 수 있다.
 * 표·열 이름 규칙과 목표 구조(2단계)는 docs/design/database.md — 표를 바꾸기 전에 그 문서부터 (D-020).
 */
import { MemoryAccountStore, normalizeData, type Account, type Session, type StoreData, type StoreInfo } from './store.ts';

export interface SqlClient {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export const SCHEMA_SQL = [
  `create table if not exists jr_accounts (
    id integer primary key,
    login_id text not null,
    email text not null,
    nickname text not null,
    data jsonb not null,
    updated_at timestamptz not null default now()
  )`,
  `create table if not exists jr_sessions (
    hash text primary key,
    account_id integer not null,
    expires bigint not null
  )`,
];

const UPSERT_ACCOUNTS = `insert into jr_accounts (id, login_id, email, nickname, data, updated_at)
  select (x->>'id')::integer, x->>'loginId', x->>'email', x->>'nickname', x, now() from jsonb_array_elements($1::jsonb) as x
  on conflict (id) do update set login_id = excluded.login_id, email = excluded.email, nickname = excluded.nickname, data = excluded.data, updated_at = now()`;
const UPSERT_SESSIONS = `insert into jr_sessions (hash, account_id, expires)
  select x->>'hash', (x->>'accountId')::integer, (x->>'expires')::bigint from jsonb_array_elements($1::jsonb) as x
  on conflict (hash) do update set account_id = excluded.account_id, expires = excluded.expires`;
const DELETE_SESSIONS = `delete from jr_sessions where hash in (select jsonb_array_elements_text($1::jsonb))`;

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
    for (const sql of SCHEMA_SQL) await db.query(sql);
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

  info(): StoreInfo {
    return { kind: 'postgres', pending: this.dirtyAccounts.size + this.dirtySessions.size, ...(this.lastError ? { lastError: this.lastError } : {}) };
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
    if (this.dirtyAccounts.size === 0 && this.dirtySessions.size === 0) return;
    const accIds = [...this.dirtyAccounts];
    const hashes = [...this.dirtySessions];
    this.dirtyAccounts.clear();
    this.dirtySessions.clear();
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
      try {
        if (accounts.length) await this.db.query(UPSERT_ACCOUNTS, [JSON.stringify(accounts)]);
        if (live.length) await this.db.query(UPSERT_SESSIONS, [JSON.stringify(live)]);
        if (gone.length) await this.db.query(DELETE_SESSIONS, [JSON.stringify(gone)]);
        if (this.failures > 0) this.log(`[db] 다시 연결됨 — 밀린 ${accounts.length + live.length + gone.length}건 저장`);
        this.failures = 0;
        this.lastError = '';
      } catch (e) {
        // 못 쓴 것은 다시 표시해 두고 점점 늦게(1초, 2초, 4초 … 최대 30초) 다시 시도
        for (const id of accIds) this.dirtyAccounts.add(id);
        for (const h of hashes) this.dirtySessions.add(h);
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
