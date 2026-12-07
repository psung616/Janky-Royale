/**
 * 계정 저장소. 지금은 임시로 JSON 파일(기본 `.data/accounts.json`) 하나에 둔다 — DB 를 붙이면
 * 같은 AccountStore 를 구현하는 DB 판으로 바꾸기만 하면 된다 (서비스 코드는 그대로).
 * path 를 null 로 주면 메모리에만 둔다 (테스트용).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Account {
  id: number;
  email: string;
  loginId: string;
  nickname: string;
  /** scrypt$솔트$해시 (hex) */
  passHash: string;
  createdAt: number;
  /** 게임 재화 · 가진 스킨 · 장착 스킨 (RC-021) */
  coins: number;
  skins: string[];
  skin: string;
}

export interface Session {
  /** 토큰의 sha256 (토큰 자체는 저장하지 않는다) */
  hash: string;
  accountId: number;
  expires: number;
}

export interface AccountStore {
  byEmail(email: string): Account | undefined;
  byLoginId(loginId: string): Account | undefined;
  byNickname(nickname: string): Account | undefined;
  byId(id: number): Account | undefined;
  create(a: Omit<Account, 'id'>): Account;
  setPassword(id: number, passHash: string): void;
  /** 코인을 더하고(음수면 뺀다) 새 잔액을 돌려준다 */
  addCoins(id: number, delta: number): number;
  /** 코인을 price 만큼 내고 스킨을 얻는다. 잔액이 모자라거나 이미 있으면 false */
  buySkin(id: number, skin: string, price: number): boolean;
  setSkin(id: number, skin: string): void;
  addSession(s: Session): void;
  session(hash: string): Session | undefined;
  removeSession(hash: string): void;
  /** 한 계정의 로그인을 모두 끊는다 (비밀번호 바꿀 때) */
  removeSessionsOf(accountId: number): void;
}

interface FileData {
  accounts: Account[];
  sessions: Session[];
}

export class JsonAccountStore implements AccountStore {
  private data: FileData = { accounts: [], sessions: [] };
  private readonly path: string | null;

  constructor(path: string | null) {
    this.path = path;
    if (!path) return;
    try {
      const d = JSON.parse(readFileSync(path, 'utf8')) as Partial<FileData>;
      // RC-021 전에 만든 계정은 재화 필드가 없다 → 기본값
      this.data = { accounts: (d.accounts ?? []).map((a) => ({ ...a, coins: a.coins ?? 0, skins: a.skins ?? [], skin: a.skin ?? '' })), sessions: d.sessions ?? [] };
    } catch {
      // 파일이 없으면 빈 저장소로 시작
    }
    const now = Date.now();
    this.data.sessions = this.data.sessions.filter((s) => s.expires > now);
  }

  private save(): void {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    // 쓰다가 꺼져도 파일이 깨지지 않게 임시 파일에 쓰고 바꿔치기
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    renameSync(tmp, this.path);
  }

  byEmail(email: string) {
    return this.data.accounts.find((a) => a.email === email);
  }
  byLoginId(loginId: string) {
    return this.data.accounts.find((a) => a.loginId === loginId);
  }
  byNickname(nickname: string) {
    const n = nickname.toLowerCase();
    return this.data.accounts.find((a) => a.nickname.toLowerCase() === n);
  }
  byId(id: number) {
    return this.data.accounts.find((a) => a.id === id);
  }
  create(a: Omit<Account, 'id'>): Account {
    const acc = { ...a, id: this.data.accounts.reduce((m, x) => Math.max(m, x.id), 0) + 1 };
    this.data.accounts.push(acc);
    this.save();
    return acc;
  }
  setPassword(id: number, passHash: string): void {
    const a = this.byId(id);
    if (!a) return;
    a.passHash = passHash;
    this.save();
  }
  addCoins(id: number, delta: number): number {
    const a = this.byId(id);
    if (!a) return 0;
    a.coins = Math.max(0, a.coins + delta);
    this.save();
    return a.coins;
  }
  buySkin(id: number, skin: string, price: number): boolean {
    const a = this.byId(id);
    if (!a || a.skins.includes(skin) || a.coins < price) return false;
    a.coins -= price;
    a.skins.push(skin);
    this.save();
    return true;
  }
  setSkin(id: number, skin: string): void {
    const a = this.byId(id);
    if (!a) return;
    a.skin = skin;
    this.save();
  }
  addSession(s: Session): void {
    const now = Date.now();
    this.data.sessions = this.data.sessions.filter((x) => x.expires > now);
    this.data.sessions.push(s);
    this.save();
  }
  session(hash: string) {
    return this.data.sessions.find((s) => s.hash === hash);
  }
  removeSession(hash: string): void {
    this.data.sessions = this.data.sessions.filter((s) => s.hash !== hash);
    this.save();
  }
  removeSessionsOf(accountId: number): void {
    this.data.sessions = this.data.sessions.filter((s) => s.accountId !== accountId);
    this.save();
  }
}
