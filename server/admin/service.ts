/**
 * 어드민 기능 묶음 (RC-037·D-017): 설정 조회·검사·저장(다음 경기부터) + 저장 방식 + 두뇌 정보 + 방 현황.
 * 저장 방식(mode):
 *   github = GitHub 커밋 (배포). live 만 바뀌면 [skip render] 로 재배포 없이, deploy 가 있으면 경기가 끝난 뒤 커밋 → 재배포
 *   local  = 개발 중(GitHub 미설정): 이 PC 의 data/*.json 에 바로 쓴다
 *   memory = 배포인데 GitHub 미설정: 메모리에만 (서버가 다시 켜지면 사라짐 — 화면에서 JSON 내려받기)
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BRAIN_ACTIONS, BRAIN_INPUTS, loadNet, paramCount, PERSONA_EFFECTS, validateNet, type BotType, type BrainNet } from '../../src/core/bot_brain.ts';
import { FILE_KEYS, serialize, SETTING_FILES, type Change, type Json, type SettingFile, type SettingsFiles } from '../../src/core/settings_scope.ts';
import type { RoomStats, RoomSummary } from '../room.ts';
import type { AuthService } from '../auth/service.ts';
import type { CommitInfo, GitHubClient, WorkflowRun } from './github.ts';
import type { SettingsStore } from './settings.ts';

export type SaveMode = 'github' | 'local' | 'memory';

/** GitHub Actions 학습 (RC-039) */
export const TRAIN_WORKFLOW = 'train_bots.yml';
export const RESULTS_BRANCH = 'training-results';

export interface TrainReport {
  version: number;
  kind: 'type' | 'default';
  typeId: string | null;
  typeName: string;
  goal: BotType['goal'];
  settings: { gens: number; pop: number; matches: number; seed: number };
  startedAt: string;
  finishedAt: string;
  durationSec: number;
  before: TrainStats;
  after: TrainStats;
  improved: boolean;
  note: string;
  net: BrainNet;
}
export interface TrainStats {
  score: number;
  place: number;
  kills: number;
  damage: number;
  wins: number;
  zoneDeaths: number;
  engage: number;
  bots: number;
}

export interface AdminRoomView {
  readonly matchRunning: boolean;
  onMatchEnd(fn: () => void): void;
  stats(): RoomStats;
  brainSamples(): number[][];
  /** 방별 현황 (RC-068, 방이 여러 개일 때) */
  roomList?(): RoomSummary[];
  /** 동시 방 수 최대 */
  readonly maxRooms?: number;
  /** 새 경기 시작 멈춤/풀기 (RC-068: 재배포 커밋을 기다릴 때) */
  holdStarts?(reason: string | null): void;
}

/** 재배포 커밋을 기다리는 동안 대기실에 보이는 말 (RC-068) */
export const HOLD_WAIT = '서버 업데이트가 예약됐어요. 진행 중인 경기가 끝나면 서버가 1~2분 다시 켜진 뒤 새 경기가 시작됩니다';
export const HOLD_RESTART = '서버를 업데이트하는 중이에요. 1~2분 뒤 다시 켜지면 새로고침해 주세요';
/** 커밋했는데 재배포가 오지 않으면(실패 등) 이 시간 뒤 새 경기를 다시 허용 */
export const HOLD_RELEASE_MS = 8 * 60_000;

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

  /** 회원 관리 (RC-040). 없으면 회원 탭이 비어 있다 */
  readonly accounts: AuthService | null;

  constructor(opts: { settings: SettingsStore; github: GitHubClient | null; room: AdminRoomView; production: boolean; dataDir: string; accounts?: AuthService | null }) {
    this.accounts = opts.accounts ?? null;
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
      rooms: this.room.roomList?.() ?? [],
      maxRooms: this.room.maxRooms ?? null,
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
    const strip = (f: SettingsFiles) => ({ ...f, brain: null, typeBrains: null });
    return { files: strip(saved), deployed: strip(deployed) };
  }

  preview(partial: Partial<Record<string, unknown>>) {
    const p = this.settings.propose(this.withoutBrain(partial));
    return { ok: p.errors.length === 0, errors: p.errors, changes: p.changes };
  }

  /** 화면은 두뇌 가중치를 다루지 않는다(별도 업로드) — 실수로 null 이 오면 무시 */
  private withoutBrain(partial: Partial<Record<string, unknown>>): Partial<Record<string, unknown>> {
    const out = { ...partial };
    if (out.brain === null || out.brain === undefined) delete out.brain;
    if (out.typeBrains === null || out.typeBrains === undefined) delete out.typeBrains;
    return out;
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
        // 방이 여럿이면 번갈아 경기해 '모두 쉬는 때'가 안 올 수 있다 → 새 경기 시작을 멈춘다 (RC-068, admin A20)
        this.room.holdStarts?.(HOLD_WAIT);
        record.result = '경기 끝나면 커밋';
        return { ok: true, changes: p.changes, message: message + ' · 새 경기 시작을 멈추고, 진행 중인 경기가 모두 끝나면 GitHub 에 커밋 → 재배포(서버 1~2분 재시작)', queued: true };
      } else {
        const commit = await this.commit(p.changes, `RC-037 어드민: ${what} — ${summary}`);
        record.commit = commit;
        this.holdUntilRestart();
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

  /**
   * 경기가 끝나 미뤄 둔 재배포 커밋을 보낸다 (화면의 '지금 커밋' 버튼도).
   * force = 진행 중인 경기가 있어도 지금 (재배포로 서버가 다시 켜지며 그 경기들은 끊긴다 — RC-068)
   */
  async flushPending(force = false): Promise<SaveResult> {
    const pending = this.pendingDeploy;
    if (!pending) return { ok: false, error: '기다리는 커밋이 없습니다' };
    if (this.room.matchRunning && !force) return { ok: false, error: '경기가 진행 중입니다. 끝나면 자동으로 커밋합니다 (급하면 강제 커밋)' };
    this.pendingDeploy = null;
    try {
      const summary = pending.slice(0, 3).map(pathText).join(', ') + (pending.length > 3 ? ` 외 ${pending.length - 3}개` : '');
      const commit = await this.commit(pending, `RC-037 어드민: 재배포 설정 — ${summary}`);
      this.history.push({ at: new Date().toISOString(), changes: [], result: `${force ? '강제' : '미뤄 둔'} 재배포 커밋 완료 (${pending.length}개)`, commit });
      this.lastError = null;
      this.holdUntilRestart();
      return { ok: true, changes: pending, message: 'GitHub 저장 → 곧 재배포', commit };
    } catch (e) {
      this.pendingDeploy = pending;
      this.lastError = `재배포 커밋 실패: ${(e as Error).message}`;
      return { ok: false, error: this.lastError };
    }
  }

  /** 재배포 커밋 뒤: 서버가 다시 켜질 때까지 새 경기를 멈춤. 재배포가 안 오면(실패 등) 잠시 뒤 다시 허용 (RC-068) */
  private holdUntilRestart(): void {
    if (!this.room.holdStarts) return;
    this.room.holdStarts(HOLD_RESTART);
    setTimeout(() => {
      if (!this.pendingDeploy) this.room.holdStarts?.(null);
    }, HOLD_RELEASE_MS).unref?.();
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

  // ---------------- 학습 (RC-039) ----------------
  private runsCache: { at: number; runs: unknown[] } | null = null;

  /** 학습을 쓸 수 있는가 (GitHub 연결 필요) */
  private trainingBlocked(): string | null {
    if (!this.github) return this.mode === 'local' ? '개발 서버라 GitHub 이 연결돼 있지 않습니다. 이 PC 에서 직접: npm run train:bots -- --type 유형id' : 'GitHub 이 연결되지 않았습니다 (서버 환경변수 GITHUB_TOKEN·GITHUB_REPO)';
    return null;
  }

  /** 최근 학습 실행 목록 + 진행 중인 실행의 유형별 작업 상태 */
  async trainingStatus() {
    const blocked = this.trainingBlocked();
    if (blocked) return { available: false, reason: blocked, runs: [] };
    if (this.runsCache && Date.now() - this.runsCache.at < 5000) return { available: true, runs: this.runsCache.runs };
    let runs: WorkflowRun[];
    try {
      runs = await this.github!.workflowRuns(TRAIN_WORKFLOW, 8);
    } catch (e) {
      const msg = String((e as Error).message);
      return { available: false, reason: msg.includes('(404)') ? '저장소 main 에 학습 워크플로(.github/workflows/train_bots.yml)가 아직 없습니다 — 이 기능의 PR 을 합치면 생깁니다' : `GitHub Actions 를 읽지 못했습니다: ${msg}`, runs: [] };
    }
    const out = [];
    for (const r of runs) {
      const requestId = /([0-9A-Za-z_-]+)\s*$/.exec(r.display_title)?.[1] ?? String(r.id);
      const jobs = r.status === 'completed' && Date.now() - new Date(r.updated_at).getTime() > 3600_000 ? [] : await this.github!.runJobs(r.id).catch(() => []);
      out.push({
        id: r.id,
        requestId,
        status: r.status,
        conclusion: r.conclusion,
        createdAt: r.created_at,
        startedAt: r.run_started_at ?? r.created_at,
        updatedAt: r.updated_at,
        url: r.html_url,
        jobs: jobs
          .filter((j) => j.name.startsWith('train'))
          .map((j) => ({ type: /\(([^)]+)\)/.exec(j.name)?.[1] ?? j.name, status: j.status, conclusion: j.conclusion, startedAt: j.started_at, completedAt: j.completed_at, step: j.steps?.find((st) => st.status === 'in_progress')?.name ?? null, url: j.html_url })),
      });
    }
    this.runsCache = { at: Date.now(), runs: out };
    return { available: true, runs: out };
  }

  /** 학습 시작: 저장된 설정(main)으로 GitHub Actions 실행 */
  async startTraining(types: string[], opts: { gens?: number; pop?: number; matches?: number }): Promise<{ ok: true; requestId: string } | { ok: false; error: string }> {
    const blocked = this.trainingBlocked();
    if (blocked) return { ok: false, error: blocked };
    const known = (this.settings.current().bots.types ?? []).map((t) => t.id);
    const list = [...new Set(types)].filter((t) => known.includes(t));
    if (list.length === 0) return { ok: false, error: '학습할 유형을 하나 이상 고르세요 (저장된 유형만)' };
    if (this.pendingDeploy) return { ok: false, error: '재배포를 기다리는 설정이 있습니다. 커밋된 뒤에 학습하세요' };
    const int = (v: number | undefined, lo: number, hi: number) => (v === undefined || !Number.isFinite(v) ? '' : String(Math.max(lo, Math.min(hi, Math.round(v)))));
    const d = new Date(Date.now() + 9 * 3600_000); // 요청 번호는 한국 시각으로 읽기 쉽게
    const requestId = d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    try {
      await this.github!.dispatchWorkflow(TRAIN_WORKFLOW, { request_id: requestId, types: list.join(','), gens: int(opts.gens, 1, 2000), pop: int(opts.pop, 4, 64), matches: int(opts.matches, 1, 20) });
    } catch (e) {
      const msg = String((e as Error).message);
      return { ok: false, error: msg.includes('(403)') ? 'GitHub 토큰에 Actions 실행 권한이 없습니다 (토큰 설정 → Actions: Read and write)' : msg.includes('(404)') || msg.includes('(422)') ? '저장소 main 에 학습 워크플로가 없습니다 — 이 기능의 PR 을 먼저 합치세요' : msg };
    }
    this.runsCache = null;
    this.history.push({ at: new Date().toISOString(), changes: [], result: `봇 학습 시작 ${requestId} (${list.join(', ')})` });
    return { ok: true, requestId };
  }

  /** 끝난 학습의 유형별 결과 보고서 */
  async trainingResults(requestId: string): Promise<{ ok: true; reports: TrainReport[] } | { ok: false; error: string }> {
    const blocked = this.trainingBlocked();
    if (blocked) return { ok: false, error: blocked };
    if (!/^[0-9A-Za-z_-]{1,40}$/.test(requestId)) return { ok: false, error: '요청 번호가 이상합니다' };
    const names = (await this.github!.listDir(`runs/${requestId}`, RESULTS_BRANCH)).filter((n) => n.endsWith('.json'));
    const reports: TrainReport[] = [];
    for (const n of names) {
      const text = await this.github!.readFile(`runs/${requestId}/${n}`, RESULTS_BRANCH);
      if (!text) continue;
      try {
        reports.push(JSON.parse(text) as TrainReport);
      } catch {
        /* 깨진 파일은 건너뜀 */
      }
    }
    return { ok: true, reports };
  }

  /** 학습 결과를 그 유형의 두뇌로 (다음 경기부터) */
  async applyTraining(requestId: string, typeId: string): Promise<SaveResult> {
    const res = await this.trainingResults(requestId);
    if (!res.ok) return res;
    const rep = res.reports.find((r) => (r.typeId ?? 'default') === typeId);
    if (!rep) return { ok: false, error: '그 유형의 결과가 없습니다' };
    const net = loadNet(rep.net);
    if (!net) return { ok: false, error: '결과에 두뇌가 없습니다' };
    const errors = validateNet(net);
    if (errors.length) return { ok: false, error: '결과 두뇌 검사 실패 (학습 뒤 입력·행동 목록이 바뀌었을 수 있음)', errors };
    if (rep.kind === 'default') return this.save({ brain: rep.net }, false, `학습 결과 적용 ${requestId} 기본 두뇌`);
    const all = { ...((this.settings.savedFiles().typeBrains ?? {}) as Record<string, Json>), [typeId]: rep.net as unknown as Json };
    return this.save({ typeBrains: all }, false, `학습 결과 적용 ${requestId} ${rep.typeName}`);
  }

  /** 유형 두뇌를 지우고 기본 두뇌로 되돌리기 */
  async resetTypeBrain(typeId: string): Promise<SaveResult> {
    const all = { ...((this.settings.savedFiles().typeBrains ?? {}) as Record<string, Json>) };
    if (!(typeId in all)) return { ok: false, error: '이미 기본 두뇌를 쓰고 있습니다' };
    delete all[typeId];
    return this.save({ typeBrains: all }, false, `${typeId} 유형 두뇌를 기본 두뇌로`);
  }

  /** 유형별 두뇌 요약 (화면용) */
  typeBrainInfo() {
    const saved = (this.settings.savedFiles().typeBrains ?? {}) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(saved).map(([k, v]) => [k, { note: loadNet(v)?.note ?? null, net: loadNet(v) }]));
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
