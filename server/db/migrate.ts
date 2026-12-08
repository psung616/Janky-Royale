/**
 * DB 마이그레이션 실행기 (RC-045, D-020 · docs/design/database.md §1.6).
 * - server/db/migrations/NNN_<동사>_<대상>.sql 을 번호 순서대로, 아직 안 한 것만 한 번씩 돌린다
 * - 파일마다 한 트랜잭션: begin → 잠금(pg_advisory_xact_lock) → 파일 내용 → jr_schema_migrations 기록 → commit
 * - 서버 두 대가 동시에 켜지면 늦은 쪽은 기록 충돌로 실패한다 → index.ts 가 다시 시도할 때 '적용됨'을 보고 넘어간다
 * - 이미 적용한 파일은 고치지 않는다. 고칠 게 있으면 새 번호로
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface SqlRunner {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  /** 여러 문장을 한 번에 (PGlite). 없으면 query 로 보낸다 (pg 는 매개변수 없는 query 가 여러 문장을 받는다) */
  exec?(sql: string): Promise<unknown>;
}

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/** 마이그레이션끼리 겹치지 않게 잡는 잠금 번호 (아무 고정 숫자 — 'jr' 의 아스키) */
const LOCK_KEY = 0x6a72;
const FILE_RE = /^(\d{3})_[a-z0-9_]+\.sql$/;
export const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));

export function loadMigrations(dir: string = MIGRATIONS_DIR): Migration[] {
  const list = readdirSync(dir)
    .filter((f) => FILE_RE.test(f))
    .map((f) => ({ version: Number(FILE_RE.exec(f)![1]), name: f, sql: readFileSync(dir + f, 'utf8') }))
    .sort((a, b) => a.version - b.version);
  for (let i = 1; i < list.length; i++) {
    if (list[i]!.version === list[i - 1]!.version) throw new Error(`마이그레이션 번호가 겹침: ${list[i - 1]!.name}, ${list[i]!.name}`);
  }
  return list;
}

/** 안 한 마이그레이션을 돌리고, 돌린 파일 이름들을 돌려준다 */
export async function migrate(db: SqlRunner, migrations: Migration[] = loadMigrations(), log: (m: string) => void = () => {}): Promise<string[]> {
  const run = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
  await db.query('create table if not exists jr_schema_migrations (version integer primary key, name text not null, applied_at timestamptz not null default now())');
  const applied = new Set((await db.query('select version from jr_schema_migrations')).rows.map((r) => Number(r.version)));
  const done: string[] = [];
  for (const m of migrations) {
    if (applied.has(m.version)) continue;
    const name = m.name.replace(/'/g, "''");
    try {
      await run(`begin;\nselect pg_advisory_xact_lock(${LOCK_KEY});\n${m.sql}\n;\ninsert into jr_schema_migrations (version, name) values (${m.version}, '${name}');\ncommit;`);
    } catch (e) {
      await db.query('rollback').catch(() => {});
      throw new Error(`마이그레이션 ${m.name} 실패: ${e instanceof Error ? e.message : String(e)}`);
    }
    log(`[db] 마이그레이션 적용: ${m.name}`);
    done.push(m.name);
  }
  return done;
}
