// RC-041: Postgres(Neon) 계정 저장소 — PGlite(메모리 속 진짜 Postgres)로 SQL 까지 확인
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { PgAccountStore, type SqlClient } from '../../server/auth/pg_store.ts';
import { AuthService } from '../../server/auth/service.ts';
import type { Account, StoreData } from '../../server/auth/store.ts';
import type { MatchRecord } from '../../src/core/account.ts';

const quiet = { log: () => {}, flushMs: 1 };

function newAccount(n: number): Omit<Account, 'id' | 'stats' | 'recent' | 'lastLoginAt' | 'pwResetAt'> {
  return { email: `u${n}@example.com`, loginId: `user${n}x`, nickname: `닉${n}`, passHash: 'scrypt$aa$bb', createdAt: 1000 + n, coins: 10, skins: [], skin: '' };
}
const match: MatchRecord = { at: 5000, placement: 1, players: 100, kills: 4, damage: 320, survivedSec: 600, coins: 120 };

describe('PgAccountStore (RC-041)', () => {
  it('표를 만들고, 바뀐 계정·로그인을 쓰고, 다시 열면 그대로 읽는다', async () => {
    const db = new PGlite();
    const s1 = await PgAccountStore.open(db, quiet);
    expect(s1.all()).toHaveLength(0);
    const a = s1.create(newAccount(1));
    s1.create(newAccount(2));
    s1.recordMatch(a.id, match);
    s1.addCoins(a.id, 50);
    s1.buySkin(a.id, 'red', 20);
    s1.touchLogin(a.id, 7000);
    s1.addSession({ hash: 'h1', accountId: a.id, expires: Date.now() + 60_000 });
    s1.addSession({ hash: 'h2', accountId: a.id, expires: Date.now() + 60_000 });
    s1.removeSession('h2');
    await s1.close();

    const s2 = await PgAccountStore.open(db, quiet);
    expect(s2.all()).toHaveLength(2);
    const b = s2.byLoginId('user1x')!;
    expect(b).toMatchObject({ id: a.id, coins: 40, skins: ['red'], lastLoginAt: 7000, passHash: 'scrypt$aa$bb' });
    expect(b.stats.games).toBe(1);
    expect(b.stats.wins).toBe(1);
    expect(b.recent).toEqual([match]);
    expect(s2.session('h1')?.accountId).toBe(a.id);
    expect(s2.session('h2')).toBeUndefined();
    expect(s2.sessionCount(a.id)).toBe(1);
    // 새 가입은 DB 에 있던 번호 다음
    expect(s2.create(newAccount(3)).id).toBe(3);
    // Neon 콘솔에서 보기 쉬운 칸
    const row = (await db.query<{ login_id: string; email: string }>('select login_id, email from jr_accounts where id = 1')).rows[0];
    expect(row).toEqual({ login_id: 'user1x', email: 'u1@example.com' });
    await db.close();
  });

  it('끝난 로그인은 열 때 지우고, 한 계정 로그인 모두 끊기도 DB 에 남는다', async () => {
    const db = new PGlite();
    const s1 = await PgAccountStore.open(db, quiet);
    const a = s1.create(newAccount(1));
    s1.addSession({ hash: 'old', accountId: a.id, expires: Date.now() + 50 });
    s1.addSession({ hash: 'x1', accountId: a.id, expires: Date.now() + 60_000 });
    s1.addSession({ hash: 'x2', accountId: a.id, expires: Date.now() + 60_000 });
    await s1.flush();
    s1.removeSessionsOf(a.id);
    await s1.close();
    const later = Date.now() + 1000;
    const s2 = await PgAccountStore.open(db, { ...quiet, now: () => later });
    expect(s2.sessionCount(a.id)).toBe(0);
    expect((await db.query('select * from jr_sessions')).rows).toHaveLength(0);
    await db.close();
  });

  it('DB 쓰기가 실패하면 버리지 않고 다시 시도한다', async () => {
    const db = new PGlite();
    let failNext = 0;
    const flaky: SqlClient = {
      exec: (sql) => db.exec(sql),
      query: async (text, params) => {
        if (failNext > 0 && text.startsWith('insert')) {
          failNext--;
          throw new Error('connection terminated');
        }
        return db.query(text, params);
      },
    };
    const s = await PgAccountStore.open(flaky, quiet);
    failNext = 2;
    s.create(newAccount(1));
    await s.flush();
    expect(s.info()).toMatchObject({ kind: 'postgres', pending: 1, lastError: 'connection terminated' });
    await s.flush(); // 두 번째도 실패
    await s.flush(); // 이번엔 성공
    expect(s.info()).toEqual({ kind: 'postgres', pending: 0 });
    expect((await db.query('select id from jr_accounts')).rows).toHaveLength(1);
    await s.close();
    await db.close();
  });

  it('DB 가 비어 있을 때만 예전 파일의 계정을 옮겨 넣는다', async () => {
    const db = new PGlite();
    const seed: StoreData = { accounts: [{ ...newAccount(7), id: 7, stats: { games: 3 } } as unknown as Account], sessions: [] };
    const s1 = await PgAccountStore.open(db, { ...quiet, seed });
    expect(s1.byId(7)?.stats.games).toBe(3);
    expect(s1.byId(7)?.stats.kills).toBe(0); // 기본값 채움
    await s1.close();
    const other: StoreData = { accounts: [{ ...newAccount(8), id: 8 } as Account], sessions: [] };
    const s2 = await PgAccountStore.open(db, { ...quiet, seed: other });
    expect(s2.all().map((a) => a.id)).toEqual([7]);
    await db.close();
  });

  it('서비스와 같이: 가입 → 경기 기록 → 다시 열어도 로그인·기록 유지', async () => {
    const db = new PGlite();
    const mail: { code?: string } = {};
    const mailer = { real: false, sendCode: async (_to: string, _purpose: string, code: string) => void (mail.code = code) };
    const auth1 = new AuthService(await PgAccountStore.open(db, quiet), mailer, { showDevCode: true });
    await auth1.requestCode('neon@example.com', 'signup', '1.1.1.1');
    const v = auth1.verifyCode('neon@example.com', 'signup', mail.code!);
    if (!v.ok) throw new Error(v.error);
    const su = await auth1.signup(v.ticket, 'neonuser', 'pass12345', '네온');
    if (!su.ok) throw new Error(su.error);
    auth1.recordMatch(auth1.accountFor(su.token)!.id, match);
    await (auth1 as unknown as { store: PgAccountStore }).store.close();

    const auth2 = new AuthService(await PgAccountStore.open(db, quiet), mailer, { showDevCode: true });
    expect(auth2.accountFor(su.token)?.stats.wins).toBe(1); // 로그인 토큰도 살아 있음
    const li = await auth2.login('neonuser', 'pass12345', '1.1.1.1');
    expect(li.ok).toBe(true);
    expect(auth2.storage()).toEqual({ kind: 'postgres', pending: 2 }); // 로그인 시각 + 새 로그인이 쓰일 차례
    await db.close();
  });
});

describe('마이그레이션 (RC-045)', () => {
  it('001·002 를 한 번만 돌리고, 목표 열을 함께 쓴다', async () => {
    const db = new PGlite();
    const s1 = await PgAccountStore.open(db, quiet);
    const a = s1.create(newAccount(1));
    s1.addCoins(a.id, 5);
    s1.touchLogin(a.id, 7000);
    await s1.close();
    const versions = (await db.query<{ version: number }>('select version from jr_schema_migrations order by version')).rows.map((r) => r.version);
    expect(versions).toEqual([1, 2]);
    const row = (await db.query<Record<string, unknown>>('select password_hash, coins, equipped_skin, last_login_at, password_reset_at, created_at from jr_accounts where id = $1', [a.id])).rows[0]!;
    expect(row.password_hash).toBe('scrypt$aa$bb');
    expect(row.coins).toBe(15);
    expect(row.equipped_skin).toBe('');
    expect((row.last_login_at as Date).getTime()).toBe(7000);
    expect(row.password_reset_at).toBeNull(); // 코드의 0 = DB null
    expect((row.created_at as Date).getTime()).toBe(1001);
    // 다시 열어도 다시 돌지 않는다
    await PgAccountStore.open(db, quiet);
    expect((await db.query('select * from jr_schema_migrations')).rows).toHaveLength(2);
    await db.close();
  });

  it('DB 유일 인덱스가 이메일(대소문자 무시)·아이디·닉네임 중복을 막는다', async () => {
    const db = new PGlite();
    const s = await PgAccountStore.open(db, quiet);
    s.create(newAccount(1));
    await s.close();
    const ins = (id: number, login: string, email: string, nick: string) =>
      db.query(`insert into jr_accounts (id, login_id, email, nickname, data) values ($1, $2, $3, $4, '{}')`, [id, login, email, nick]);
    await expect(ins(2, 'other1', 'U1@EXAMPLE.com', '다른')).rejects.toThrow(/uq_jr_accounts__email_lower/);
    await expect(ins(3, 'user1x', 'z@example.com', '다른2')).rejects.toThrow(/uq_jr_accounts__login_id/);
    await expect(ins(4, 'other4', 'y@example.com', '닉1')).rejects.toThrow(/uq_jr_accounts__nickname_lower/);
    await db.close();
  });

  it('RC-041 표만 있던 DB 도 올리면서 data 에서 열을 채운다', async () => {
    const db = new PGlite();
    await db.exec(`create table jr_accounts (id integer primary key, login_id text not null, email text not null, nickname text not null, data jsonb not null, updated_at timestamptz not null default now());
      create table jr_sessions (hash text primary key, account_id integer not null, expires bigint not null);`);
    const old = { ...newAccount(9), id: 9, coins: 77, skin: 'red', skins: ['red'], lastLoginAt: 0, pwResetAt: 0 };
    await db.query(`insert into jr_accounts (id, login_id, email, nickname, data) values (9, 'user9x', 'u9@example.com', '닉9', $1)`, [JSON.stringify(old)]);
    const s = await PgAccountStore.open(db, quiet);
    expect(s.byId(9)?.coins).toBe(77);
    const row = (await db.query<Record<string, unknown>>('select coins, equipped_skin, last_login_at, created_at from jr_accounts')).rows[0]!;
    expect(row).toMatchObject({ coins: 77, equipped_skin: 'red', last_login_at: null });
    expect((row.created_at as Date).getTime()).toBe(1009);
    await db.close();
  });
});
