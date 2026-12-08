import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AdminAuth, adminCredentialsFromEnv } from '../../server/admin/auth.ts';
import { GitHubClient, githubConfigFromEnv } from '../../server/admin/github.ts';
import { AdminService, type AdminRoomView } from '../../server/admin/service.ts';
import { SettingsStore } from '../../server/admin/settings.ts';
import type { RoomStats } from '../../server/room.ts';
import { FILE_KEYS, scopeOf, SETTING_FILES, type Json, type SettingsFiles } from '../../src/core/settings_scope.ts';

const files = (): SettingsFiles => Object.fromEntries(FILE_KEYS.map((f) => [f, JSON.parse(readFileSync(SETTING_FILES[f], 'utf8')) as Json])) as SettingsFiles;
type Deep = { [k: string]: Deep } & Record<string, any>;
const obj = (v: Json) => v as unknown as Deep;

describe('관리자 로그인', () => {
  it('맞으면 토큰, 틀리면 거부, 5번 틀리면 잠금', () => {
    let t = 1_000_000;
    const auth = new AdminAuth({ id: 'boss', password: 'supersecret1', devDefault: false }, () => t);
    const ok = auth.login('boss', 'supersecret1', '1.1.1.1');
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(auth.check(ok.token)).toBe(true);
    for (let i = 0; i < 5; i++) expect(auth.login('boss', 'nope', '2.2.2.2').ok).toBe(false);
    const locked = auth.login('boss', 'supersecret1', '2.2.2.2');
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.error).toContain('너무 많이');
    // 다른 IP 는 영향 없음
    expect(auth.login('boss', 'supersecret1', '3.3.3.3').ok).toBe(true);
    t += 16 * 60_000;
    expect(auth.login('boss', 'supersecret1', '2.2.2.2').ok).toBe(true);
  });

  it('토큰은 8시간 뒤 끝나고 로그아웃하면 바로 끝난다', () => {
    let t = 0;
    const auth = new AdminAuth({ id: 'a', password: 'bbbbbbbbbb', devDefault: false }, () => t);
    const r = auth.login('a', 'bbbbbbbbbb', 'x');
    if (!r.ok) throw new Error('로그인 실패');
    t += 7 * 3600_000;
    expect(auth.check(r.token)).toBe(true);
    t += 2 * 3600_000;
    expect(auth.check(r.token)).toBe(false);
    const r2 = auth.login('a', 'bbbbbbbbbb', 'x');
    if (!r2.ok) throw new Error('로그인 실패');
    auth.logout(r2.token);
    expect(auth.check(r2.token)).toBe(false);
  });

  it('배포에서 환경변수가 없거나 비밀번호가 짧으면 어드민을 막는다', () => {
    expect(adminCredentialsFromEnv({ NODE_ENV: 'production' })).toBeNull();
    expect(adminCredentialsFromEnv({ NODE_ENV: 'production', ADMIN_ID: 'a', ADMIN_PASSWORD: 'short' })).toBeNull();
    expect(adminCredentialsFromEnv({ NODE_ENV: 'production', ADMIN_ID: 'a', ADMIN_PASSWORD: 'long-enough-pw' })?.devDefault).toBe(false);
    expect(adminCredentialsFromEnv({})?.devDefault).toBe(true);
    expect(new AdminAuth(null).login('a', 'b', 'x').ok).toBe(false);
  });
});

describe('설정 적용 범위', () => {
  it('서버만 쓰는 값은 다음 경기, 화면도 쓰는 값은 재배포', () => {
    expect(scopeOf('bots', ['aimErrorRad'])).toBe('live');
    expect(scopeOf('brain', ['layers'])).toBe('live');
    expect(scopeOf('match', ['lobbyCountdownSec'])).toBe('live');
    expect(scopeOf('match', ['zone', 'phases', '2', 'dps'])).toBe('live');
    expect(scopeOf('match', ['zone', 'startRadius'])).toBe('deploy');
    expect(scopeOf('match', ['player', 'walkSpeed'])).toBe('deploy');
    expect(scopeOf('match', ['map', 'size'])).toBe('deploy');
    expect(scopeOf('items', ['weapons', 'rifle', 'damage'])).toBe('live');
    expect(scopeOf('items', ['weapons', 'rifle', 'name'])).toBe('deploy');
    expect(scopeOf('items', ['weapons', 'rifle', 'reload'])).toBe('deploy');
    expect(scopeOf('items', ['weapons', 'laser'])).toBe('deploy'); // 무기 추가 = 번호 순서 바뀜
    expect(scopeOf('items', ['spawnWeights', 'weapon:rifle'])).toBe('live');
    expect(scopeOf('economy', ['rewards', 'perKill'])).toBe('live');
    expect(scopeOf('economy', ['skins', 'basic', 'price'])).toBe('deploy');
  });
});

describe('설정 저장소', () => {
  it('잘못된 값은 검사에서 막는다', () => {
    const s = new SettingsStore(files());
    const bots = structuredClone(files().bots) as Record<string, Json>;
    bots.brainShare = 2;
    const p = s.propose({ bots });
    expect(p.errors.some((e) => e.includes('brainShare'))).toBe(true);
    expect(() => s.apply(p)).toThrow();
  });

  it('다음 경기 값은 바로 쓰고, 재배포 값은 저장만 하고 서버는 옛 값을 쓴다', () => {
    const s = new SettingsStore(files());
    const bots = structuredClone(files().bots) as Record<string, Json>;
    bots.aimErrorRad = 0.2;
    const match = structuredClone(files().match);
    obj(match).player!.walkSpeed = 6;
    const p = s.propose({ bots, match });
    expect(p.errors).toEqual([]);
    expect(p.changes.map((c) => `${c.file}.${c.path.join('.')}:${c.scope}`).sort()).toEqual(['bots.aimErrorRad:live', 'match.player.walkSpeed:deploy']);
    s.apply(p);
    expect(s.current().bots.aimErrorRad).toBe(0.2);
    expect(s.current().match.player.walkSpeed).toBe(4.5);
    expect(obj(s.savedFiles().match).player!.walkSpeed).toBe(6);
    expect(s.awaitingDeploy().map((c) => c.path.join('.'))).toEqual(['player.walkSpeed']);
  });
});

/** 테스트용 방: 경기 중 여부와 경기 끝 알림만 */
class FakeRoom implements AdminRoomView {
  matchRunning = false;
  private fns: (() => void)[] = [];
  onMatchEnd(fn: () => void): void {
    this.fns.push(fn);
  }
  endMatch(): void {
    this.matchRunning = false;
    for (const fn of this.fns) fn();
  }
  stats(): RoomStats {
    return { state: 'lobby', humans: 0, matchTime: null, alive: 0, brainBots: 0, ruleBots: 0, actions: {}, actionsSeen: {}, samples: 0 };
  }
  brainSamples(): number[][] {
    return [];
  }
}

/** 테스트용 GitHub: 커밋만 기록 */
class FakeGitHub {
  commits: { files: { path: string; content: string }[]; message: string }[] = [];
  readonly repo = 'me/game';
  readonly branch = 'main';
  async commitFiles(files: { path: string; content: string }[], message: string) {
    this.commits.push({ files, message });
    return { sha: `sha${this.commits.length}`.padEnd(40, '0'), message, date: '', url: '' };
  }
  async readFile(): Promise<string | null> {
    return null;
  }
}

function setup(github: FakeGitHub | null, production = true) {
  const room = new FakeRoom();
  const settings = new SettingsStore(files());
  const admin = new AdminService({ settings, github: github as unknown as GitHubClient, room, production, dataDir: '/nonexistent' });
  return { room, settings, admin };
}

describe('어드민 저장', () => {
  it('다음 경기 값만 바뀌면 [skip render] 로 커밋 (재배포 없음)', async () => {
    const gh = new FakeGitHub();
    const { admin, settings } = setup(gh);
    const bots = structuredClone(files().bots) as Record<string, Json>;
    bots.reactionSec = 0.6;
    const out = await admin.save({ bots }, false);
    expect(out.ok).toBe(true);
    expect(settings.current().bots.reactionSec).toBe(0.6);
    expect(gh.commits).toHaveLength(1);
    expect(gh.commits[0]!.message).toContain('[skip render]');
    expect(gh.commits[0]!.files.map((f) => f.path)).toEqual(['data/bots.json']);
    expect(JSON.parse(gh.commits[0]!.files[0]!.content).reactionSec).toBe(0.6);
  });

  it('재배포 값은 확인이 필요하고, 경기 중이면 경기가 끝난 뒤 (skip 없이) 커밋', async () => {
    const gh = new FakeGitHub();
    const { admin, room } = setup(gh);
    const items = structuredClone(files().items);
    obj(items).weapons!.rifle!.name = '새 소총';
    const first = await admin.save({ items }, false);
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.needConfirm).toBe(true);
    room.matchRunning = true;
    const second = await admin.save({ items }, true);
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.queued).toBe(true);
    expect(gh.commits).toHaveLength(0);
    room.endMatch();
    await new Promise((r) => setTimeout(r, 0));
    expect(gh.commits).toHaveLength(1);
    expect(gh.commits[0]!.message).not.toContain('[skip render]');
    expect(JSON.parse(gh.commits[0]!.files[0]!.content).weapons.rifle.name).toBe('새 소총');
  });

  it('GitHub 없는 배포 서버는 재배포 값을 저장하지 않고, 다음 경기 값은 메모리에만', async () => {
    const { admin, settings } = setup(null, true);
    expect(admin.saveMode).toBe('memory');
    const match = structuredClone(files().match);
    obj(match).player!.walkSpeed = 6;
    const out = await admin.save({ match }, true);
    expect(out.ok).toBe(false);
    const bots = structuredClone(files().bots) as Record<string, Json>;
    bots.brainShare = 0.5;
    const ok = await admin.save({ bots }, false);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.message).toContain('메모리');
    expect(settings.current().bots.brainShare).toBe(0.5);
  });

  it('잘못된 두뇌 가중치 파일은 거부', async () => {
    const { admin } = setup(new FakeGitHub());
    expect((await admin.uploadBrain({ layers: [] })).ok).toBe(false);
    const net = structuredClone(files().brain) as Record<string, Json>;
    net.inputs = ['hp'];
    expect((await admin.uploadBrain(net)).ok).toBe(false);
  });
});

describe('GitHub 커밋', () => {
  it('파일 여러 개를 커밋 하나로 (ref → commit → blob → tree → commit → ref 갱신)', async () => {
    const calls: { method: string; url: string; body: Record<string, unknown> | null }[] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ method: init?.method ?? 'GET', url, body });
      const u = new URL(url).pathname;
      const json = u.includes('/git/ref/') ? { object: { sha: 'parent' } } : u.endsWith('/git/commits/parent') ? { tree: { sha: 'basetree' } } : u.endsWith('/git/blobs') ? { sha: `blob${calls.length}` } : u.endsWith('/git/trees') ? { sha: 'newtree' } : u.endsWith('/git/commits') ? { sha: 'newcommit', html_url: 'https://x', committer: { date: 'd' } } : {};
      return new Response(JSON.stringify(json), { status: 200 });
    }) as typeof fetch;
    const gh = new GitHubClient({ token: 't', repo: 'me/game', branch: 'main' }, fake);
    const info = await gh.commitFiles([{ path: 'data/a.json', content: '{}\n' }, { path: 'data/b.json', content: '[]\n' }], '메시지 [skip render]');
    expect(info.sha).toBe('newcommit');
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname.replace('/repos/me/game', '')}`)).toEqual([
      'GET /git/ref/heads/main',
      'GET /git/commits/parent',
      'POST /git/blobs',
      'POST /git/blobs',
      'POST /git/trees',
      'POST /git/commits',
      'PATCH /git/refs/heads/main',
    ]);
    expect(calls[5]!.body).toMatchObject({ message: '메시지 [skip render]', tree: 'newtree', parents: ['parent'] });
    expect(calls[6]!.body).toMatchObject({ sha: 'newcommit', force: false });
  });

  it('환경변수가 없거나 저장소 이름이 이상하면 GitHub 을 쓰지 않는다', () => {
    expect(githubConfigFromEnv({})).toBeNull();
    expect(githubConfigFromEnv({ GITHUB_TOKEN: 't', GITHUB_REPO: 'not a repo' })).toBeNull();
    expect(githubConfigFromEnv({ GITHUB_TOKEN: 't', GITHUB_REPO: 'me/game' })).toEqual({ token: 't', repo: 'me/game', branch: 'main' });
  });
});
