/**
 * 회원 기능: 이메일 인증번호 → 가입, 로그인(아이디 또는 이메일), 아이디 찾기·비밀번호 재설정(메일 인증).
 * 저장소(AccountStore)·메일(Mailer)은 바꿔 끼울 수 있다. 인증번호·인증표·실패 횟수는 메모리에만 둔다
 * (서버를 다시 켜면 진행 중이던 인증은 처음부터 다시).
 */
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {
  CODE_LENGTH,
  CODE_RESEND_SEC,
  CODE_TTL_SEC,
  checkCode,
  checkEmail,
  checkLoginId,
  checkNickname,
  checkPassword,
  cleanNickname,
  normalizeEmail,
  type AccountProfile,
  type AccountStats,
  type CodePurpose,
  type MatchRecord,
} from '../../src/core/account.ts';
import { characterOf } from '../../src/core/characters.ts';
import { DATA, type EconomyConfig } from '../../src/core/data.ts';
import { boxOdds, boxRefund, drawBox } from '../../src/core/economy.ts';
import type { Mailer } from './mailer.ts';
import type { Account, AccountStore, MatchInfo, MatchResultRow, StoreInfo } from './store.ts';

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

/** 인증번호 틀릴 수 있는 횟수, 인증 뒤 가입·재설정까지 주는 시간 */
const CODE_MAX_TRIES = 5;
const TICKET_TTL_MS = 15 * 60_000;
/** 관리자가 만든 비밀번호 재설정 링크의 유효 시간 (RC-040) */
const ADMIN_RESET_TTL_MS = 24 * 3600_000;
/** 로그인 유지 기간 */
const SESSION_TTL_MS = 30 * 24 * 3600_000;
/** 한 IP 가 10분에 받을 수 있는 인증번호 수 */
const IP_CODE_LIMIT = 10;
const IP_WINDOW_MS = 10 * 60_000;
/** 로그인 실패: 계정당 10번이면 15분 잠금, IP 당 30번 */
const LOGIN_FAIL_LIMIT = 10;
const LOGIN_IP_FAIL_LIMIT = 30;
const LOGIN_LOCK_MS = 15 * 60_000;

export type AuthResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

interface PendingCode {
  hash: string;
  expires: number;
  sentAt: number;
  tries: number;
}

interface Ticket {
  email: string;
  purpose: CodePurpose;
  expires: number;
}

/** 시간 창 안의 횟수 세기 */
class Counter {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs: number;
  constructor(windowMs: number) {
    this.windowMs = windowMs;
  }
  count(key: string, now: number): number {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list.length;
  }
  add(key: string, now: number): void {
    const list = this.hits.get(key) ?? [];
    list.push(now);
    this.hits.set(key, list);
  }
  clear(key: string): void {
    this.hits.delete(key);
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function sameHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const h = await scryptAsync(pw, salt, 32);
  return `scrypt$${salt.toString('hex')}$${h.toString('hex')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [kind, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const h = await scryptAsync(pw, Buffer.from(salt, 'hex'), 32);
  return sameHex(h.toString('hex'), hash);
}

/** 없는 계정으로 로그인할 때도 시간이 비슷하게 걸리도록 쓰는 가짜 해시 */
const DUMMY_HASH = `scrypt$${'00'.repeat(16)}$${'00'.repeat(32)}`;

/** 가진 스킨 (모두 기본 스킨으로 시작 — 기본은 항상 포함, 목록에서 빠진 스킨은 뺀다) */
export function ownedSkins(a: Account, eco: EconomyConfig = DATA.economy): string[] {
  return [eco.defaultSkin, ...a.skins.filter((s) => s !== eco.defaultSkin && eco.skins[s])];
}

/** 장착 스킨 (없거나 못 쓰는 스킨이면 기본) */
export function equippedSkin(a: Account, eco: EconomyConfig = DATA.economy): string {
  return ownedSkins(a, eco).includes(a.skin) ? a.skin : eco.defaultSkin;
}

/** 고른 캐릭터 ('' = 안 고름, 없어진 id 도 안 고른 것으로) */
export const chosenCharacter = (a: Account): string => (characterOf(a.character) ? a.character : '');

export const profileOf = (a: Account): AccountProfile => ({ loginId: a.loginId, email: a.email, nickname: a.nickname, coins: a.coins, skins: ownedSkins(a), skin: equippedSkin(a), character: chosenCharacter(a), stats: a.stats });

/** 관리자 화면용 회원 요약 — 비밀번호(해시 포함)는 절대 넣지 않는다 */
export interface UserSummary {
  id: number;
  loginId: string;
  nickname: string;
  email: string;
  createdAt: number;
  lastLoginAt: number;
  coins: number;
  skins: number;
  stats: AccountStats;
  /** 관리자가 비밀번호를 초기화해 아직 새로 정하지 않음 */
  pwReset: boolean;
  pwResetAt: number;
  sessions: number;
}

export interface UserDetail extends UserSummary {
  skin: string;
  recent: MatchRecord[];
}

export interface AuthOptions {
  /** 실제 메일이 없을 때 인증번호를 응답에 실어 화면에 보여 줄지 (개발용. 배포에서는 false) */
  showDevCode: boolean;
  /** 0 이상 1 미만 난수 (랜덤 상자 — 테스트에서 바꿈) */
  random?: () => number;
  /** 지금 경제 설정 (어드민이 바꾼 가입 코인 등). 스킨 목록·가격은 화면과 맞춰야 해서 배포된 값(DATA) 그대로 */
  economy?: () => EconomyConfig;
  now?: () => number;
}

export class AuthService {
  private readonly store: AccountStore;
  private readonly mailer: Mailer;
  private readonly showDevCode: boolean;
  private readonly random: () => number;
  private readonly economy: () => EconomyConfig;
  private readonly now: () => number;
  private readonly codes = new Map<string, PendingCode>();
  private readonly tickets = new Map<string, Ticket>();
  private readonly ipCodes = new Counter(IP_WINDOW_MS);
  private readonly loginFails = new Counter(LOGIN_LOCK_MS);

  constructor(store: AccountStore, mailer: Mailer, opts: AuthOptions) {
    this.store = store;
    this.mailer = mailer;
    this.showDevCode = opts.showDevCode;
    this.random = opts.random ?? (() => randomInt(2 ** 40) / 2 ** 40);
    this.economy = opts.economy ?? (() => DATA.economy);
    this.now = opts.now ?? Date.now;
  }

  /** 인증번호 보내기. 아이디·비밀번호 찾기는 가입 안 된 이메일이어도 같은 응답(누가 가입했는지 알아낼 수 없게) */
  async requestCode(emailRaw: string, purpose: CodePurpose, ip: string): Promise<AuthResult<{ resendSec: number; devCode?: string }>> {
    const bad = checkEmail(emailRaw);
    if (bad) return { ok: false, error: bad };
    const email = normalizeEmail(emailRaw);
    const now = this.now();
    if (!this.mailer.real && !this.showDevCode) return { ok: false, error: '메일 발송이 아직 설정되지 않았습니다. 관리자에게 문의하세요' };
    const exists = !!this.store.byEmail(email);
    if (purpose === 'signup' && exists) return { ok: false, error: '이미 가입된 이메일입니다. 아이디·비밀번호 찾기를 이용하세요' };
    const key = `${purpose}:${email}`;
    const prev = this.codes.get(key);
    if (prev && now - prev.sentAt < CODE_RESEND_SEC * 1000) {
      return { ok: false, error: `잠시 후 다시 받을 수 있습니다 (${Math.ceil(CODE_RESEND_SEC - (now - prev.sentAt) / 1000)}초)` };
    }
    if (this.ipCodes.count(ip, now) >= IP_CODE_LIMIT) return { ok: false, error: '인증번호를 너무 많이 요청했습니다. 10분 뒤에 다시 시도하세요' };
    this.ipCodes.add(ip, now);
    if (purpose !== 'signup' && !exists) {
      // 보낸 척만 한다 (어떤 번호를 넣어도 '맞지 않습니다'). 대기 시간·응답을 똑같게
      this.codes.set(key, { hash: '', expires: now + CODE_TTL_SEC * 1000, sentAt: now, tries: 0 });
      return { ok: true, resendSec: CODE_RESEND_SEC };
    }
    const code = String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
    this.codes.set(key, { hash: sha256(code), expires: now + CODE_TTL_SEC * 1000, sentAt: now, tries: 0 });
    try {
      await this.mailer.sendCode(email, purpose, code);
    } catch (e) {
      // 못 보냈으면 번호를 지워 바로 다시 받을 수 있게 (횟수 제한은 그대로)
      this.codes.delete(key);
      console.warn(`[mail] ${e instanceof Error ? e.message : String(e)}`);
      return { ok: false, error: '메일을 보내지 못했습니다. 잠시 후 다시 시도하세요' };
    }
    return { ok: true, resendSec: CODE_RESEND_SEC, ...(!this.mailer.real && this.showDevCode ? { devCode: code } : {}) };
  }

  /** 인증번호 확인 → 인증표(ticket). 아이디 찾기는 여기서 아이디를 바로 알려 준다 */
  verifyCode(emailRaw: string, purpose: CodePurpose, codeRaw: string): AuthResult<{ ticket: string; loginId?: string }> {
    const bad = checkCode(codeRaw);
    if (bad) return { ok: false, error: bad };
    const email = normalizeEmail(emailRaw);
    const key = `${purpose}:${email}`;
    const p = this.codes.get(key);
    const now = this.now();
    if (!p || p.expires < now) {
      this.codes.delete(key);
      return { ok: false, error: '인증번호가 만료됐습니다. 다시 받으세요' };
    }
    if (p.tries >= CODE_MAX_TRIES) {
      this.codes.delete(key);
      return { ok: false, error: '인증번호를 여러 번 틀렸습니다. 다시 받으세요' };
    }
    if (!sameHex(sha256(codeRaw.trim()), p.hash)) {
      p.tries++;
      const left = CODE_MAX_TRIES - p.tries;
      if (left <= 0) this.codes.delete(key);
      return { ok: false, error: left > 0 ? `인증번호가 맞지 않습니다 (${left}번 남음)` : '인증번호를 여러 번 틀렸습니다. 다시 받으세요' };
    }
    this.codes.delete(key);
    if (purpose === 'find-id') {
      const a = this.store.byEmail(email);
      if (!a) return { ok: false, error: '가입된 계정이 없습니다' };
      return { ok: true, ticket: '', loginId: a.loginId };
    }
    const ticket = randomBytes(24).toString('hex');
    this.tickets.set(ticket, { email, purpose, expires: now + TICKET_TTL_MS });
    return { ok: true, ticket };
  }

  private takeTicket(ticket: string, purpose: CodePurpose): Ticket | null {
    const t = this.tickets.get(ticket);
    if (!t || t.purpose !== purpose || t.expires < this.now()) return null;
    return t;
  }

  async signup(ticket: string, loginIdRaw: string, password: string, nicknameRaw: string): Promise<AuthResult<{ token: string; profile: AccountProfile }>> {
    const t = this.takeTicket(ticket, 'signup');
    if (!t) return { ok: false, error: '이메일 인증이 만료됐습니다. 처음부터 다시 해 주세요' };
    const loginId = loginIdRaw.trim();
    const nickname = cleanNickname(nicknameRaw);
    const bad = checkLoginId(loginId) ?? checkPassword(password) ?? checkNickname(nickname);
    if (bad) return { ok: false, error: bad };
    if (this.store.byEmail(t.email)) return { ok: false, error: '이미 가입된 이메일입니다' };
    if (this.store.byLoginId(loginId)) return { ok: false, error: '이미 쓰는 아이디입니다' };
    if (this.store.byNickname(nickname)) return { ok: false, error: '이미 쓰는 닉네임입니다' };
    const passHash = await hashPassword(password);
    // 해시를 계산하는 사이 같은 인증표로 두 번 가입하지 못하게 다시 확인
    if (!this.tickets.delete(ticket) || this.store.byEmail(t.email) || this.store.byLoginId(loginId)) return { ok: false, error: '이미 처리된 요청입니다' };
    const a = this.store.create({ email: t.email, loginId, nickname, passHash, createdAt: this.now(), coins: this.economy().signupCoins, skins: [], skin: DATA.economy.defaultSkin });
    console.log(`[auth] 가입: ${a.loginId} (${a.nickname})`);
    this.store.touchLogin(a.id, this.now()); // 가입하면 바로 로그인 상태
    return { ok: true, token: this.newSession(a), profile: profileOf(a) };
  }

  async resetPassword(ticket: string, password: string): Promise<AuthResult> {
    // 메일 인증으로 받은 표(메모리) 또는 관리자가 만든 재설정 링크의 표(계정에 해시)
    const t = this.takeTicket(ticket, 'reset-pw');
    const viaAdmin = t ? undefined : /^[0-9a-f]{64}$/.test(ticket) ? this.store.byResetHash(sha256(ticket), this.now()) : undefined;
    if (!t && !viaAdmin) return { ok: false, error: '재설정 링크(이메일 인증)가 만료됐습니다. 처음부터 다시 해 주세요' };
    const bad = checkPassword(password);
    if (bad) return { ok: false, error: bad };
    const a = viaAdmin ?? this.store.byEmail(t!.email);
    if (!a) return { ok: false, error: '가입된 계정이 없습니다' };
    const passHash = await hashPassword(password);
    if (t && !this.tickets.delete(ticket)) return { ok: false, error: '이미 처리된 요청입니다' };
    this.store.setPassword(a.id, passHash);
    this.store.removeSessionsOf(a.id); // 다른 기기의 로그인은 끊는다
    this.loginFails.clear(`acc:${a.id}`);
    console.log(`[auth] 비밀번호 재설정: ${a.loginId}`);
    return { ok: true };
  }

  /** 로그인: 아이디 또는 이메일 + 비밀번호 */
  async login(idRaw: string, password: string, ip: string): Promise<AuthResult<{ token: string; profile: AccountProfile }>> {
    const id = idRaw.trim();
    const now = this.now();
    const a = id.includes('@') ? this.store.byEmail(normalizeEmail(id)) : this.store.byLoginId(id.toLowerCase());
    if (this.loginFails.count(`ip:${ip}`, now) >= LOGIN_IP_FAIL_LIMIT || (a && this.loginFails.count(`acc:${a.id}`, now) >= LOGIN_FAIL_LIMIT)) {
      return { ok: false, error: '로그인을 여러 번 실패했습니다. 15분 뒤에 다시 하거나 비밀번호를 재설정하세요' };
    }
    const good = await verifyPassword(password.slice(0, 64), a?.passHash ?? DUMMY_HASH);
    if (!a || !good) {
      this.loginFails.add(`ip:${ip}`, now);
      if (a) this.loginFails.add(`acc:${a.id}`, now);
      if (a && a.passHash === '') return { ok: false, error: '관리자가 비밀번호를 초기화했습니다. 받은 재설정 링크나 \'비밀번호 찾기\'로 새 비밀번호를 정하세요' };
      return { ok: false, error: '아이디(이메일) 또는 비밀번호가 맞지 않습니다' };
    }
    this.loginFails.clear(`acc:${a.id}`);
    this.store.touchLogin(a.id, now);
    return { ok: true, token: this.newSession(a), profile: profileOf(a) };
  }

  private newSession(a: Account): string {
    const token = randomBytes(32).toString('hex');
    this.store.addSession({ hash: sha256(token), accountId: a.id, expires: this.now() + SESSION_TTL_MS });
    return token;
  }

  /** 토큰 → 계정 (없거나 만료면 undefined). 게임 서버의 hello 에서도 쓴다 */
  accountFor(token: string | null | undefined): Account | undefined {
    if (!token || !/^[0-9a-f]{64}$/.test(token)) return undefined;
    const s = this.store.session(sha256(token));
    if (!s) return undefined;
    if (s.expires < this.now()) {
      this.store.removeSession(s.hash);
      return undefined;
    }
    return this.store.byId(s.accountId);
  }

  // ---- 상점 (RC-021) ----
  /**
   * 랜덤 상자 열기 (RC-171, D-025): 값·확률·결과 모두 서버가 정한다. 이미 가진 것이면 코인 일부를 돌려준다.
   * seenPrice = 화면에 보인 값 — 값이 바뀐 뒤 옛 화면에서 누르면 모르게 더 내지 않도록 거절만 한다.
   * 난수는 암호용(node:crypto) — 경기 규칙의 시드 난수와 무관
   */
  openBox(token: string, seenPrice: unknown): AuthResult<{ profile: AccountProfile; skin: string; duplicate: boolean; refund: number }> {
    const a = this.accountFor(token);
    if (!a) return { ok: false, error: '로그인이 필요합니다' };
    const eco = DATA.economy;
    const cur = eco.currency.name;
    const price = eco.box.price;
    if (seenPrice !== price) return { ok: false, error: '상자 값이 바뀌었습니다. 새로고침해 주세요' };
    const owned = ownedSkins(a);
    if (boxOdds(eco).every((r) => r.skins.every((id) => owned.includes(id)))) return { ok: false, error: '상자에서 나오는 스킨을 모두 모았습니다' };
    if (a.coins < price) return { ok: false, error: `${cur}이 모자랍니다 (${price - a.coins} 더 필요)` };
    const skin = drawBox(eco, this.random(), this.random());
    const refund = boxRefund(eco);
    const got = this.store.openBox(a.id, skin, price, refund);
    if (!got) return { ok: false, error: '상자를 열지 못했습니다' };
    console.log(`[shop] 상자: ${a.loginId} → ${eco.skins[skin]!.name}${got.duplicate ? ` (중복, ${refund} 돌려줌)` : ''}, 잔액 ${a.coins}`);
    return { ok: true, profile: profileOf(a), skin, duplicate: got.duplicate, refund: got.duplicate ? refund : 0 };
  }

  equipSkin(token: string, skinId: string): AuthResult<{ profile: AccountProfile }> {
    const a = this.accountFor(token);
    if (!a) return { ok: false, error: '로그인이 필요합니다' };
    if (!ownedSkins(a).includes(skinId)) return { ok: false, error: '가지고 있지 않은 스킨입니다' };
    this.store.setSkin(a.id, skinId);
    return { ok: true, profile: profileOf(a) };
  }

  /** 캐릭터 고르기 (RC-173 — 무료, 회원만). '' = 자동으로 되돌리기 */
  chooseCharacter(token: string, character: string): AuthResult<{ profile: AccountProfile }> {
    const a = this.accountFor(token);
    if (!a) return { ok: false, error: '로그인이 필요합니다' };
    if (character !== '' && !characterOf(character)) return { ok: false, error: '없는 캐릭터입니다' };
    this.store.setCharacter(a.id, character);
    return { ok: true, profile: profileOf(a) };
  }

  /** 경기 보상 지급 (게임 서버만 부른다). 새 잔액 */
  grantCoins(accountId: number, coins: number): number {
    return this.store.addCoins(accountId, coins);
  }

  /**
   * 경기가 끝나면 게임 서버가 한 번 부른다 (RC-063): 회원마다 보상 지급 + 누계·최근 경기, 그리고 경기 한 판 기록(DB 면 jr_matches·결과·원장).
   * 회원별 새 잔액을 돌려준다
   */
  finishMatch(info: MatchInfo, rows: { result: MatchResultRow; record: MatchRecord; rewardMeta?: Record<string, unknown> }[]): Map<number, number> {
    // 없는 계정·같은 계정이 두 번(옛 연결이 아직 안 끊긴 채 경기 시작) 들어온 줄은 뺀다
    const seen = new Set<number>();
    const live = rows.filter((r) => this.store.byId(r.result.accountId) && !seen.has(r.result.accountId) && seen.add(r.result.accountId));
    const key = this.store.recordMatchSet(info, live.map((r) => r.result));
    const balances = new Map<number, number>();
    for (const r of live) {
      const id = r.result.accountId;
      const total = r.result.coins > 0 ? this.store.addCoins(id, r.result.coins, { reason: 'match_reward', matchKey: key, ...(r.rewardMeta ? { meta: r.rewardMeta } : {}) }) : (this.store.byId(id)?.coins ?? 0);
      this.store.recordMatch(id, r.record);
      balances.set(id, total);
    }
    return balances;
  }

  accountById(id: number): Account | undefined {
    return this.store.byId(id);
  }

  // ---- 경기 기록 (RC-040) ----
  /** 경기가 끝나면 게임 서버가 회원마다 부른다 */
  recordMatch(accountId: number, r: MatchRecord): void {
    this.store.recordMatch(accountId, r);
  }

  // ---- 관리자 (RC-040) — 비밀번호는 보여 주지 않는다 ----
  private summary(a: Account): UserSummary {
    return {
      id: a.id,
      loginId: a.loginId,
      nickname: a.nickname,
      email: a.email,
      createdAt: a.createdAt,
      lastLoginAt: a.lastLoginAt,
      coins: a.coins,
      skins: ownedSkins(a).length,
      stats: a.stats,
      pwReset: a.passHash === '',
      pwResetAt: a.pwResetAt,
      sessions: this.store.sessionCount(a.id),
    };
  }

  /** 회원을 어디에 저장하는지 (관리자 화면 안내) */
  storage(): StoreInfo {
    return this.store.info?.() ?? { kind: 'memory' };
  }

  listUsers(): UserSummary[] {
    return this.store.all().map((a) => this.summary(a));
  }

  userDetail(id: number): UserDetail | null {
    const a = this.store.byId(id);
    return a ? { ...this.summary(a), skin: equippedSkin(a), recent: a.recent } : null;
  }

  /**
   * 관리자 비밀번호 초기화: 지금 비밀번호로는 로그인 불가 + 모든 기기 로그아웃 + 24시간짜리 재설정 표(ticket).
   * 메일 서비스가 있으면 사용자에게 링크를 보내고, 없으면 링크를 돌려줘 관리자가 전달한다.
   * 어느 쪽이든 관리자는 비밀번호를 볼 수 없다(새 비밀번호는 사용자가 정한다).
   */
  async adminResetPassword(id: number, linkBase: string): Promise<AuthResult<{ mailed: boolean; link?: string; expiresAt: number }>> {
    const a = this.store.byId(id);
    if (!a) return { ok: false, error: '없는 회원입니다' };
    const now = this.now();
    const ticket = randomBytes(32).toString('hex');
    const expiresAt = now + ADMIN_RESET_TTL_MS;
    // 표는 해시만 계정에 저장 → 서버가 다시 켜져도(계정 파일이 남아 있으면) 링크가 산다. 예전 링크는 덮어써져 무효
    this.store.clearPassword(a.id, now, sha256(ticket), expiresAt);
    this.store.removeSessionsOf(a.id);
    for (const [k, t] of this.tickets) if (t.email === a.email && t.purpose === 'reset-pw') this.tickets.delete(k);
    const link = `${linkBase.replace(/\/$/, '')}/?reset=${ticket}`;
    let mailed = false;
    if (this.mailer.real && this.mailer.sendResetLink) {
      try {
        await this.mailer.sendResetLink(a.email, link);
        mailed = true;
      } catch {
        mailed = false;
      }
    }
    console.log(`[auth] 관리자 비밀번호 초기화: ${a.loginId}${mailed ? ' (재설정 링크 메일 발송)' : ''}`);
    return { ok: true, mailed, expiresAt, ...(mailed ? {} : { link }) };
  }

  logout(token: string): void {
    if (/^[0-9a-f]{64}$/.test(token)) this.store.removeSession(sha256(token));
  }
}
