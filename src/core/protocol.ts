/**
 * 서버 ↔ 클라이언트 메시지 (JSON over WebSocket).
 * 서버 권위: 클라이언트는 입력만 보내고, 서버가 상태 스냅숏과 이벤트를 보낸다.
 */
import type { Action, EndReason, GameEvent, InvRequest, InvSlot, Item, ItemKind, Match, Player, Ufo, Vehicle } from './match.ts';
import { ACTIONS, aliveCount, heldId, isGunUp } from './match.ts';
import type { LifeState } from './movement.ts';
import type { AmmoType } from './data.ts';
import { cleanNickname } from './account.ts';
import { effectsOf } from './gear.ts';

export const PROTOCOL_VERSION = 33;
/** 조준 상하 각 한계 (라디안) */
export const MAX_PITCH = 1.45;

// ---- 클라이언트 → 서버 ----
/** 접속 환경: 웹(브라우저 탭) / 앱(홈 화면 PWA), PC / 모바일. 클라이언트가 스스로 알리는 값이라 기록에만 쓴다 */
export interface ClientInfo {
  kind: 'web' | 'app';
  device: 'pc' | 'mobile';
}

/** 친구 방 코드에 쓰는 글자 (RC-067): 헷갈리는 0·O·1·I·L 빼고 */
export const ROOM_CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LEN = 6;

/** 방 코드 정리: 대문자·공백 제거. 형식이 아니면 '' */
export function cleanRoomCode(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.toUpperCase().replace(/[\s-]/g, '');
  return s.length === ROOM_CODE_LEN && [...s].every((ch) => ROOM_CODE_CHARS.includes(ch)) ? s : '';
}

/** 어느 방에 들어갈지 (RC-067): 빠른 매칭 · 친구 방 만들기(봇 채우기 여부) · 코드로 참가 */
export type JoinIntent = { mode: 'quick' } | { mode: 'create'; bots: boolean } | { mode: 'code'; code: string };

export type ClientMsg =
  /** token: 로그인한 회원의 세션 토큰 (있으면 서버가 계정 닉네임을 이름으로 쓴다). join 이 없으면 빠른 매칭 */
  | { t: 'hello'; v: number; name: string; client: ClientInfo; token?: string; join?: JoinIntent }
  /** 친구 방: 방장이 경기 시작 (RC-067) */
  | { t: 'begin' }
  /** 친구 방: 방장이 빈 자리 봇 채우기를 켜고 끔 (RC-067) */
  | { t: 'roomBots'; bots: boolean }
  /** 대기실 준비 / 준비 취소 */
  | { t: 'ready'; ready: boolean }
  /** 진행 중인 경기를 관전 */
  | { t: 'spectate' }
  /** 경기 도중 나가기 (탈락 처리 후 대기실로) */
  | { t: 'leave' }
  /** vt = 이 입력을 보낼 때 화면이 다른 사람을 그리던 경기 시각 (지연 보정, RC-059) */
  | { t: 'input'; seq: number; mx: number; mz: number; yaw: number; pitch: number; fire: boolean; sprint: boolean; act?: Action[]; pose?: number; vt?: number; ads?: number }
  /** 서버 ping 에 바로 답함 (왕복 지연 재기, RC-059) */
  | { t: 'pong'; n: number }
  /** 가방(인벤토리) 요청: 버리기·회복 바로 쓰기·총 칸 바꾸기 (F 단계, RC-070) */
  | ({ t: 'inv' } & InvRequest);

// ---- 서버 → 클라이언트 ----
export interface RosterInfo {
  id: number;
  name: string;
  color: number;
  bot: boolean;
  /** 사람의 접속 환경 (화면에 🖥️/📱 로 표시). 봇·알 수 없으면 없음 */
  client?: ClientInfo;
  /** 회원이 장착한 스킨 id (data/economy.json). 게스트·봇·기본 스킨이면 없음 */
  skin?: string;
  /** 회원이 고른 캐릭터 id (`characters.ts`, RC-173). 게스트·봇·안 고른 사람은 없음 */
  character?: string;
  /** 주먹 특성 (RC-062, 모두에게 공개 — gear_design §4.5 Q3). 장비 스위치가 꺼져 있으면 없음 */
  fist?: string;
}

/** 대기실에 보이는 접속자 상태: 대기 중 · 준비 완료 · 경기 중(생존) · 경기 중(탈락) */
export type LobbyState = 'waiting' | 'ready' | 'alive' | 'dead';

export interface LobbyPlayer {
  /** 접속 번호 (welcome 의 id 와 같으면 나) */
  id: number;
  name: string;
  state: LobbyState;
  /** 접속 환경 (대기실 목록의 🖥️/📱) */
  client?: ClientInfo;
}

export interface LobbyInfo {
  players: LobbyPlayer[];
  countdown: number | null;
  matchRunning: boolean;
  maxPlayers: number;
  /** 방 번호 (RC-066 — 방이 여러 개라 화면에 '방 n' 으로 표시) */
  room: number;
  /** 친구 방이면 (RC-067): 코드 · 방장 접속 번호 · 빈 자리 봇 채우기 */
  friend?: { code: string; hostId: number | null; bots: boolean };
  /** 새 경기 시작을 잠시 멈춘 이유 (RC-068 — 서버 업데이트를 기다리는 중). 있으면 카운트다운이 0 에서 멈춰 있다 */
  hold?: string;
  /** 진행 중인 경기 요약 (경기가 없으면 null) */
  match: { time: number; aliveHumans: number; aliveBots: number; ended: boolean } | null;
}

export interface SelfState {
  ack: number;
  /** trait = 내 장비의 특성 (RC-062 — 나에게만 오는 메시지라 넣어도 된다) */
  /** magTrait = 지금 탄창의 병맛 탄약 특성 (E 단계, RC-069) */
  /** brk = 고장까지 남은 탄창 수(반품 들어온), used = 다 쓴 탄창 수(무료체험) — 가방 '현재 상태' (F 단계) */
  weapons: ({ id: string; mag: number; trait?: string; magTrait?: string; brk?: number; used?: number } | null)[];
  melee: string | null;
  meleeTrait?: string;
  fistTrait?: string;
  /** 병맛 장비 D 단계 (RC-065): 조끼 특성·헬멧·신발, 신발 상태(폭주 남은 시간·재충전, 미끄러지는 속도) — 예측 보정용 */
  armorTrait?: string;
  helmet?: string;
  helmetTrait?: string;
  shoes?: string;
  shoesTrait?: string;
  shoeRoll?: number;
  burst?: [number, number];
  mv?: [number, number];
  /** 폭발에 날아가는 수평 속도 (S3) — 있을 때만 */
  kv?: [number, number];
  slot: number;
  ammo: Record<AmmoType, number>;
  /** 회복 아이템 개수 — 키는 items.heals id 또는 병맛 회복 특성 id (E 단계) */
  heals: Record<string, number>;
  /** 병맛 탄약 줄 (탄 종류별, 다음 장전부터 차례로 — E 단계, 있을 때만) */
  ammoQ?: Partial<Record<AmmoType, string[]>>;
  /** 쓰는 중인 회복 아이템 키 (E 단계 — 초록 화면 등) */
  healRef?: string;
  /** 이동 버프 [배율, 남은 초, 반동 배율, 반동 남은 초] (카페인 — 예측용, 있을 때만) */
  buff?: [number, number, number, number];
  /** 시간당 회복 남은 초 (있을 때만) */
  hot?: number;
  /** 가방 '현재 상태' (F 단계, 있을 때만): 뽁뽁이 남은 무효 · 택배 상자 맞은 횟수 · 근접 무기로 맞힌 횟수 */
  negate?: number;
  vestHits?: number;
  meleeHits?: number;
  armor: string | null;
  reload: number;
  heal: number;
  /** 줍는 중 남은 시간(초, RC-058) — 예측 속도·줍기 막대 */
  pick: number;
  kills: number;
  /** 세로 속도 (예측 보정용) */
  vy: number;
  /** 서버가 정한 내 자세 (예측 보정용, RC-054) */
  pose: number;
  /** 스스로 쓰러짐 (RC-146): [남은 누워 있는 초, 다시 쓸 때까지 초] — 예측 보정용, 있을 때만(반올림 안 함) */
  flop?: [number, number];
  /** 타고 있는 차 (RC-085 V1b): [차 id, 자리, x, z, y, yaw, speed, 로켓 연료(RC-088, 없으면 0)] — 운전자 예측 보정용(반올림 안 함) */
  veh?: [number, number, number, number, number, number, number, number];
}

export interface Snapshot {
  t: 'snap';
  time: number;
  phase: Match['phase'];
  alive: number;
  plane: [number, number, number];
  /** [x, z, r, toX, toZ, toR, stage(0 대기/1 축소/2 끝), timer, phase] */
  zone: number[];
  /** 플레이어마다 PLAYER_FIELDS 개씩 평탄화: id, x, z, alt, yaw, hp, life, weapon, armorLevel, pitch(조준 상하 각 — 캐릭터 머리·총 방향 표시용), pose(0 서기·1 앉기·2 엎드리기, RC-054) */
  p: number[];
  /** 지난 스냅숏 뒤 바뀐 차만 (RC-085): 차마다 VEH_FIELDS 개 — vehRow. 없어진 차는 vehBoom 사건으로 */
  v?: number[];
  ev: GameEvent[];
  me?: SelfState;
}

export interface ResultRow {
  id: number;
  name: string;
  bot: boolean;
  placement: number;
  kills: number;
  damage: number;
}

export type ServerMsg =
  | { t: 'welcome'; v: number; id: number }
  /** 왕복 지연 재기 (RC-059): 받으면 바로 pong. rtt = 서버가 잰 지난 왕복 지연(ms, 화면 표시용) */
  | { t: 'ping'; n: number; rtt: number }
  | { t: 'error'; message: string }
  | ({ t: 'lobby' } & LobbyInfo)
  /** ufos = 이미 보낸 UFO 보급상자 (경기 중에 들어온 사람·관전자용, RC-072) */
  | { t: 'start'; seed: number; roster: RosterInfo[]; items: Item[]; you: number | null; plane: [number, number, number, number]; ufos?: Ufo[]; vehicles?: number[]; barrelsGone?: number[]; helmets?: [number, string | null][] }
  | Snapshot
  | { t: 'end'; winner: number | null; reason: EndReason; results: ResultRow[] }
  /** 경기 보상 (회원에게만, end 바로 뒤): 이번에 받은 코인과 내역, 새 잔액 */
  | { t: 'reward'; coins: number; participation: number; kills: number; placement: number; total: number }
  /** 방금 주운 장비의 정체 (RC-062, 주운 사람에게만) */
  | { t: 'gear'; kind: ItemKind; ref: string; trait: string }
  /** 경기 중 참가자 정보가 바뀜 (RC-066: 늦게 온 사람이 수송기의 봇 자리를 이어받음) — 이름표·처치 알림·스킨을 고친다 */
  | { t: 'roster'; entry: RosterInfo }
  /** 화면을 바꾸지 않는 짧은 알림 (RC-067 — 예: 봇 없이 시작하려면 2명 이상) */
  | { t: 'notice'; message: string };

export const PLAYER_FIELDS = 12;
/** 차 한 대: id, 종류 번호(match.vehicles.kinds 순서), x, z, y, yaw, speed, hp, 운전자 id(0 = 빔), 동승자 id(0 = 빔), 로켓 연료(초, 0.1 단위 — 로켓 없으면 0, RC-088), 뿜는 중(1/0, RC-088) */
export const VEH_FIELDS = 12;

/** 차종 번호표 (kinds 의 키 순서) */
export function vehicleKinds(m: Pick<Match, 'data'>): string[] {
  return Object.keys(m.data.match.vehicles?.kinds ?? {});
}

function vehRow(m: Match, v: Vehicle): number[] {
  return [v.id, vehicleKinds(m).indexOf(v.kind), r2(v.x), r2(v.z), r2(v.y), Math.round(v.yaw * 1000) / 1000, r2(v.speed), Math.ceil(Math.max(0, v.hp)), v.seats[0] ?? 0, v.seats[1] ?? 0, Math.round((v.fuel ?? 0) * 10) / 10, v.thrust ? 1 : 0];
}

/** 시작 메시지용: 지금 있는 차 전부 */
export function vehicleList(m: Match): number[] {
  return m.vehicles.flatMap((v) => vehRow(m, v));
}

/** 차마다 마지막으로 스냅숏에 실어 보낸 값 — 바뀐 차만 다시 보낸다 (멈춘 차는 0바이트) */
const sentVeh = new WeakMap<Vehicle, string>();
export const LIFE_CODES: readonly LifeState[] = ['plane', 'air', 'ground', 'dead'];

const r2 = (v: number) => Math.round(v * 100) / 100;

/** 스냅숏의 '든 것' 번호표: 총 id 들 다음에 근접 무기 id 들 */
export function weaponIndex(m: Pick<Match, 'data'>): string[] {
  return [...Object.keys(m.data.items.weapons), ...Object.keys(m.data.items.melee)];
}

/**
 * 병맛 장비 연출 비트 (RC-065, 모두에게 — '쓸 때 연출' §1.6): 1 무지개 꼬리(퇴근 5분 전 폭주·점프 신발로 공중) · 2 반짝임 · 4 조용한 발 · 8 큰 발소리.
 * 장비 정체(특성 id)는 보내지 않는다
 */
/** 연출 비트 32 = 스스로 쓰러져 누워 있음 (RC-146 — 장비 스위치와 무관하게, 화면이 흐물 쓰러짐을 그림). 16 은 화면이 착지 보호에 씀 */
export const FLOP_BIT = 32;
/** 연출 비트 64 = 총을 앞으로 내밀고 있음 (견착·조준·쏜 직후, RC-167). 꺼져 있으면 앞에총 */
export const AIM_BIT = 64;

export function gearFxBits(m: Match, pl: Player): number {
  if (!m.data.match.features?.gear || pl.life !== 'ground') return 0;
  const s = effectsOf(m.data.gear, pl.shoesTrait);
  const h = effectsOf(m.data.gear, pl.helmetTrait);
  let b = 0;
  const moving = pl.input.mx !== 0 || pl.input.mz !== 0;
  // 무지개: 폭주 중 달리는 동안 · 점프 신발로 올라가는 동안만 (§5.3 Q4 '발동 중일 때만')
  if ((pl.burstLeft > 0 && pl.input.sprint && moving) || ((pl.vy ?? 0) > 0 && s.jumpMul > 1)) b |= 1;
  if (s.glow || h.glow) b |= 2; // 반짝임은 '멀리서도 보임'이 약점이라 늘
  // 발소리는 걸을 때만 (서 있을 때 신발 정체가 드러나지 않게)
  if (moving && s.footstepMul < 0.5) b |= 4;
  if (moving && s.footstepMul > 1.5) b |= 8;
  return b;
}

export function buildSnapshot(m: Match, events: GameEvent[]): Omit<Snapshot, 'me'> {
  const z = m.zone;
  const weapons = weaponIndex(m);
  // 첫 안전 구역은 잠시 숨긴다 (서버만 안다 → 클라이언트가 미리 볼 수 없다)
  const zc = m.data.match.zone;
  const hideNext = z.phase === 0 && z.stage === 'wait' && (zc.phases[0]?.waitSec ?? 0) - z.timer < zc.firstRevealSec;
  const [tx, tz, tr] = hideNext ? [z.x, z.z, z.r] : [z.toX, z.toZ, z.toR];
  const p: number[] = [];
  for (const pl of m.players) {
    p.push(
      pl.id,
      r2(pl.x),
      r2(pl.z),
      r2(pl.alt),
      r2(pl.yaw),
      Math.ceil(Math.max(0, pl.hp)),
      LIFE_CODES.indexOf(pl.life),
      pl.life === 'ground' ? weapons.indexOf(heldId(pl)) : -1,
      pl.armor ? m.data.items.armor[pl.armor]!.level : 0,
      r2(pl.pitch),
      pl.pose,
      gearFxBits(m, pl) | (pl.flopLeft > 0 ? FLOP_BIT : 0) | (isGunUp(m, pl) ? AIM_BIT : 0),
    );
  }
  const v: number[] = [];
  for (const veh of m.vehicles) {
    const row = vehRow(m, veh);
    const key = row.join(',');
    if (sentVeh.get(veh) === key) continue;
    sentVeh.set(veh, key);
    v.push(...row);
  }
  return {
    t: 'snap',
    time: r2(m.time),
    phase: m.phase,
    alive: aliveCount(m),
    plane: [r2(m.plane.x), r2(m.plane.z), r2(m.plane.t / m.plane.duration)],
    zone: [r2(z.x), r2(z.z), r2(z.r), r2(tx), r2(tz), r2(tr), z.stage === 'wait' ? 0 : z.stage === 'shrink' ? 1 : 2, r2(z.timer), z.phase],
    p,
    ...(v.length ? { v } : {}),
    ev: events,
  };
}

export function selfState(p: Player, ack: number, m?: Match): SelfState {
  const veh = m && p.vehicle !== null ? m.vehicles.find((x) => x.id === p.vehicle) : undefined;
  return {
    ...(veh ? { veh: [veh.id, p.seat, veh.x, veh.z, veh.y, veh.yaw, veh.speed, veh.fuel ?? 0] as [number, number, number, number, number, number, number, number] } : {}),
    ack,
    // 효과용 상태(탄 걸림 남은 발 수·고장 탄창 등)는 보내지 않는다 — 정체만
    weapons: p.weapons.map((w) =>
      w ? { id: w.id, mag: w.mag, ...(w.trait ? { trait: w.trait } : {}), ...(w.magTrait ? { magTrait: w.magTrait } : {}), ...(w.breakAt !== undefined ? { brk: Math.max(0, w.breakAt - (w.magsUsed ?? 0)) } : {}), ...(w.trait && w.magsUsed ? { used: w.magsUsed } : {}) } : null,
    ),
    melee: p.melee,
    ...(p.meleeTrait ? { meleeTrait: p.meleeTrait } : {}),
    ...(p.fistTrait ? { fistTrait: p.fistTrait } : {}),
    // 헬멧·조끼·신발 (RC-065) — 예측에 필요한 신발 상태 포함
    ...(p.armorTrait ? { armorTrait: p.armorTrait } : {}),
    ...(p.helmet ? { helmet: p.helmet, ...(p.helmetTrait ? { helmetTrait: p.helmetTrait } : {}) } : {}),
    ...(p.shoes ? { shoes: p.shoes, ...(p.shoesTrait ? { shoesTrait: p.shoesTrait } : {}), shoeRoll: p.shoeRoll } : {}),
    // 폭주 타이머는 반올림하지 않는다 — 끝나는 틱이 한 틱만 달라도 ×5 속도라 예측이 1m 넘게 어긋남
    ...(p.burstLeft > 0 || p.burstCd > 0 ? { burst: [p.burstLeft, p.burstCd] as [number, number] } : {}),
    ...(p.mvx !== undefined ? { mv: [r2(p.mvx), r2(p.mvz ?? 0)] as [number, number] } : {}),
    slot: p.slot,
    ammo: { ...p.ammo },
    heals: { ...p.heals },
    // 병맛 회복·탄약 (E 단계) — 나에게만 가는 메시지
    ...ammoQueue(p),
    ...(p.healRef && p.healLeft > 0 ? { healRef: p.healRef } : {}),
    ...(p.buffLeft > 0 || p.afterLeft > 0 ? { buff: [p.buffMul, p.buffLeft, p.afterMul, p.afterLeft] as [number, number, number, number] } : {}),
    ...(p.hotLeft > 0 ? { hot: r2(p.hotLeft) } : {}),
    ...(p.negateLeft > 0 ? { negate: p.negateLeft } : {}),
    ...(p.armorHits > 0 ? { vestHits: p.armorHits } : {}),
    ...(p.meleeHits > 0 && p.meleeTrait ? { meleeHits: p.meleeHits } : {}),
    armor: p.armor,
    reload: r2(Math.max(0, p.reloadLeft)),
    heal: r2(Math.max(0, p.healLeft)),
    pick: r2(Math.max(0, p.pickLeft)),
    kills: p.kills,
    vy: r2(p.vy),
    ...((p.kvx ?? 0) !== 0 || (p.kvz ?? 0) !== 0 ? { kv: [r2(p.kvx ?? 0), r2(p.kvz ?? 0)] as [number, number] } : {}),
    pose: p.pose,
    ...(p.flopLeft > 0 || p.flopReady > 0 ? { flop: [p.flopLeft, p.flopReady] as [number, number] } : {}),
  };
}

function ammoQueue(p: Player): { ammoQ?: Partial<Record<AmmoType, string[]>> } {
  const q: Partial<Record<AmmoType, string[]>> = {};
  let any = false;
  for (const [k, v] of Object.entries(p.ammoQ) as [AmmoType, string[]][]) {
    if (v.length) {
      q[k] = [...v];
      any = true;
    }
  }
  return any ? { ammoQ: q } : {};
}

export function results(m: Match): ResultRow[] {
  return m.players
    .map((p) => ({ id: p.id, name: p.name, bot: p.bot, placement: p.placement || 1, kills: p.kills, damage: Math.round(p.damageDealt) }))
    .sort((a, b) => a.placement - b.placement);
}

/** 가방 칸 이름 검사 (회복 키는 40자까지 — 실제로 가졌는지는 서버 match 가 본다) */
function isInvSlot(s: string): s is InvSlot {
  if (['gun0', 'gun1', 'melee', 'helmet', 'armor', 'shoes'].includes(s)) return true;
  if (s.startsWith('heal:')) return s.length > 5 && s.length <= 45;
  return s === 'ammo:light' || s === 'ammo:heavy' || s === 'ammo:shell';
}

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);

/** 신뢰할 수 없는 클라이언트 메시지를 검증한다. 잘못되면 null. */
export function parseClientMsg(raw: string): ClientMsg | null {
  if (raw.length > 2048) return null;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof o !== 'object' || o === null) return null;
  const m = o as Record<string, unknown>;
  if (m.t === 'hello') {
    // 봇 접두어([BOT])로 시작하는 이름은 접두어를 떼어 봇으로 오인되지 않게 한다
    const name = typeof m.name === 'string' ? cleanNickname(m.name) : '';
    const ci = typeof m.client === 'object' && m.client !== null ? (m.client as Record<string, unknown>) : {};
    const client: ClientInfo = { kind: ci.kind === 'app' ? 'app' : 'web', device: ci.device === 'mobile' ? 'mobile' : 'pc' };
    const token = typeof m.token === 'string' && /^[0-9a-f]{64}$/.test(m.token) ? m.token : undefined;
    const j = typeof m.join === 'object' && m.join !== null ? (m.join as Record<string, unknown>) : null;
    let join: JoinIntent | undefined;
    if (j?.mode === 'create') join = { mode: 'create', bots: j.bots !== false };
    else if (j?.mode === 'code') {
      const code = cleanRoomCode(j.code);
      join = code ? { mode: 'code', code } : { mode: 'code', code: '' };
    }
    return { t: 'hello', v: typeof m.v === 'number' ? m.v : 0, name: name || '이름없음', client, ...(token ? { token } : {}), ...(join ? { join } : {}) };
  }
  if (m.t === 'begin') return { t: 'begin' };
  if (m.t === 'roomBots') return { t: 'roomBots', bots: m.bots === true };
  if (m.t === 'ready') return { t: 'ready', ready: m.ready === true };
  if (m.t === 'spectate') return { t: 'spectate' };
  if (m.t === 'leave') return { t: 'leave' };
  if (m.t === 'inv') {
    if (m.op === 'swap') return { t: 'inv', op: 'swap' };
    if (m.op === 'use') return typeof m.key === 'string' && m.key.length <= 40 ? { t: 'inv', op: 'use', key: m.key } : null;
    if (m.op === 'drop') return typeof m.slot === 'string' && isInvSlot(m.slot) ? { t: 'inv', op: 'drop', slot: m.slot } : null;
    return null;
  }
  if (m.t === 'pong') {
    const n = num(m.n, 0, Number.MAX_SAFE_INTEGER);
    return n === null ? null : { t: 'pong', n: Math.floor(n) };
  }
  if (m.t === 'input') {
    const seq = num(m.seq, 0, Number.MAX_SAFE_INTEGER);
    const mx = num(m.mx, -1, 1);
    const mz = num(m.mz, -1, 1);
    const yaw = num(m.yaw, -1e6, 1e6);
    const pitch = num(m.pitch ?? 0, -MAX_PITCH, MAX_PITCH);
    if (seq === null || mx === null || mz === null || yaw === null || pitch === null) return null;
    const act = Array.isArray(m.act) ? (m.act.filter((a) => ACTIONS.includes(a as Action)).slice(0, 6) as Action[]) : undefined;
    const pose = m.pose === 1 || m.pose === 2 ? m.pose : 0;
    const ads = m.ads === 1 || m.ads === 2 ? m.ads : 0; // 사격 방식 (RC-103)
    const vt = m.vt === undefined ? null : num(m.vt, 0, 1e7);
    return { t: 'input', seq: Math.floor(seq), mx, mz, yaw, pitch, fire: m.fire === true, sprint: m.sprint === true, ...(act?.length ? { act } : {}), ...(pose ? { pose } : {}), ...(ads ? { ads } : {}), ...(vt !== null ? { vt } : {}) };
  }
  return null;
}
