// RC-046: 메일 발송 API — 실제로 보내지 않고 fetch 를 가로채 요청 모양만 확인
import { describe, expect, it } from 'vitest';
import { ApiMailer, ConsoleMailer, mailerFromEnv } from '../../server/auth/mailer.ts';
import { AuthService } from '../../server/auth/service.ts';
import { JsonAccountStore } from '../../server/auth/store.ts';

function fakeFetch(status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(status === 200 ? '{}' : '{"message":"bad key"}', { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('ApiMailer (RC-046)', () => {
  it('Brevo: api-key 헤더와 sender·to·인증번호', async () => {
    const { f, calls } = fakeFetch();
    await new ApiMailer({ provider: 'brevo', apiKey: 'k1', from: 'me@example.com', fetch: f }).sendCode('u@example.com', 'signup', '123456');
    expect(calls[0]!.url).toBe('https://api.brevo.com/v3/smtp/email');
    expect((calls[0]!.init.headers as Record<string, string>)['api-key']).toBe('k1');
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.sender.email).toBe('me@example.com');
    expect(body.to).toEqual([{ email: 'u@example.com' }]);
    expect(body.subject).toContain('123456');
    expect(body.textContent).toContain('회원가입');
  });

  it('Resend: Bearer 헤더, 실패하면 예외', async () => {
    const ok = fakeFetch();
    await new ApiMailer({ provider: 'resend', apiKey: 'k2', from: 'me@example.com', fetch: ok.f }).sendResetLink('u@example.com', 'https://x/?reset=t');
    expect(ok.calls[0]!.url).toBe('https://api.resend.com/emails');
    expect((ok.calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer k2');
    expect(JSON.parse(String(ok.calls[0]!.init.body)).text).toContain('https://x/?reset=t');
    const bad = fakeFetch(401);
    await expect(new ApiMailer({ provider: 'resend', apiKey: 'x', from: 'me@example.com', fetch: bad.f }).sendCode('u@example.com', 'find-id', '000000')).rejects.toThrow(/401/);
  });

  it('환경변수가 다 있어야 실제 메일', () => {
    expect(mailerFromEnv({})).toBeInstanceOf(ConsoleMailer);
    expect(mailerFromEnv({ MAIL_PROVIDER: 'brevo', MAIL_API_KEY: 'k' })).toBeInstanceOf(ConsoleMailer);
    expect(mailerFromEnv({ MAIL_PROVIDER: 'brevo', MAIL_API_KEY: 'k', MAIL_FROM: 'a@b.co' }).real).toBe(true);
  });

  it('보내기에 실패하면 가입 인증번호 요청이 오류를 돌려주고 바로 다시 받을 수 있다', async () => {
    const bad = fakeFetch(500);
    const auth = new AuthService(new JsonAccountStore(null), new ApiMailer({ provider: 'brevo', apiKey: 'k', from: 'a@b.co', fetch: bad.f }), { showDevCode: false });
    const r = await auth.requestCode('new@example.com', 'signup', '1.1.1.1');
    expect(r.ok).toBe(false);
    const ok = fakeFetch();
    (auth as unknown as { mailer: ApiMailer }).mailer = new ApiMailer({ provider: 'brevo', apiKey: 'k', from: 'a@b.co', fetch: ok.f });
    expect((await auth.requestCode('new@example.com', 'signup', '1.1.1.1')).ok).toBe(true);
  });
});
