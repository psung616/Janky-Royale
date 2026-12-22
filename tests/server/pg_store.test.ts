// RC-041: Postgres(Neon) 계정 저장소 — PGlite(메모리 속 진짜 Postgres)로 SQL 까지 확인
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { PgAccountStore, type SqlClient } from '../../server/auth/pg_store.ts';
import { AuthService } from '../../server/auth/service.ts';
import type { Account, StoreData } from '../../server/auth/store.ts';
import type { MatchRecord } from '../../src/core/account.ts';

const quiet = { log: () => {}, flushMs: 1 };

function newAccount(n: number): Omit<Account, 'id' | 'character' | 'stats' | 'recent' | 'lastLoginAt' | 'pwResetAt'> {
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
    s1.openBox(a.id, 'red', 20, 5);
    s1.setCharacter(a.id, 'f2');
    s1.touchLogin(a.id, 7000);
    s1.addSession({ hash: 'h1', accountId: a.id, expires: Date.now() + 60_000 });
    s1.addSession({ hash: 'h2', accountId: a.id, expires: Date.now() + 60_000 });
    s1.removeSession('h2');
    await s1.close();

    const s2 = await PgAccountStore.open(db, quiet);
    expect(s2.all()).toHaveLength(2);
    const b = s2.byLoginId('user1x')!;
    expect(b).toMatchObject({ id: a.id, coins: 40, skins: ['red'], character: 'f2', lastLoginAt: 7000, passHash: 'scrypt$aa$bb' });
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
    expect(s.info()).toMatchObject({ kind: 'postgres', pending: 2, lastError: 'connection terminated' }); // 계정 + 가입 보너스 원장 (RC-063)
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
    expect(versions).toEqual([1, 2, 3, 4]);
    const row = (await db.query<Record<string, unknown>>('select password_hash, coins, equipped_skin, last_login_at, password_reset_at, created_at from jr_accounts where id = $1', [a.id])).rows[0]!;
    expect(row.password_hash).toBe('scrypt$aa$bb');
    expect(row.coins).toBe(15);
    expect(row.equipped_skin).toBe('');
    expect((row.last_login_at as Date).getTime()).toBe(7000);
    expect(row.password_reset_at).toBeNull(); // 코드의 0 = DB null
    expect((row.created_at as Date).getTime()).toBe(1001);
    // 다시 열어도 다시 돌지 않는다
    await PgAccountStore.open(db, quiet);
    expect((await db.query('select * from jr_schema_migrations')).rows).toHaveLength(4);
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

describe('경기·누계·코인 원장 표 (RC-063, 마이그레이션 003·004)', () => {
  it('예전 계정의 누계·스킨·잔액을 새 표로 옮긴다', async () => {
    const db = new PGlite();
    // 002 까지만 있던 DB (계정 하나: 3판 · 스킨 2개 · 코인 77)
    const s0 = await PgAccountStore.open(db, quiet);
    await s0.close();
    await db.exec(`drop table jr_coin_transactions; drop table jr_account_skins; drop table jr_match_results; drop table jr_matches; drop table jr_account_stats; drop table jr_seasons;
      delete from jr_schema_migrations where version >= 3;`);
    const stats = { games: 3, wins: 1, top10: 2, kills: 7, damage: 900, bestPlacement: 1, playSec: 1500, coinsEarned: 260, lastPlayedAt: 5000 };
    const old = { ...newAccount(9), id: 9, coins: 77, skin: 'red', skins: ['red', 'navy'], lastLoginAt: 0, pwResetAt: 0, stats, recent: [] };
    await db.query(`insert into jr_accounts (id, login_id, email, nickname, data, coins) values (9, 'user9x', 'u9@example.com', '닉9', $1, 77)`, [JSON.stringify(old)]);
    // 손으로 넣은 이상한 줄(스킨이 null·누계 없음)도 마이그레이션을 막지 않는다
    await db.query(`insert into jr_accounts (id, login_id, email, nickname, data) values (10, 'user10x', 'u10@example.com', '닉10', $1)`, [JSON.stringify({ ...newAccount(10), id: 10, skins: null, stats: null })]);
    const s = await PgAccountStore.open(db, quiet);
    const st = (await db.query<Record<string, unknown>>('select * from jr_account_stats')).rows;
    expect(st).toHaveLength(1);
    expect(st[0]).toMatchObject({ account_id: 9, season_id: 0, games: 3, wins: 1, top10_count: 2, kills: 7, best_placement: 1, play_sec: 1500 });
    expect((await db.query('select skin_id, source from jr_account_skins order by skin_id')).rows).toEqual([{ skin_id: 'navy', source: 'migration' }, { skin_id: 'red', source: 'migration' }]);
    expect((await db.query('select delta, balance_after, reason from jr_coin_transactions')).rows).toEqual([{ delta: 77, balance_after: 77, reason: 'migration' }]);
    expect((await db.query('select id, name from jr_seasons')).rows).toEqual([{ id: 0, name: '통산' }]);
    await s.close();
    await db.close();
  });

  it('경기가 끝나면 경기·결과·보상 원장·통산 누계를 한 번에 쓴다 (가입 보너스·스킨 구매도 원장에)', async () => {
    const db = new PGlite();
    const store = await PgAccountStore.open(db, quiet);
    const auth = new AuthService(store, { send: async () => {}, real: false } as never, {} as never);
    const a = store.create(newAccount(1)); // 가입 코인 10
    const b = store.create({ ...newAccount(2), coins: 0 });
    const balances = auth.finishMatch(
      { seed: 42, startedAt: 1_000_000, endedAt: 1_600_000, humanCount: 3, botCount: 47, endReason: 'last', winnerAccountId: a.id },
      [
        { result: { accountId: a.id, placement: 1, kills: 5, damage: 400, survivedSec: 600, coins: 120, skin: 'red' }, record: { ...match, coins: 120 }, rewardMeta: { participation: 20, kills: 50, placement: 50 } },
        { result: { accountId: b.id, placement: 7, kills: 0, damage: 30, survivedSec: 40, coins: 0, skin: null }, record: { ...match, placement: 7, kills: 0, coins: 0 } },
      ],
    );
    expect(balances.get(a.id)).toBe(130);
    expect(store.openBox(a.id, 'navy', 60, 20)).toEqual({ duplicate: false });
    expect(store.openBox(a.id, 'navy', 60, 20)).toEqual({ duplicate: true });
    expect(store.openBox(a.id, 'navy', 60, 20)).toBeNull();
    await store.close();
    const m = (await db.query<Record<string, unknown>>('select * from jr_matches')).rows;
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ seed: 42, human_count: 3, bot_count: 47, end_reason: 'last', winner_account_id: a.id, mode: 'solo', season_id: 0 });
    const res = (await db.query('select account_id, placement, coins_earned, skin from jr_match_results order by placement')).rows;
    expect(res).toEqual([{ account_id: a.id, placement: 1, coins_earned: 120, skin: 'red' }, { account_id: b.id, placement: 7, coins_earned: 0, skin: null }]);
    const coins = (await db.query('select account_id, delta, balance_after, reason, ref_type, ref_id, meta from jr_coin_transactions order by id')).rows;
    expect(coins).toEqual([
      { account_id: a.id, delta: 10, balance_after: 10, reason: 'signup_bonus', ref_type: null, ref_id: null, meta: {} },
      { account_id: a.id, delta: 120, balance_after: 130, reason: 'match_reward', ref_type: 'match', ref_id: String(m[0]!.id), meta: { participation: 20, kills: 50, placement: 50 } },
      { account_id: a.id, delta: -60, balance_after: 70, reason: 'skin_purchase', ref_type: 'skin', ref_id: 'navy', meta: { box: true, price: 60 } },
      { account_id: a.id, delta: -40, balance_after: 30, reason: 'skin_purchase', ref_type: 'skin', ref_id: 'navy', meta: { box: true, price: 60, duplicate: true, refund: 20 } },
    ]);
    expect((await db.query('select account_id, skin_id, source, price_coins from jr_account_skins')).rows).toEqual([{ account_id: a.id, skin_id: 'navy', source: 'purchase', price_coins: 60 }]);
    const st = (await db.query('select account_id, games, wins, kills from jr_account_stats order by account_id')).rows;
    expect(st).toEqual([{ account_id: a.id, games: 1, wins: 1, kills: 4 }, { account_id: b.id, games: 1, wins: 0, kills: 0 }]);
    await db.close();
  });

  it('원장 쓰기가 실패해도 계정은 저장되고, 원장은 되돌린 뒤 다시 써서 한 줄만', async () => {
    const db = new PGlite();
    let failCoins = 1;
    const flaky: SqlClient = {
      exec: (sql) => db.exec(sql),
      query: async (text, params) => {
        if (failCoins > 0 && text.includes('insert into jr_coin_transactions')) {
          failCoins--;
          throw new Error('connection terminated');
        }
        return db.query(text, params);
      },
    };
    const store = await PgAccountStore.open(flaky, quiet);
    store.create(newAccount(1));
    await store.flush(); // 원장에서 실패 → 계정은 따로 저장됨
    expect((await db.query('select id from jr_accounts')).rows).toHaveLength(1);
    expect((await db.query('select id from jr_coin_transactions')).rows).toHaveLength(0);
    await store.flush();
    expect((await db.query('select id from jr_accounts')).rows).toHaveLength(1);
    expect((await db.query('select delta from jr_coin_transactions')).rows).toEqual([{ delta: 10 }]);
    await store.close();
    await db.close();
  });

  it('끝난 이유 humansOut 은 humans_out 으로, 같은 계정이 두 번이면 한 줄만', async () => {
    const db = new PGlite();
    const store = await PgAccountStore.open(db, quiet);
    const auth = new AuthService(store, { send: async () => {}, real: false } as never, {} as never);
    const a = store.create(newAccount(1));
    const row = { result: { accountId: a.id, placement: 3, kills: 1, damage: 50, survivedSec: 100, coins: 30, skin: null }, record: { ...match, placement: 3, coins: 30 } };
    const bal = auth.finishMatch({ seed: 7, startedAt: 1000, endedAt: 2000, humanCount: 2, botCount: 48, endReason: 'humansOut', winnerAccountId: null }, [row, row]);
    expect(bal.get(a.id)).toBe(40); // 보상은 한 번만
    await store.close();
    expect((await db.query('select end_reason from jr_matches')).rows).toEqual([{ end_reason: 'humans_out' }]);
    expect((await db.query('select account_id from jr_match_results')).rows).toHaveLength(1);
    await db.close();
  });

  it('같은 기록이 계속 실패하면 버리고(로그) 계정 저장은 막히지 않는다', async () => {
    const db = new PGlite();
    const logs: string[] = [];
    const flaky: SqlClient = {
      exec: (sql) => db.exec(sql),
      query: async (text, params) => {
        if (text.includes('insert into jr_matches')) throw new Error('나쁜 데이터');
        return db.query(text, params);
      },
    };
    const store = await PgAccountStore.open(flaky, { ...quiet, log: (m) => logs.push(m) });
    const a = store.create({ ...newAccount(1), coins: 0 });
    store.recordMatchSet({ seed: 1, startedAt: 1, endedAt: 2, humanCount: 1, botCount: 0, endReason: 'last', winnerAccountId: null }, []);
    for (let i = 0; i < 6; i++) await store.flush();
    expect(logs.some((l) => l.includes('버림'))).toBe(true);
    store.setSkin(a.id, 'red');
    await store.flush();
    expect(store.info()).toEqual({ kind: 'postgres', pending: 0 });
    expect((await db.query('select equipped_skin from jr_accounts')).rows).toEqual([{ equipped_skin: 'red' }]);
    await store.close();
    await db.close();
  });
});
