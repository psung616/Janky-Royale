import { describe, expect, it } from 'vitest';
import type { CodePurpose } from '../../src/core/account.ts';
import type { Mailer } from '../../server/auth/mailer.ts';
import { AuthService } from '../../server/auth/service.ts';
import { JsonAccountStore } from '../../server/auth/store.ts';

/** 보낸 인증번호를 기억하는 가짜 메일 */
class FakeMailer implements Mailer {
  readonly real = true;
  last = new Map<string, string>();
  async sendCode(to: string, purpose: CodePurpose, code: string): Promise<void> {
    this.last.set(`${purpose}:${to}`, code);
  }
}

function setup() {
  let now = 1_000_000;
  const mail = new FakeMailer();
  const auth = new AuthService(new JsonAccountStore(null), mail, { showDevCode: false, now: () => now });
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
    expect(r.profile).toEqual({ loginId: 'player1', email: 'a@test.com', nickname: '용사', coins: 0, skins: ['basic', 'female'], skin: 'basic' });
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

  it('상점: 코인이 모자라면 못 사고, 사면 코인이 빠지며, 가진 스킨만 장착할 수 있다', async () => {
    const { auth, signup } = setup();
    const r = await signup();
    if (!r.ok) throw new Error(r.error);
    const acc = auth.accountFor(r.token)!;
    expect(r.profile).toMatchObject({ coins: 0, skins: ['basic', 'female'], skin: 'basic' });
    expect(auth.buySkin(r.token, 'hoodie')).toMatchObject({ ok: false });
    expect(auth.equipSkin(r.token, 'hoodie')).toMatchObject({ ok: false });
    expect(auth.grantCoins(acc.id, 200)).toBe(200);
    const b = auth.buySkin(r.token, 'hoodie');
    expect(b).toMatchObject({ ok: true, profile: { coins: 50, skins: ['basic', 'female', 'hoodie'] } });
    expect(auth.buySkin(r.token, 'hoodie')).toMatchObject({ ok: false, error: '이미 가진 스킨입니다' });
    expect(auth.buySkin(r.token, 'nope')).toMatchObject({ ok: false });
    expect(auth.equipSkin(r.token, 'hoodie')).toMatchObject({ ok: true, profile: { skin: 'hoodie' } });
    expect(auth.buySkin('f'.repeat(64), 'shirt')).toMatchObject({ ok: false, error: '로그인이 필요합니다' });
  });
});

