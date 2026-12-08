/**
 * 어드민 기능 묶음 (RC-037·D-017): 설정 조회·검사·저장(다음 경기부터) + 저장 방식 + 두뇌 정보 + 방 현황.
 * 저장 방식(mode):
 *   github = GitHub 커밋 (배포). live 만 바뀌면 [skip render] 로 재배포 없이, deploy 가 있으면 경기가 끝난 뒤 커밋 → 재배포
 *   local  = 개발 중(GitHub 미설정): 이 PC 의 data/*.json 에 바로 쓴다
 *   memory = 배포인데 GitHub 미설정: 메모리에만 (서버가 다시 켜지면 사라짐 — 화면에서 JSON 내려받기)
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BRAIN_ACTIONS, BRAIN_INPUTS, loadNet, paramCount, PERSONA_EFFECTS, validateNet } from '../../src/core/bot_brain.ts';
import { FILE_KEYS, serialize, SETTING_FILES, type Change, type Json, type SettingFile, type SettingsFiles } from '../../src/core/settings_scope.ts';
import type { RoomStats } from '../room.ts';
import type { CommitInfo, GitHubClient } from './github.ts';
import type { SettingsStore } from './settings.ts';

export type SaveMode = 'github' | 'local' | 'memory';

export interface AdminRoomView {
  readonly matchRunning: boolean;
  onMatchEnd(fn: () => void): void;
  stats(): RoomStats;
  brainSamples(): number[][];
}

export interface SaveRecord {
  at: string;
  changes: { path: string; from: Json | undefined; to: Json | undefined; scope: Change['scope'] }[];
  result: string;
  commit?: CommitInfo;
}

export type SaveResult =
  | { ok: true; changes: Change[]; message: string; commit?: CommitInfo; queued?: boolean }
  | { ok: false; error: string; errors?: string[]; changes?: Change[]; needConfirm?: boolean };

const pathText = (c: Change) => `${c.file}.${c.path.join('.')}`;
const short = (v: Json | undefined) => {
  const s = v === undefined ? '없음' : JSON.stringify(v);
  return s.length > 24 ? s.slice(0, 21) + '…' : s;
};

export class AdminService {
  private readonly settings: SettingsStore;
  private readonly github: GitHubClient | null;
  private readonly room: AdminRoomView;
  private readonly mode: SaveMode;
  private readonly dataDir: string;
  private readonly history: SaveRecord[] = [];
  /** 재배포가 필요한 변경을 커밋하려고 경기 끝을 기다리는 중 */
  private pendingDeploy: Change[] | null = null;
  private lastError: string | null = null;
  private remoteLoaded: string = '아직';
  /** 커밋을 한 번에 하나씩 */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(opts: { settings: SettingsStore; github: GitHubClient | null; room: AdminRoomView; production: boolean; dataDir: string }) {
    this.settings = opts.settings;
    this.github = opts.github;
    this.room = opts.room;
    this.dataDir = opts.dataDir;
    this.mode = opts.github ? 'github' : opts.production ? 'memory' : 'local';
    this.room.onMatchEnd(() => {
      if (this.pendingDeploy) void this.flushPending();
    });
  }

  get saveMode(): SaveMode {
    return this.mode;
  }

  /** 서버 시작 때: 저장소의 최신 설정을 가져온다 ([skip render] 로 저장된 값은 배포 빌드에 없다) */
  async loadRemote(): Promise<void> {
    if (!this.github) return;
    try {
      const remote: Partial<SettingsFiles> = {};
      for (const f of FILE_KEYS) {
        const text = await this.github.readFile(SETTING_FILES[f]);
        if (text !== null) remote[f] = JSON.parse(text) as Json;
      }
      const changes = this.settings.adoptRemote(remote);
      this.remoteLoaded = `${new Date().toISOString()} · 배포 빌드와 다른 값 ${changes.length}개`;
      console.log(`[admin] 저장소 설정 반영: 바뀐 값 ${changes.length}개${changes.length ? ` (${changes.slice(0, 5).map(pathText).join(', ')})` : ''}`);
    } catch (e) {
      this.remoteLoaded = `실패: ${(e as Error).message}`;
      this.lastError = this.remoteLoaded;
      console.warn(`[admin] 저장소 설정을 못 가져와 배포된 값으로 시작: ${(e as Error).message}`);
    }
  }

  overview() {
    return {
      saveMode: this.mode,
      github: this.github ? { repo: this.github.repo, branch: this.github.branch } : null,
      remoteLoaded: this.remoteLoaded,
      room: this.room.stats(),
      pendingDeploy: this.pendingDeploy?.map((c) => ({ path: pathText(c), to: c.to })) ?? null,
      awaitingDeploy: this.settings.awaitingDeploy().map((c) => ({ path: pathText(c), from: c.from, to: c.to })),
      lastError: this.lastError,
      history: this.history.slice(-30).reverse(),
    };
  }

  /** 화면 편집용: 저장값 전체(두뇌 가중치는 요약만) + 배포된 값 */
  settingsView() {
    const saved = this.settings.savedFiles();
    const deployed = this.settings.deployedFiles();
    const strip = (f: SettingsFiles) => ({ ...f, brain: null });
    return { files: strip(saved), deployed: strip(deployed) };
  }

  preview(partial: Partial<Record<string, unknown>>) {
    const p = this.settings.propose(this.withoutBrain(partial));
    return { ok: p.errors.length === 0, errors: p.errors, changes: p.changes };
  }

  /** 화면은 두뇌 가중치를 다루지 않는다(별도 업로드) — 실수로 null 이 오면 무시 */
  private withoutBrain(partial: Partial<Record<string, unknown>>): Partial<Record<string, unknown>> {
    const { brain, ...rest } = partial;
    return brain === null || brain === undefined ? rest : partial;
  }

  async save(partial: Partial<Record<string, unknown>>, confirmDeploy: boolean, what = '설정 변경'): Promise<SaveResult> {
    const p = this.settings.propose(this.withoutBrain(partial));
    if (p.errors.length > 0) return { ok: false, error: '검사에 실패했습니다', errors: p.errors, changes: p.changes };
    if (p.changes.length === 0) return { ok: false, error: '바뀐 값이 없습니다' };
    const deploy = p.changes.filter((c) => c.scope === 'deploy');
    if (deploy.length > 0 && !confirmDeploy) return { ok: false, needConfirm: true, error: '재배포가 필요한 값이 있습니다. 확인 후 다시 저장하세요', changes: p.changes };
    if (deploy.length > 0 && this.mode === 'memory') return { ok: false, error: '재배포가 필요한 값은 GitHub 연결(서버 환경변수 GITHUB_TOKEN·GITHUB_REPO)이 있어야 저장할 수 있습니다', changes: p.changes };

    this.settings.apply(p);
    const summary = p.changes.slice(0, 3).map((c) => `${pathText(c)} ${short(c.from)}→${short(c.to)}`).join(', ') + (p.changes.length > 3 ? ` 외 ${p.changes.length - 3}개` : '');
    const record: SaveRecord = { at: new Date().toISOString(), changes: p.changes.map((c) => ({ path: pathText(c), from: c.from, to: c.to, scope: c.scope })), result: '' };
    this.history.push(record);
    let message = deploy.length > 0 ? '바로 적용 값은 다음 경기부터, 재배포 값은 배포 후 적용' : '다음 경기부터 적용';

    try {
      if (this.mode === 'local') {
        await this.writeLocal(p.changes);
        message += ' · 이 PC 의 data/*.json 에 저장 (화면 쪽 값은 새로고침/다시 빌드 필요)';
      } else if (this.mode === 'memory') {
        message += ' · ⚠️ 서버 메모리에만 저장 (서버가 다시 켜지면 사라짐 — JSON 내려받기로 보관)';
      } else if (deploy.length === 0) {
        const commit = await this.commit(p.changes, `RC-037 어드민: ${what} — ${summary} [skip render]`);
        record.commit = commit;
        message += ' · GitHub 저장(재배포 없음)';
      } else if (this.room.matchRunning) {
        this.pendingDeploy = [...(this.pendingDeploy ?? []), ...p.changes];
        record.result = '경기 끝나면 커밋';
        return { ok: true, changes: p.changes, message: message + ' · 진행 중인 경기가 끝나면 GitHub 에 커밋 → 재배포(서버 1~2분 재시작)', queued: true };
      } else {
        const commit = await this.commit(p.changes, `RC-037 어드민: ${what} — ${summary}`);
        record.commit = commit;
        message += ' · GitHub 저장 → 곧 재배포(서버 1~2분 재시작)';
      }
      record.result = message;
      this.lastError = null;
      return { ok: true, changes: p.changes, message, ...(record.commit ? { commit: record.commit } : {}) };
    } catch (e) {
      // 적용은 됐지만 보관이 실패 → 화면에 크게 알린다
      const err = `다음 경기 적용은 됐지만 저장소 보관 실패: ${(e as Error).message}`;
      record.result = err;
      this.lastError = err;
      return { ok: false, error: err, changes: p.changes };
    }
  }

  /** 경기가 끝나 미뤄 둔 재배포 커밋을 보낸다 (화면의 '지금 커밋' 버튼도) */
  async flushPending(): Promise<SaveResult> {
    const pending = this.pendingDeploy;
    if (!pending) return { ok: false, error: '기다리는 커밋이 없습니다' };
    if (this.room.matchRunning) return { ok: false, error: '경기가 진행 중입니다. 끝나면 자동으로 커밋합니다' };
    this.pendingDeploy = null;
    try {
      const summary = pending.slice(0, 3).map(pathText).join(', ') + (pending.length > 3 ? ` 외 ${pending.length - 3}개` : '');
      const commit = await this.commit(pending, `RC-037 어드민: 재배포 설정 — ${summary}`);
      this.history.push({ at: new Date().toISOString(), changes: [], result: `미뤄 둔 재배포 커밋 완료 (${pending.length}개)`, commit });
      this.lastError = null;
      return { ok: true, changes: pending, message: 'GitHub 저장 → 곧 재배포', commit };
    } catch (e) {
      this.pendingDeploy = pending;
      this.lastError = `재배포 커밋 실패: ${(e as Error).message}`;
      return { ok: false, error: this.lastError };
    }
  }

  private changedFiles(changes: Change[]): SettingFile[] {
    return [...new Set(changes.map((c) => c.file))];
  }

  private commit(changes: Change[], message: string): Promise<CommitInfo> {
    const files = this.settings.savedFiles();
    const job = this.chain.then(() =>
      this.github!.commitFiles(
        this.changedFiles(changes).map((f) => ({ path: SETTING_FILES[f], content: serialize(f, files[f]) })),
        message,
      ),
    );
    this.chain = job.catch(() => undefined);
    return job;
  }

  private async writeLocal(changes: Change[]): Promise<void> {
    const files = this.settings.savedFiles();
    for (const f of this.changedFiles(changes)) await writeFile(join(this.dataDir, SETTING_FILES[f].replace(/^data\//, '')), serialize(f, files[f]));
  }

  /** 지금 저장값 전체를 파일별 JSON 으로 (화면의 내려받기) */
  exportFiles(): Record<string, string> {
    const files = this.settings.savedFiles();
    return Object.fromEntries(FILE_KEYS.map((f) => [SETTING_FILES[f], serialize(f, files[f])]));
  }

  brainInfo() {
    const data = this.settings.current();
    const saved = this.settings.savedFiles();
    const net = loadNet(saved.brain);
    return {
      loaded: net !== null,
      note: net?.note ?? null,
      layers: net?.layers.map((l) => ({ inSize: l.inSize, outSize: l.outSize, meanAbsW: l.w.reduce((s, v) => s + Math.abs(v), 0) / Math.max(1, l.w.length) })) ?? [],
      params: net ? paramCount(net) : 0,
      inputs: [...BRAIN_INPUTS],
      actions: [...BRAIN_ACTIONS],
      personaEffects: PERSONA_EFFECTS,
      // 화면이 예상 분포를 직접 계산할 수 있게 지금 쓰는 가중치도 보낸다 (약 20KB)
      net: data.brain,
      stats: this.room.stats(),
    };
  }

  brainSamples() {
    return { inputs: [...BRAIN_INPUTS], samples: this.room.brainSamples() };
  }

  /** 새로 학습한 가중치 파일 교체 (다음 경기부터) */
  async uploadBrain(json: unknown): Promise<SaveResult> {
    const net = loadNet(json);
    if (!net) return { ok: false, error: '층이 없는 가중치 파일입니다 (학습 결과 data/bot_brain.json 을 올리세요)' };
    const errors = validateNet(net);
    if (errors.length > 0) return { ok: false, error: '가중치 파일 검사 실패', errors };
    return this.save({ brain: json }, false, '봇 두뇌 가중치 교체');
  }
}
