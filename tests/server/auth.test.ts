import { describe, expect, it } from 'vitest';
import { emptyStats, type CodePurpose } from '../../src/core/account.ts';
import type { Mailer } from '../../server/auth/mailer.ts';
import { chosenCharacter, AuthService } from '../../server/auth/service.ts';
import { JsonAccountStore } from '../../server/auth/store.ts';

/** 보낸 인증번호를 기억하는 가짜 메일 */
class FakeMailer implements Mailer {
  readonly real = true;
  last = new Map<string, string>();
  async sendCode(to: string, purpose: CodePurpose, code: string): Promise<void> {
    this.last.set(`${purpose}:${to}`, code);
  }
}

function setup(opts: { random?: () => number } = {}) {
  let now = 1_000_000;
  const mail = new FakeMailer();
  const auth = new AuthService(new JsonAccountStore(null), mail, { showDevCode: false, now: () => now, ...opts });
  const tick = (sec: number) => (now += sec * 1000);
  /** 인증번호 받기 → 확인까지 */
  const verify = async (email: string, purpose: CodePurpose) => {
    const r = await auth.requestCode(email, purpose, '1.1.1.1');
    expect(r.ok).toBe(true);
    const code = mail.last.get(`${purpose}:${email.trim().toLowerCase()}`)!;
    return auth.verifyCode(email, purpose, code);
  };
  const signup = async (email = 'a@test.com', loginId = 'player1', nickname = '용사') => {
    const v = await verify(email, 'signup');
    if (!v.ok) throw new Error(v.error);
    return auth.signup(v.ticket, loginId, 'pass1234', nickname);
  };
  return { auth, mail, tick, verify, signup };
}

describe('회원 기능', () => {
  it('이메일 인증번호로 가입하면 바로 로그인 상태가 되고, 아이디·이메일로 로그인할 수 있다', async () => {
    const { auth, signup } = setup();
    const r = await signup();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.profile).toEqual({ loginId: 'player1', email: 'a@test.com', nickname: '용사', coins: 0, skins: ['basic'], skin: 'basic', character: '', stats: emptyStats() });
    expect(auth.accountFor(r.token)?.loginId).toBe('player1');
    expect((await auth.login('player1', 'pass1234', 'ip')).ok).toBe(true);
    expect((await auth.login('A@Test.com', 'pass1234', 'ip')).ok).toBe(true);
    expect((await auth.login('player1', 'wrong1234', 'ip')).ok).toBe(false);
  });

  it('같은 이메일은 한 번만 가입할 수 있고, 아이디·닉네임도 겹칠 수 없다', async () => {
    const { auth, verify, signup } = setup();
    await signup();
    expect(await auth.requestCode('a@test.com', 'signup', 'ip')).toMatchObject({ ok: false });
    const v = await verify('b@test.com', 'signup');
    if (!v.ok) throw new Error(v.error);
    expect(await auth.signup(v.ticket, 'player1', 'pass1234', '다른이름')).toMatchObject({ ok: false, error: '이미 쓰는 아이디입니다' });
    expect(await auth.signup(v.ticket, 'player2', 'pass1234', '용사')).toMatchObject({ ok: false, error: '이미 쓰는 닉네임입니다' });
    expect((await auth.signup(v.ticket, 'player2', 'pass1234', '마법사')).ok).toBe(true);
    // 쓴 인증표는 다시 못 쓴다
    expect((await auth.signup(v.ticket, 'player3', 'pass1234', '궁수')).ok).toBe(false);
  });

  it('인증번호는 5번 틀리면 취소되고, 10분이 지나면 만료되며, 60초 안에는 다시 못 받는다', async () => {
    const { auth, mail, tick } = setup();
    await auth.requestCode('c@test.com', 'signup', 'ip');
    expect(await auth.requestCode('c@test.com', 'signup', 'ip')).toMatchObject({ ok: false });
    const good = mail.last.get('signup:c@test.com')!;
    const wrong = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect(auth.verifyCode('c@test.com', 'signup', wrong).ok).toBe(false);
    expect(auth.verifyCode('c@test.com', 'signup', good).ok).toBe(false);
    tick(61);
    await auth.requestCode('c@test.com', 'signup', 'ip');
    tick(601);
    expect(auth.verifyCode('c@test.com', 'signup', mail.last.get('signup:c@test.com')!)).toMatchObject({ ok: false, error: '인증번호가 만료됐습니다. 다시 받으세요' });
  });

  it('아이디 찾기는 메일 인증 뒤 아이디를 알려 주고, 가입 안 된 이메일도 똑같이 "보냈다"고 답한다', async () => {
    const { auth, mail, verify, signup } = setup();
    await signup();
    expect(await verify('a@test.com', 'find-id')).toMatchObject({ ok: true, loginId: 'player1' });
    const r = await auth.requestCode('nobody@test.com', 'find-id', 'ip');
    expect(r.ok).toBe(true);
    expect(mail.last.has('find-id:nobody@test.com')).toBe(false);
    expect(auth.verifyCode('nobody@test.com', 'find-id', '123456')).toMatchObject({ ok: false });
  });

  it('비밀번호 재설정: 메일 인증 뒤 새 비밀번호로 바뀌고, 다른 기기의 로그인은 끊긴다', async () => {
    const { auth, verify, signup } = setup();
    const s = await signup();
    if (!s.ok) throw new Error(s.error);
    const v = await verify('a@test.com', 'reset-pw');
    if (!v.ok) throw new Error(v.error);
    expect(await auth.resetPassword(v.ticket, 'short')).toMatchObject({ ok: false });
    expect((await auth.resetPassword(v.ticket, 'newpass99')).ok).toBe(true);
    expect(auth.accountFor(s.token)).toBeUndefined();
    expect((await auth.login('player1', 'pass1234', 'ip')).ok).toBe(false);
    expect((await auth.login('player1', 'newpass99', 'ip')).ok).toBe(true);
  });

  it('로그인을 10번 틀리면 15분 동안 잠긴다', async () => {
    const { auth, tick, signup } = setup();
    await signup();
    for (let i = 0; i < 10; i++) await auth.login('player1', 'wrong1234', `ip${i}`);
    expect(await auth.login('player1', 'pass1234', 'ipx')).toMatchObject({ ok: false });
    tick(15 * 60 + 1);
    expect((await auth.login('player1', 'pass1234', 'ipx')).ok).toBe(true);
  });

  it('메일 서비스가 없고 개발 모드도 아니면 인증번호를 보내지 않는다', async () => {
    const auth = new AuthService(new JsonAccountStore(null), { real: false, sendCode: async () => {} }, { showDevCode: false });
    expect(await auth.requestCode('d@test.com', 'signup', 'ip')).toMatchObject({ ok: false });
    const dev = new AuthService(new JsonAccountStore(null), { real: false, sendCode: async () => {} }, { showDevCode: true });
    const r = await dev.requestCode('d@test.com', 'signup', 'ip');
    expect(r.ok && /^[0-9]{6}$/.test(r.devCode ?? '')).toBe(true);
  });

  it('랜덤 상자: 코인이 모자라면 못 열고, 열면 스킨을 얻고, 중복이면 코인을 일부 돌려받는다', async () => {
    const rolls: number[] = [];
    const { auth, signup } = setup({ random: () => rolls.shift()! });
    const r = await signup();
    if (!r.ok) throw new Error(r.error);
    const acc = auth.accountFor(r.token)!;
    expect(r.profile).toMatchObject({ coins: 0, skins: ['basic'], skin: 'basic' });
    expect(auth.openBox(r.token, 300)).toMatchObject({ ok: false });
    expect(auth.openBox('f'.repeat(64), 300)).toMatchObject({ ok: false, error: '로그인이 필요합니다' });
    auth.grantCoins(acc.id, 700);
    expect(auth.openBox(r.token, 10)).toMatchObject({ ok: false, error: expect.stringContaining('값이 바뀌었습니다') });
    expect(acc.coins).toBe(700);
    rolls.push(0, 0); // 일반 등급의 첫 스킨
    const first = auth.openBox(r.token, 300);
    if (!first.ok) throw new Error(first.error);
    expect(first).toMatchObject({ duplicate: false, refund: 0, profile: { coins: 400, skins: ['basic', first.skin], skin: 'basic' } });
    rolls.push(0, 0);
    expect(auth.openBox(r.token, 300)).toMatchObject({ ok: true, skin: first.skin, duplicate: true, refund: 100, profile: { coins: 200, skins: ['basic', first.skin] } });
    expect(auth.openBox(r.token, 300)).toMatchObject({ ok: false, error: expect.stringContaining('100 더 필요') });
    expect(auth.equipSkin(r.token, 'ghillie')).toMatchObject({ ok: false });
    expect(auth.equipSkin(r.token, first.skin)).toMatchObject({ ok: true, profile: { skin: first.skin } });
  });

  it('캐릭터 고르기 (RC-173): 없는 id·로그인 안 함은 거절, 빈 값이면 자동으로 되돌린다', async () => {
    const { auth, signup } = setup();
    const r = await signup();
    if (!r.ok) throw new Error(r.error);
    expect(auth.chooseCharacter('f'.repeat(64), 'm1')).toMatchObject({ ok: false, error: '로그인이 필요합니다' });
    for (const bad of ['nope', 'toString', '__proto__', 'M1']) expect(auth.chooseCharacter(r.token, bad), bad).toMatchObject({ ok: false });
    expect(auth.chooseCharacter(r.token, 'f3')).toMatchObject({ ok: true, profile: { character: 'f3', skin: 'basic' } });
    expect(auth.chooseCharacter(r.token, '')).toMatchObject({ ok: true, profile: { character: '' } });
    // 목록에서 없어진 id 가 저장돼 있으면 안 고른 것으로
    const acc = auth.accountFor(r.token)!;
    acc.character = 'gone';
    expect(chosenCharacter(acc)).toBe('');
  });

  it('랜덤 상자: 다 모으면 더 못 연다 (코인만 쓰지 않게)', async () => {
    const { auth, signup } = setup();
    const r = await signup();
    if (!r.ok) throw new Error(r.error);
    const acc = auth.accountFor(r.token)!;
    auth.grantCoins(acc.id, 1_000_000);
    let n = 0;
    while (n < 3000 && auth.openBox(r.token, 300).ok) n++;
    expect(acc.skins).toHaveLength(10);
    const left = acc.coins;
    expect(auth.openBox(r.token, 300)).toMatchObject({ ok: false, error: '상자에서 나오는 스킨을 모두 모았습니다' });
    expect(acc.coins).toBe(left);
  });
});


describe('회원 기록·관리자 (RC-040)', () => {
  const rec = (placement: number, kills: number) => ({ at: 5, placement, players: 100, kills, damage: kills * 90, survivedSec: 300, coins: 20 });

  it('경기 기록이 쌓이고(최근 20판) 프로필에도 나온다', async () => {
    const { auth, signup } = setup();
    const r = await signup();
    if (!r.ok) throw new Error(r.error);
    const id = auth.listUsers()[0]!.id;
    auth.recordMatch(id, rec(5, 2));
    auth.recordMatch(id, rec(1, 4));
    for (let i = 0; i < 25; i++) auth.recordMatch(id, rec(50, 0));
    const u = auth.userDetail(id)!;
    expect(u.stats).toMatchObject({ games: 27, wins: 1, top10: 2, kills: 6, bestPlacement: 1, coinsEarned: 540 });
    expect(u.recent).toHaveLength(20);
    const me = auth.accountFor(r.token)!;
    expect(me.stats.games).toBe(27);
  });

  it('관리자 목록에는 비밀번호(해시)가 없다', async () => {
    const { auth, signup } = setup();
    await signup();
    const text = JSON.stringify([auth.listUsers(), auth.userDetail(auth.listUsers()[0]!.id)]);
    expect(text).not.toContain('scrypt');
    expect(text).not.toContain('passHash');
  });

  it('관리자 초기화: 옛 비밀번호 로그인 불가·로그아웃, 링크로 새 비밀번호를 정하면 다시 로그인', async () => {
    const { auth, signup, tick } = setup();
    const r = await signup();
    if (!r.ok) throw new Error(r.error);
    const id = auth.listUsers()[0]!.id;
    const out = await auth.adminResetPassword(id, 'https://game.test/');
    if (!out.ok) throw new Error(out.error);
    // 테스트 메일러는 sendResetLink 가 없어 링크를 돌려준다
    expect(out.mailed).toBe(false);
    expect(out.link).toMatch(/^https:\/\/game\.test\/\?reset=[0-9a-f]{64}$/);
    expect(auth.accountFor(r.token)).toBeUndefined();
    const fail = await auth.login('player1', 'pass1234', '9.9.9.9');
    expect(fail.ok).toBe(false);
    if (!fail.ok) expect(fail.error).toContain('초기화');
    expect(auth.listUsers()[0]!.pwReset).toBe(true);
    const ticket = out.link!.split('reset=')[1]!;
    expect((await auth.resetPassword(ticket, 'newpass99')).ok).toBe(true);
    expect((await auth.login('player1', 'newpass99', '9.9.9.9')).ok).toBe(true);
    expect(auth.listUsers()[0]!.pwReset).toBe(false);
    // 한 번 쓴 링크는 다시 못 쓴다
    expect((await auth.resetPassword(ticket, 'another11')).ok).toBe(false);
    // 다시 초기화한 링크는 24시간 뒤 만료
    const again = await auth.adminResetPassword(id, 'https://game.test');
    if (!again.ok) throw new Error(again.error);
    tick(25 * 3600);
    expect((await auth.resetPassword(again.link!.split('reset=')[1]!, 'late1234')).ok).toBe(false);
  });

  it('메일 서비스가 있으면 링크를 메일로 보내고 관리자에게는 보여 주지 않는다', async () => {
    let sent = '';
    const mailer: Mailer = { real: true, sendCode: async () => {}, sendResetLink: async (_to, link) => void (sent = link) };
    const auth = new AuthService(new JsonAccountStore(null), mailer, { showDevCode: false });
    const store = (auth as unknown as { store: JsonAccountStore }).store;
    store.create({ email: 'b@test.com', loginId: 'bbbb', nickname: '비', passHash: 'x', createdAt: 0, coins: 0, skins: [], skin: '' });
    const out = await auth.adminResetPassword(1, 'https://g.test');
    if (!out.ok) throw new Error(out.error);
    expect(out.mailed).toBe(true);
    expect(out.link).toBeUndefined();
    expect(sent).toContain('?reset=');
  });

  it('옛 계정 파일(기록 필드 없음)도 읽힌다', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const file = join(mkdtempSync(join(tmpdir(), 'acc-')), 'a.json');
    writeFileSync(file, JSON.stringify({ accounts: [{ id: 1, email: 'o@t.com', loginId: 'oldy', nickname: '옛', passHash: 'x', createdAt: 0 }], sessions: [] }));
    const s = new JsonAccountStore(file);
    expect(s.byId(1)!.stats.games).toBe(0);
    expect(s.byId(1)!.recent).toEqual([]);
  });
});
