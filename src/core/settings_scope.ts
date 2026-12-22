/**
 * 게임 설정 파일(data/*.json)의 적용 범위·변경 비교 (어드민, RC-037). 서버와 어드민 화면이 같이 쓰는 순수 코드.
 *   live   = 서버만 쓰는 값 → 다음 경기부터 바로
 *   deploy = 브라우저 화면 코드에도 들어가는 값(이동·지도·이름·색·스킨 가격 등) → 재배포해야 화면과 맞는다
 * 새 설정 값을 화면에서도 읽게 되면 scopeOf 에 deploy 로 넣을 것.
 */
import { loadNet, type BrainNet } from './bot_brain.ts';
import { loadTypeBrains, type GameData } from './data.ts';

export const SETTING_FILES = {
  match: 'data/match.json',
  items: 'data/items.json',
  bots: 'data/bots.json',
  economy: 'data/economy.json',
  gear: 'data/gear.json',
  brain: 'data/bot_brain.json',
  typeBrains: 'data/bot_type_brains.json',
} as const;
export type SettingFile = keyof typeof SETTING_FILES;
export const FILE_KEYS = Object.keys(SETTING_FILES) as SettingFile[];

export type Scope = 'live' | 'deploy';
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type SettingsFiles = Record<SettingFile, Json>;

/** 경로(예: ['items','weapons','rifle','damage'])의 적용 범위. 화면 코드가 읽는 값만 deploy */
const CLIENT_ITEM_FIELDS = ['name', 'color', 'ammo', 'reload', 'time'];

export function scopeOf(file: SettingFile, path: readonly string[]): Scope {
  const [a, b] = path;
  switch (file) {
    case 'bots':
    case 'brain':
    case 'typeBrains':
      return 'live';
    case 'match':
      // 대기실 시간·봇 채우기·인원(대기실 메시지로 보냄)·자기장 단계(스냅숏으로 보냄)는 서버만
      if (a === 'lobbyCountdownSec' || a === 'readyCountdownSec' || a === 'fillWithBots' || a === 'endWhenHumansOut' || a === 'maxPlayers' || a === 'maxRooms' || a === 'botBudget' || a === 'minRoomBots') return 'live';
      // 배경음악 선택은 화면이 번들이 아니라 /api/status 로 받는다 (RC-051) → 재배포 없이 바로
      if (a === 'audio') return 'live';
      // 조준 보조도 화면이 /api/status 로 받는다 (RC-114) → 재배포 없이 다음 대기실부터
      if (a === 'player' && b === 'aimAssist') return 'live';
      // 사람 탄 퍼짐 배율은 서버 사격 판정만 읽는다 (RC-115)
      if (a === 'player' && b === 'humanSpreadMul') return 'live';
      if (a === 'player' && b === 'gunUpSec') return 'live'; // 화면은 연출 비트만 봄 (RC-167)
      // UFO 보급상자 설정은 서버만 읽는다 — 화면은 'ufo' 이벤트의 시각(t0~t3)만 보고 그린다 (RC-072)
      if (a === 'supplyDrop') return 'live';
      if (a === 'zone' && b !== 'startRadius') return 'live';
      return 'deploy';
    case 'items':
      // 이름·색·탄 종류·장전/회복 시간(화면 진행 막대)은 화면도 씀. 나머지 수치(피해·연사·사거리·스폰 비율 등)는 서버만
      // 아이템을 통째로 더하거나 빼면(경로 2단계 이하) 화면의 무기 번호 순서가 바뀌므로 deploy
      if (a === 'spawnWeights' || a === 'ammoWithWeapon') return 'live';
      if (path.length < 3) return 'deploy';
      return CLIENT_ITEM_FIELDS.includes(path[2]!) ? 'deploy' : 'live';
    case 'gear':
      // 등급 이름·색, 특성 이름·설명·등급·붙는 장비는 화면도 씀(주운 장비 이름 표시). 무게·효과·파밍 규칙·한도는 서버만
      // 특성을 통째로 더하거나 빼면(경로 2단계 이하) 이름 목록이 바뀌므로 deploy
      if (a === 'loot' || a === 'limits') return 'live';
      if (a !== 'traits') return 'deploy';
      if (path.length < 3) return 'deploy';
      // 효과 중 화면 예측·표시가 읽는 것(형님 이동 배율·온김에 맞고감 표시·장전 배율 막대)은 deploy (admin A4)
      // RC-065: 이동(moveMul·jumpMul·폭주·미끄러짐·즉흥형 범위)·헤드셋 듣기·발소리는 화면 예측·소리도 읽음
      // RC-069: 회복 쓰는 시간(진행 막대)·초록 화면은 화면이 읽음 (카페인 버프 배율은 SelfState.buff 로 받아서 live)
      if (path[2] === 'effects' && ['holdSpeedMul', 'revealOnHitSec', 'reloadMul', 'moveMul', 'jumpMul', 'burstMul', 'burstSec', 'burstCooldownSec', 'burstTurnRate', 'slideRate', 'randomSpeed', 'hearMul', 'useSec', 'tintScreen'].includes(path[3] ?? '')) return 'deploy';
      // RC-073: botValue 는 서버의 봇만 읽음
      return path[2] === 'weight' || path[2] === 'effects' || path[2] === 'botValue' ? 'live' : 'deploy';
    case 'economy':
      // 보상·가입 코인은 서버가 지급. 스킨 목록·가격·화폐 이름은 상점 화면도 씀
      return a === 'rewards' || a === 'signupCoins' ? 'live' : 'deploy';
  }
}

export interface Change {
  file: SettingFile;
  path: string[];
  from: Json | undefined;
  to: Json | undefined;
  scope: Scope;
}

const isObj = (v: unknown): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 두 JSON 의 바뀐 잎(leaf) 목록. 배열은 원소별, 두뇌 가중치는 한 덩어리로 */
export function diffJson(file: SettingFile, a: Json | undefined, b: Json | undefined, path: string[] = [], out: Change[] = []): Change[] {
  if (file === 'typeBrains' && path.length === 0) {
    const ao = isObj(a) ? a : {};
    const bo = isObj(b) ? b : {};
    for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) {
      if (JSON.stringify(ao[k]) !== JSON.stringify(bo[k])) out.push({ file, path: [k], from: ao[k] === undefined ? '(기본 두뇌)' : summarizeBrain(ao[k]), to: bo[k] === undefined ? '(기본 두뇌)' : summarizeBrain(bo[k]), scope: 'live' });
    }
    return out;
  }
  if (file === 'brain' && path.length === 0) {
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ file, path: ['(두뇌 가중치 파일)'], from: summarizeBrain(a), to: summarizeBrain(b), scope: 'live' });
    return out;
  }
  if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffJson(file, a[k], b[k], [...path, k], out);
  } else if (Array.isArray(a) && Array.isArray(b) && a.every((x) => !isObj(x)) && b.every((x) => !isObj(x)) && a.length === b.length) {
    a.forEach((x, i) => diffJson(file, x, b[i], [...path, String(i)], out));
  } else if (JSON.stringify(a) !== JSON.stringify(b)) {
    out.push({ file, path, from: a, to: b, scope: scopeOf(file, path) });
  }
  return out;
}

function summarizeBrain(v: Json | undefined): Json {
  const net = loadNet(v);
  return net ? `${net.layers.map((l) => l.outSize).join('→')} · ${net.note ?? ''}` : '(학습 전)';
}

export function toGameData(files: SettingsFiles): GameData {
  return {
    match: files.match as unknown as GameData['match'],
    items: files.items as unknown as GameData['items'],
    bots: files.bots as unknown as GameData['bots'],
    economy: files.economy as unknown as GameData['economy'],
    gear: files.gear as unknown as GameData['gear'],
    brain: loadNet(files.brain) as BrainNet | null,
    typeBrains: loadTypeBrains(files.typeBrains),
  };
}

/** 유형별 두뇌: 유형마다 한 줄 (없으면 {}) */
function typeBrainsText(v: Json): string {
  const entries = Object.entries((v ?? {}) as Record<string, Json>);
  return entries.length === 0 ? '{}' : `{\n${entries.map(([k, n]) => `  ${JSON.stringify(k)}: ${JSON.stringify(n)}`).join(',\n')}\n}`;
}

/** 저장 형식: 두뇌는 한 줄(숫자 2천여 개), 나머지는 2칸 들여쓰기 */
export function serialize(file: SettingFile, v: Json): string {
  return (file === 'brain' ? JSON.stringify(v) : file === 'typeBrains' ? typeBrainsText(v) : JSON.stringify(v, null, 2)) + '\n';
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * base 에 next 의 '바로 적용(live)' 값만 덮어쓴 결과. deploy 값은 base 그대로.
 * 쓰임: 서버가 실제로 쓰는 값 = 배포된 값(base) + 어드민·저장소의 live 값 (deploy 값은 재배포 전까지 화면과 맞춰 둔다)
 */
export function overlayLive(file: SettingFile, base: Json, next: Json, path: string[] = []): Json {
  if (file === 'brain' || file === 'bots' || file === 'typeBrains') return clone(next);
  if (isObj(base) && isObj(next)) {
    const out: Record<string, Json> = { ...base };
    for (const k of Object.keys(next)) {
      if (k in base) out[k] = overlayLive(file, base[k]!, next[k]!, [...path, k]);
      else if (scopeOf(file, [...path, k]) === 'live') out[k] = clone(next[k]!);
    }
    return out;
  }
  return scopeOf(file, path) === 'live' ? clone(next) : base;
}
