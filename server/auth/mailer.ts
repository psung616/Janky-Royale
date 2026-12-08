/**
 * 인증번호·재설정 링크 메일 보내기.
 * - ApiMailer: 메일 발송 API(Brevo·Resend, RC-046). 환경변수가 다 있으면 mailerFromEnv 가 고른다
 * - ConsoleMailer: 서버 콘솔에 찍기만 (개발용 — 화면에 인증번호를 보여 준다)
 */
import type { CodePurpose } from '../../src/core/account.ts';
import { GAME_TITLE } from '../../src/branding.ts';

export interface Mailer {
  /** 실제로 사람에게 메일이 가는가 (false 면 개발용: 화면에 인증번호를 보여 준다) */
  readonly real: boolean;
  sendCode(to: string, purpose: CodePurpose, code: string): Promise<void>;
  /** 관리자가 비밀번호를 초기화했을 때 재설정 링크 보내기 (RC-040). 없으면 관리자 화면에 링크를 보여 준다 */
  sendResetLink?(to: string, link: string): Promise<void>;
}

export const PURPOSE_TEXT: Record<CodePurpose, string> = {
  signup: '회원가입',
  'find-id': '아이디 찾기',
  'reset-pw': '비밀번호 재설정',
};

export class ConsoleMailer implements Mailer {
  readonly real = false;
  async sendCode(to: string, purpose: CodePurpose, code: string): Promise<void> {
    console.log(`[mail] (실제 발송 없음) ${to} 에게 ${PURPOSE_TEXT[purpose]} 인증번호 ${code}`);
  }
}

/** 메일 발송 API (RC-046, D-021). 새 의존성 없이 Node 의 fetch 로 보낸다 */
export type MailProvider = 'brevo' | 'resend';
export interface ApiMailerOptions {
  provider: MailProvider;
  apiKey: string;
  /** 보내는 주소 (서비스에서 인증한 주소) */
  from: string;
  /** 보내는 사람 이름 (받은편지함에 보이는 이름) */
  fromName?: string;
  fetch?: typeof fetch;
}

const CODE_MINUTES = 10;

export class ApiMailer implements Mailer {
  readonly real = true;
  private readonly o: ApiMailerOptions;
  constructor(o: ApiMailerOptions) {
    this.o = o;
  }

  async sendCode(to: string, purpose: CodePurpose, code: string): Promise<void> {
    const what = PURPOSE_TEXT[purpose];
    await this.send(to, `[${GAME_TITLE}] ${what} 인증번호 ${code}`,
      `${GAME_TITLE} ${what} 인증번호는 ${code} 입니다.\n${CODE_MINUTES}분 안에 입력하세요.\n직접 요청하지 않았다면 이 메일은 무시하세요.`);
  }

  async sendResetLink(to: string, link: string): Promise<void> {
    await this.send(to, `[${GAME_TITLE}] 비밀번호 재설정`,
      `관리자가 비밀번호를 초기화했습니다. 아래 링크에서 새 비밀번호를 정하세요.\n${link}\n링크는 한 번만 쓸 수 있습니다.`);
  }

  private async send(to: string, subject: string, text: string): Promise<void> {
    const f = this.o.fetch ?? fetch;
    const name = this.o.fromName ?? GAME_TITLE;
    const html = `<div style="font-family:sans-serif;font-size:15px;line-height:1.6">${escapeHtml(text).replace(/\n/g, '<br>')}</div>`;
    const req: [string, RequestInit] =
      this.o.provider === 'brevo'
        ? ['https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: { 'api-key': this.o.apiKey, 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ sender: { name, email: this.o.from }, to: [{ email: to }], subject, textContent: text, htmlContent: html }),
          }]
        : ['https://api.resend.com/emails', {
            method: 'POST',
            headers: { authorization: `Bearer ${this.o.apiKey}`, 'content-type': 'application/json' },
            body: JSON.stringify({ from: `${name} <${this.o.from}>`, to: [to], subject, text, html }),
          }];
    const res = await f(req[0], { ...req[1], signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`메일 발송 실패 (${this.o.provider} ${res.status}) ${body}`);
    }
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 환경변수로 고른다: MAIL_PROVIDER(brevo|resend) + MAIL_API_KEY + MAIL_FROM [+ MAIL_FROM_NAME]. 하나라도 없으면 ConsoleMailer */
export function mailerFromEnv(env: Record<string, string | undefined>): Mailer {
  const provider = env.MAIL_PROVIDER?.trim().toLowerCase();
  const apiKey = env.MAIL_API_KEY?.trim();
  const from = env.MAIL_FROM?.trim();
  if ((provider === 'brevo' || provider === 'resend') && apiKey && from) {
    console.log(`[mail] ${provider} 로 메일 발송 (보내는 주소 ${from})`);
    return new ApiMailer({ provider, apiKey, from, ...(env.MAIL_FROM_NAME?.trim() ? { fromName: env.MAIL_FROM_NAME.trim() } : {}) });
  }
  if (provider || apiKey || from) console.warn('[mail] MAIL_PROVIDER(brevo|resend)·MAIL_API_KEY·MAIL_FROM 이 다 있어야 메일을 보낸다 — 지금은 콘솔에만 찍음');
  return new ConsoleMailer();
}
