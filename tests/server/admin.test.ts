import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AdminAuth, adminCredentialsFromEnv } from '../../server/admin/auth.ts';
import { GitHubClient, githubConfigFromEnv } from '../../server/admin/github.ts';
import { AdminService, HOLD_RESTART, HOLD_WAIT, type AdminRoomView } from '../../server/admin/service.ts';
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
    expect(adminCredentialsFromEnv({ NODE_ENV: 'production', ADMIN_ID: 'a', ADMIN_PASSWORD: 'short' })).toBeNull();
    expect(adminCredentialsFromEnv({ NODE_ENV: 'production', ADMIN_ID: 'a', ADMIN_PASSWORD: 'long-enough-pw' })?.devDefault).toBe(false);
    expect(adminCredentialsFromEnv({})?.devDefault).toBe(true);
    expect(new AdminAuth(null).login('a', 'b', 'x').ok).toBe(false);
  });

  it('배포에 환경변수가 없으면 임시 계정 admin 하나만 (RC-075)', () => {
    const cred = adminCredentialsFromEnv({ NODE_ENV: 'production' });
    expect(cred?.temporary).toBe(true);
    expect(cred?.password).toBeUndefined(); // 원문은 코드에 없다
    const auth = new AdminAuth(cred);
    expect(auth.temporary).toBe(true);
    expect(auth.login('admin', '1111', 'ip').ok).toBe(true);
    expect(auth.login('admin', '1112', 'ip2').ok).toBe(false);
    expect(auth.login('other', '1111', 'ip3').ok).toBe(false);
    // 환경변수를 넣으면 임시 계정은 사라진다
    const env = new AdminAuth(adminCredentialsFromEnv({ NODE_ENV: 'production', ADMIN_ID: 'boss', ADMIN_PASSWORD: 'long-enough-pw' }));
    expect(env.login('admin', '1111', 'ip4').ok).toBe(false);
    expect(env.temporary).toBe(false);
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
  /** 새 경기 시작 멈춤 기록 (RC-068) */
  holds: (string | null)[] = [];
  holdStarts(reason: string | null): void {
    this.holds.push(reason);
  }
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
  remote: Record<string, string> = {};
  dispatched: { file: string; inputs: Record<string, string> }[] = [];
  async readFile(path: string, ref = 'main'): Promise<string | null> {
    return this.remote[`${ref}:${path}`] ?? null;
  }
  async listDir(path: string, ref: string): Promise<string[]> {
    const pre = `${ref}:${path}/`;
    return Object.keys(this.remote).filter((k) => k.startsWith(pre)).map((k) => k.slice(pre.length));
  }
  async dispatchWorkflow(file: string, inputs: Record<string, string>) {
    this.dispatched.push({ file, inputs });
  }
  async workflowRuns() {
    return [{ id: 7, display_title: '봇 두뇌 학습 20261208-1800', status: 'in_progress', conclusion: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), html_url: 'https://x' }];
  }
  async runJobs() {
    return [
      { name: 'plan', status: 'completed', conclusion: 'success', started_at: null, completed_at: null, html_url: '' },
      { name: 'train (aggressive)', status: 'in_progress', conclusion: null, started_at: null, completed_at: null, html_url: '', steps: [{ name: '학습 (aggressive)', status: 'in_progress', conclusion: null }] },
    ];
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
    // 기다리는 동안 새 경기 시작을 멈추고, 커밋 뒤엔 재시작 안내로 (RC-068)
    expect(room.holds).toEqual([HOLD_WAIT, HOLD_RESTART]);
  });

  it('경기 중엔 보통 커밋은 막히고, 강제 커밋은 된다 (RC-068)', async () => {
    const gh = new FakeGitHub();
    const { admin, room } = setup(gh);
    const items = structuredClone(files().items);
    obj(items).weapons!.rifle!.name = '급한 소총';
    room.matchRunning = true;
    await admin.save({ items }, true);
    expect((await admin.flushPending()).ok).toBe(false);
    expect(gh.commits).toHaveLength(0);
    const forced = await admin.flushPending(true);
    expect(forced.ok).toBe(true);
    expect(gh.commits).toHaveLength(1);
    expect(gh.commits[0]!.message).not.toContain('[skip render]');
    expect(admin.overview().pendingDeploy).toBeNull();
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

describe('GitHub Actions 학습 (RC-039)', () => {
  it('학습 시작: 저장된 유형만 골라 워크플로를 실행', async () => {
    const gh = new FakeGitHub();
    const { admin } = setup(gh);
    const out = await admin.startTraining(['aggressive', 'ghost', 'survivor'], { gens: 5000, pop: 8 });
    expect(out.ok).toBe(true);
    expect(gh.dispatched).toHaveLength(1);
    expect(gh.dispatched[0]!.file).toBe('train_bots.yml');
    expect(gh.dispatched[0]!.inputs).toMatchObject({ types: 'aggressive,survivor', gens: '2000', pop: '8', matches: '' });
    expect(gh.dispatched[0]!.inputs.request_id).toMatch(/^\d{8}-\d{6}$/);
    expect((await admin.startTraining(['ghost'], {})).ok).toBe(false);
  });

  it('진행 상황: 실행·유형별 작업 상태', async () => {
    const { admin } = setup(new FakeGitHub());
    const st = await admin.trainingStatus();
    expect(st.available).toBe(true);
    const run = st.runs[0] as { requestId: string; jobs: { type: string; step: string | null }[] };
    expect(run.requestId).toBe('20261208-1800');
    expect(run.jobs).toEqual([expect.objectContaining({ type: 'aggressive', step: '학습 (aggressive)' })]);
  });

  it('결과 적용: 유형 두뇌로 저장([skip render] 커밋), 되돌리기', async () => {
    const gh = new FakeGitHub();
    const { admin, settings } = setup(gh);
    const net = files().brain;
    gh.remote['training-results:runs/r1/aggressive.json'] = JSON.stringify({ kind: 'type', typeId: 'aggressive', typeName: '공격형', improved: true, net });
    const res = await admin.trainingResults('r1');
    expect(res.ok && res.reports.length).toBe(1);
    const out = await admin.applyTraining('r1', 'aggressive');
    expect(out.ok).toBe(true);
    expect(Object.keys(settings.current().typeBrains)).toEqual(['aggressive']);
    expect(gh.commits.at(-1)!.message).toContain('[skip render]');
    expect(gh.commits.at(-1)!.files.map((f) => f.path)).toEqual(['data/bot_type_brains.json']);
    expect((await admin.resetTypeBrain('aggressive')).ok).toBe(true);
    expect(settings.current().typeBrains).toEqual({});
  });

  it('GitHub 이 없으면 학습을 막고 이유를 알려 준다', async () => {
    const { admin } = setup(null, false);
    const st = await admin.trainingStatus();
    expect(st.available).toBe(false);
    expect((await admin.startTraining(['aggressive'], {})).ok).toBe(false);
  });
});
