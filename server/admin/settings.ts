/**
 * 게임 설정 저장소 (어드민, RC-037·D-017).
 * 값은 세 벌:
 *   deployed = 이 서버 프로세스가 켜질 때 읽은 data/*.json (= 배포된 화면 코드에 들어 있는 값)
 *   saved    = 어드민이 저장한 최신 값 (= 저장소에 커밋되는 값)
 *   runtime  = 다음 경기에 실제로 쓰는 값 = deployed + saved 의 live 값
 *              (deploy 값은 재배포로 화면이 새 값을 받을 때까지 옛 값 그대로 — 이동 예측이 어긋나지 않게)
 * 서버가 켜질 때 GitHub 이 설정돼 있으면 저장소 최신 파일을 saved 로 가져온다
 * ([skip render] 커밋은 재배포되지 않으니 서버가 다시 켜질 때 직접 가져와야 한다).
 * 적용 범위(live/deploy) 판단은 src/core/settings_scope.ts.
 */
import { validateData, type GameData } from '../../src/core/data.ts';
import { diffJson, FILE_KEYS, overlayLive, SETTING_FILES, toGameData, type Change, type Json, type SettingFile, type SettingsFiles } from '../../src/core/settings_scope.ts';

const clone = <T>(v: T): T => structuredClone(v);

export interface Proposal {
  files: SettingsFiles;
  changes: Change[];
  errors: string[];
}

export class SettingsStore {
  private readonly deployed: SettingsFiles;
  private saved: SettingsFiles;
  private runtime: GameData;

  constructor(initial: SettingsFiles) {
    this.deployed = clone(initial);
    this.saved = clone(initial);
    this.runtime = toGameData(this.saved);
  }

  /** 다음 경기를 만들 때 쓰는 설정 */
  current(): GameData {
    return this.runtime;
  }

  savedFiles(): SettingsFiles {
    return clone(this.saved);
  }

  deployedFiles(): SettingsFiles {
    return clone(this.deployed);
  }

  /** 저장은 됐지만 재배포 전이라 아직 안 쓰는(deploy) 변경 */
  awaitingDeploy(): Change[] {
    return FILE_KEYS.flatMap((f) => diffJson(f, this.deployed[f], this.saved[f])).filter((c) => c.scope === 'deploy');
  }

  /** 바꿀 파일들(일부만 줘도 됨)을 검사하고 바뀐 점을 계산한다. 아직 적용하지 않는다 */
  propose(partial: Partial<Record<string, unknown>>): Proposal {
    const next = clone(this.saved);
    const errors: string[] = [];
    for (const [k, v] of Object.entries(partial)) {
      if (!(k in SETTING_FILES)) errors.push(`모르는 설정 파일 ${k}`);
      else if (v !== undefined) next[k as SettingFile] = clone(v as Json);
    }
    const changes = FILE_KEYS.flatMap((f) => diffJson(f, this.saved[f], next[f]));
    if (errors.length === 0) {
      try {
        const base = validateData(toGameData(next));
        errors.push(...base);
        // 실제로 서버가 쓸 값(deploy 는 옛 값)도 말이 되는지 — 같은 오류는 한 번만
        errors.push(...validateData(this.runtimeOf(next)).filter((e) => !base.includes(e)).map((e) => `(재배포 전 조합) ${e}`));
      } catch (e) {
        errors.push(`설정 구조 오류: ${(e as Error).message}`);
      }
    }
    return { files: next, changes, errors: [...new Set(errors)] };
  }

  private runtimeOf(files: SettingsFiles): GameData {
    const merged = {} as SettingsFiles;
    for (const f of FILE_KEYS) merged[f] = overlayLive(f, this.deployed[f], files[f]);
    return toGameData(merged);
  }

  /** 검사를 통과한 제안을 저장값으로. live 값은 다음 경기부터 쓴다 */
  apply(p: Proposal): void {
    if (p.errors.length > 0) throw new Error('검사에 실패한 설정은 적용할 수 없습니다');
    this.saved = clone(p.files);
    this.runtime = this.runtimeOf(this.saved);
  }

  /** 서버 시작 때: 저장소 최신 파일을 저장값으로 (deploy 값은 이 빌드와 다르면 runtime 에 안 씀) */
  adoptRemote(remote: Partial<SettingsFiles>): Change[] {
    const p = this.propose(remote);
    if (p.errors.length > 0) throw new Error(`저장소 설정 검사 실패: ${p.errors.join(', ')}`);
    this.apply(p);
    return p.changes;
  }
}
