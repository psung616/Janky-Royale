/**
 * 관리자 로그인 (회원 계정과 완전히 별개, RC-037·D-017).
 * 계정은 환경변수 하나뿐: ADMIN_ID + ADMIN_PASSWORD (Render 대시보드 → Environment 에 사람이 넣는다).
 * - 배포(NODE_ENV=production)에서 환경변수가 없으면 임시 계정 admin (RC-075, 사용자 지시 2026-12-10 — 비밀번호는 sha256 만 코드에, 화면에 경고)
 * - 개발 중엔 환경변수가 없으면 admin / admin1234 (서버 콘솔에 안내)
 * - 같은 IP 에서 10분에 5번 틀리면 15분 잠금. 토큰은 메모리에만(서버 재시작 = 다시 로그인), 8시간
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const ADMIN_TOKEN_HOURS = 8;
const FAIL_WINDOW_MS = 10 * 60_000;
const FAIL_LIMIT = 5;
const LOCK_MS = 15 * 60_000;

export interface AdminCredentials {
  id: string;
  /** 비밀번호 원문(환경변수·개발 기본) 또는 passwordSha256 중 하나 */
  password?: string;
  /** 비밀번호 sha256(16진) — 저장소에 원문을 두지 않는 임시 계정용 */
  passwordSha256?: string;
  /** 개발용 기본 계정인가 (화면에 경고) */
  devDefault: boolean;
  /** 배포 임시 계정인가 (화면에 경고, RC-075) */
  temporary?: boolean;
}

/** 배포에 ADMIN_ID·ADMIN_PASSWORD 가 없을 때 쓰는 임시 관리자 (RC-075). 비밀번호는 대화로 전달 — 원문을 저장소에 쓰지 않는다 */
export const TEMP_ADMIN: AdminCredentials = {
  id: 'admin',
  passwordSha256: '0ffe1abd1a08215353c233d6e009613e95eec4253832a761af28ff37ac5a150c',
  devDefault: false,
  temporary: true,
};

export function adminCredentialsFromEnv(env: NodeJS.ProcessEnv = process.env): AdminCredentials | null {
  const id = env.ADMIN_ID?.trim();
  const password = env.ADMIN_PASSWORD;
  if (id && password) {
    if (password.length < 10) {
      console.warn('[admin] ADMIN_PASSWORD 가 10자보다 짧아 어드민을 막았습니다');
      return null;
    }
    return { id, password, devDefault: false };
  }
  if (env.NODE_ENV === 'production') {
    console.warn('[admin] ADMIN_ID·ADMIN_PASSWORD 가 없어 임시 관리자 계정(admin)을 씁니다 — Render 환경변수로 바꾸세요');
    return TEMP_ADMIN;
  }
  return { id: 'admin', password: 'admin1234', devDefault: true };
}

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
const samePassword = (pw: string, c: AdminCredentials) =>
  c.passwordSha256 !== undefined
    ? timingSafeEqual(digest(pw), Buffer.from(c.passwordSha256.padEnd(64, '0').slice(0, 64), 'hex'))
    : timingSafeEqual(digest(pw), digest(c.password ?? randomBytes(16).toString('hex')));

export class AdminAuth {
  private readonly cred: AdminCredentials | null;
  private readonly tokens = new Map<string, number>();
  private readonly fails = new Map<string, { n: number; first: number; lockedUntil: number }>();
  private readonly now: () => number;

  constructor(cred: AdminCredentials | null, now: () => number = Date.now) {
    this.cred = cred;
    this.now = now;
  }

  get enabled(): boolean {
    return this.cred !== null;
  }

  get devDefault(): boolean {
    return this.cred?.devDefault ?? false;
  }

  get temporary(): boolean {
    return this.cred?.temporary ?? false;
  }

  login(id: string, password: string, ip: string): { ok: true; token: string; expiresAt: number } | { ok: false; error: string } {
    if (!this.cred) return { ok: false, error: '관리자 계정이 설정되지 않았습니다 (서버 환경변수 ADMIN_ID·ADMIN_PASSWORD)' };
    const t = this.now();
    const f = this.fails.get(ip);
    if (f && f.lockedUntil > t) return { ok: false, error: `로그인을 너무 많이 틀렸습니다. ${Math.ceil((f.lockedUntil - t) / 60_000)}분 뒤에 다시 하세요` };
    // 둘 다 비교해 어느 쪽이 틀렸는지 시간으로 드러나지 않게 한다
    const okId = same(id, this.cred.id);
    const okPw = samePassword(password, this.cred);
    if (!(okId && okPw)) {
      const cur = f && t - f.first < FAIL_WINDOW_MS ? f : { n: 0, first: t, lockedUntil: 0 };
      cur.n++;
      if (cur.n >= FAIL_LIMIT) cur.lockedUntil = t + LOCK_MS;
      this.fails.set(ip, cur);
      return { ok: false, error: '아이디 또는 비밀번호가 틀렸습니다' };
    }
    this.fails.delete(ip);
    const token = randomBytes(32).toString('hex');
    const expiresAt = t + ADMIN_TOKEN_HOURS * 3600_000;
    this.tokens.set(token, expiresAt);
    return { ok: true, token, expiresAt };
  }

  check(token: string): boolean {
    const exp = this.tokens.get(token);
    if (exp === undefined) return false;
    if (exp < this.now()) {
      this.tokens.delete(token);
      return false;
    }
    return true;
  }

  logout(token: string): void {
    this.tokens.delete(token);
  }
}
