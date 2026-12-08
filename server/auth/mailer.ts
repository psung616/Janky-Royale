/**
 * 인증번호 메일 보내기. 지금은 실제 메일 서비스가 없어 서버 콘솔에 찍기만 한다(ConsoleMailer).
 * 메일 서비스(SMTP·메일 발송 API)를 정하면 Mailer 를 구현한 판을 하나 더 만들어 index.ts 에서 바꿔 끼운다.
 */
import type { CodePurpose } from '../../src/core/account.ts';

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
