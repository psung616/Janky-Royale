/**
 * 한 판(매치)의 권위 시뮬레이션. 서버에서 고정 dt 로 돌린다 (PRINCIPLES 3·4).
 * 흐름: 수송기 탑승 → 강하 → 파밍·전투 → 자기장 축소 → 최후의 1인.
 * 사람 플레이어의 입력은 서버가 player.input / player.actions 에 넣고, 봇은 bots.ts 가 채운다.
 */
import { FISTS, type AmmoType, type GameData } from './data.ts';
import { spawnBarrels, removeBarrel, type Barrel } from './gas_barrels.ts';
import { generateMap, raycast, rayCylinder, isBlocked, hasLineOfSight, groundHeight, terrainAt, type MapData } from './map.ts';
import { aimModeMods, aimSpreadMode, humanSpreadMulOf, stepBody, type LifeState } from './movement.ts';
import { bodyCapsules, BROAD_HEIGHT, BROAD_RADIUS, gunShape, hitboxConfig, type HeldShape, PART_HEAD, PART_KEYS, PART_TORSO, rayBody, type Capsule, type Part } from './hitbox.ts';
import { flopTick } from './flop.ts';
import { poseChangeSec, poseDims, posturesOn, resolvePose, POSE_PRONE, POSE_STAND, type Pose } from './posture.ts';
import { createRng, weightedPick, type Rng } from './rng.ts';
import { createZone, isOutsideZone, stepZone, type ZoneState } from './zone.ts';
import { createBrain, thinkBot, type BotBrain } from './bots.ts';
import { rayVehicle, seatPos, stepVehicle, type VehicleBody, type VehicleKindConfig } from './vehicle.ts';
import { effectsOf, GEAR_RNG_SALT, gearSlotOf, healDefOf, magSizeOf, moveMods, normalTrait, pickTrait, pickTraitOf, type GearEffects } from './gear.ts';

export type { LifeState } from './movement.ts';

/** helmet·shoes = 병맛 장비 D 단계(RC-065) — 장비 스위치가 켜졌을 때만 바닥에 나온다 */
export type ItemKind = 'weapon' | 'ammo' | 'armor' | 'heal' | 'melee' | 'helmet' | 'shoes';
/** attack = 클릭 한 번 (RC-055: 근접·주먹은 클릭마다 한 번씩 휘두른다 — 30Hz 입력 사이의 짧은 클릭도 놓치지 않게 행동으로 보냄) */
/** 가방(인벤토리)에서 고른 칸 (F 단계, RC-070): 총 칸 2 · 근접 · 헬멧 · 조끼 · 신발 · 회복(키) · 탄약(종류) */
export type InvSlot = 'gun0' | 'gun1' | 'melee' | 'helmet' | 'armor' | 'shoes' | `heal:${string}` | `ammo:${AmmoType}`;
/** 가방 요청: 버리기 · 회복 바로 쓰기 · 총 두 칸 바꾸기. 서버가 검사한다 */
export type InvRequest = { op: 'drop'; slot: InvSlot } | { op: 'use'; key: string } | { op: 'swap' };
/** 한 사람이 쌓아 둘 수 있는 가방 요청 수 (넘치면 버림) */
export const MAX_INV_QUEUE = 4;

export type Action = 'jump' | 'pickup' | 'reload' | 'heal' | 'slot1' | 'slot2' | 'slot3' | 'attack' | 'flop';
export const ACTIONS: readonly Action[] = ['jump', 'pickup', 'reload', 'heal', 'slot1', 'slot2', 'slot3', 'attack', 'flop'];

export interface PlayerInput {
  seq: number;
  mx: number;
  mz: number;
  /** 바라보는 방향. 앞 = (sin yaw, cos yaw) */
  yaw: number;
  /** 조준 상하 각(라디안, 위 +). 총알 방향 = (sin yaw·cos pitch, sin pitch, cos yaw·cos pitch) */
  pitch: number;
  fire: boolean;
  sprint: boolean;
  /** 원하는 자세 (RC-054) — 서버가 resolvePose 로 정한다 */
  pose?: number;
  /** 사격 방식 (RC-103): 0 그냥 · 1 견착 · 2 조준. 봇은 없음(0) */
  ads?: number;
  /** 이 입력을 보낼 때 화면이 다른 사람을 그리던 경기 시각 (지연 보정, RC-059). 봇·옛 화면은 없음 */
  vt?: number;
}

export interface WeaponSlot {
  id: string;
  mag: number;
  /** 병맛 장비 특성 (RC-062, 장비 스위치가 꺼져 있으면 없음) */
  trait?: string;
  /** 특성 효과용 상태 (C 단계, RC-064 — 서버만, 통신에 안 나감): 다 쓴 탄창 수·다음 탄 걸림까지 발 수·고장 나는 탄창·연사 퍼짐·사용 가능 시각·새는 탄 */
  magsUsed?: number;
  jamIn?: number;
  breakAt?: number;
  bloom?: number;
  lockUntil?: number;
  drain?: number;
  /** 지금 탄창에 든 병맛 탄약 특성 (E 단계, RC-069 — 장전할 때 탄약 줄에서 하나 꺼냄. 내 화면에만 보냄) */
  magTrait?: string;
}

export interface Item {
  id: number;
  kind: ItemKind;
  ref: string;
  amount: number;
  x: number;
  z: number;
  /** 놓인 높이 (층 바닥) */
  y: number;
  /**
   * 특성 — RC-104 부터 바닥 아이템 모두 공개(사용자 결정: 줍기 전에도 이름·특성이 보임, gear_design §8.1).
   * 서버 판정은 여전히 Match.traits 가 원본이고, 이 칸은 화면 표시용 사본이다. 봇은 읽지 않는다(B15)
   */
  trait?: string;
  /** UFO 보급상자에서 나온 아이템 (RC-072 — 바닥에 초록 테두리. 특성은 RC-104 부터 공개) */
  supply?: true;
}

/**
 * UFO 보급상자 하나 (RC-072, gear_design §11). 화면은 시각만으로 UFO·상자 위치를 계산한다(매 틱 보내지 않음):
 * t0 등장(from 에서) → t1 떨어질 곳 위 heightM 에 멈춤·빛기둥 → t2 상자 착지·열림 → t3 UFO 떠남
 */
export interface Ufo {
  id: number;
  x: number;
  z: number;
  /** 착지 높이 (땅) */
  y: number;
  fromX: number;
  fromZ: number;
  h: number;
  t0: number;
  t1: number;
  t2: number;
  t3: number;
  landed: boolean;
}
/** 보급상자 위치 전용 난수 소금 — m.rng·m.gearRng 순서를 바꾸지 않는다 */
export const DROP_RNG_SALT = 0x0f0d_ab1e;
/** 차 배치 전용 난수 소금 (RC-085) — 다른 난수 순서를 바꾸지 않는다 */
export const VEH_RNG_SALT = 0x0ca7_0b1e;

/** 병맛 차량 하나 (RC-085, terrain_vehicle_plan §5). 움직임 상태는 VehicleBody(vehicle.ts) */
export interface Vehicle extends VehicleBody {
  id: number;
  /** match.vehicles.kinds 의 키 */
  kind: string;
  hp: number;
  /** 자리마다 탄 사람 id (0 = 운전) */
  seats: (number | null)[];
  /** 마지막으로 차를 맞힌 사람 (폭발 처치 기록용) */
  lastHitBy: number | null;
  /** 치인 사람 id → 다시 치일 수 있는 시각 */
  ramCd: Map<number, number>;
  /** 이번 틱에 로켓을 뿜었나 (RC-088 — 스냅숏 줄로 화면 불꽃·소리) */
  thrust?: boolean;
}

export interface Player {
  id: number;
  name: string;
  bot: boolean;
  color: number;
  life: LifeState;
  x: number;
  z: number;
  alt: number;
  /** 세로 속도 (점프·낙하) */
  vy: number;
  yaw: number;
  /** 조준 상하 각 */
  pitch: number;
  hp: number;
  armor: string | null;
  /** 병맛 장비 D 단계 (RC-065): 조끼 특성·헬멧·신발, 조끼 맞은 횟수(택배 상자)·남은 무효(뽁뽁이)·만보기 거리·즉흥형 속도 */
  armorTrait: string | null;
  helmet: string | null;
  helmetTrait: string | null;
  shoes: string | null;
  shoesTrait: string | null;
  shoeRoll: number;
  armorHits: number;
  negateLeft: number;
  walkAcc: number;
  burstLeft: number;
  burstCd: number;
  /** 미끄러지는 신발의 실제 속도 (stepBody 가 씀, 없으면 바로 멈춤) */
  mvx?: number;
  mvz?: number;
  /** 폭발에 날아가는 수평 속도 (S3, stepBody 가 씀) */
  kvx?: number;
  kvz?: number;
  /** 지금 자세 (RC-054): 0 서기 · 1 앉기 · 2 엎드리기 */
  pose: Pose;
  /** 지금 사격 방식 (RC-103, 땅에서 걸어 다닐 때만 — 차·공중이면 0) */
  ads: number;
  /** 견착·조준(ads 0 아님)을 시작한 경기 시각 (RC-105 — 퍼짐은 settleSec 뒤부터) */
  aimSince: number;
  weapons: [WeaponSlot | null, WeaponSlot | null];
  /** 근접 무기 칸 (null = 맨손) */
  melee: string | null;
  /** 근접 무기·주먹의 특성 (RC-062). 주먹 특성은 경기 시작 때 정해지고 모두에게 공개(§4.5 Q3) */
  meleeTrait: string | null;
  fistTrait: string | null;
  /** 근접 무기로 맞힌 횟수 (반품 들어온 — breakAfterHits) */
  meleeHits: number;
  /** 이 시각에 자기장 안 안전한 땅으로 순간이동 (자기장 안내견 — 0 = 없음) */
  teleportAt: number;
  /** 0·1 = 총 칸, 2 = 근접 칸 */
  slot: 0 | 1 | 2;
  ammo: Record<AmmoType, number>;
  /** 병맛 탄약 (E 단계, RC-069): 탄 종류별로 다음 장전 탄창에 붙을 특성 줄 (먼저 주운 것부터) */
  ammoQ: Record<AmmoType, string[]>;
  /** 회복 아이템별 개수 — 키는 items.heals id(정상) 또는 병맛 회복 특성 id (E 단계) */
  heals: Record<string, number>;
  /** 회복 효과 (E 단계): 이동 버프(카페인)·끝난 뒤 둔화·시간당 회복(남은 초·1초당 양·자투리) */
  buffMul: number;
  buffLeft: number;
  afterMul: number;
  afterLeft: number;
  hotRate: number;
  hotLeft: number;
  hotAcc: number;
  cooldown: number;
  /** 클릭했지만 아직 간격이 안 돼 기다리는 휘두르기 (0 또는 1 — 1방까지만 저장, RC-055) */
  tapPending: number;
  /** 클릭으로 휘두른 뒤 '누르고 있기' 자동 휘두르기를 다시 시작하기까지 남은 시간 */
  holdWait: number;
  /** 다음 클릭 휘두르기가 가능한 경기 시각 — 틱(1/30초)에 맞춰 반올림돼도 평균 간격이 tapInterval 이 되게 */
  tapReadyAt: number;
  reloadLeft: number;
  healLeft: number;
  /** 줍는 중: 남은 시간(초)과 줍는 아이템 id (RC-058, 없으면 −1) */
  pickLeft: number;
  pickItem: number;
  /** 마지막으로 꺼내 든 총 id — 바뀌면 그 총의 drawSec 동안 못 쏨 (RC-058) */
  drawnId: string | null;
  /** 서버가 잰 왕복 지연(초, RC-059) — 지연 보정 상한. 봇은 0 */
  rtt: number;
  healRef: string | null;
  prevFire: boolean;
  kills: number;
  damageDealt: number;
  placement: number;
  /** 탈락(또는 경기 끝) 시각 — 경기 시작부터 초. 살아 있으면 0 (보상 최소 생존 시간 판정용) */
  outAt: number;
  /** 착지 보호 (RC-125): 이 시각(경기 초) 전에는 다른 사람에게 받는 피해·밀림을 무시. 쏘거나 휘두르면 0 */
  protectUntil: number;
  /** 스스로 쓰러짐 (RC-146 2a): 남은 누워 있는 초(0 = 서 있음) · 다시 쓸 수 있을 때까지 남은 초 (flop.ts flopTick) */
  flopLeft: number;
  /** 쏜 뒤 이 경기 시각까지 총을 앞으로 내밀고 있음 (RC-167) */
  gunUpUntil: number;
  flopReady: number;
  /** 마지막으로 나를 맞힌 사람 id(0 = 없음)·시각 (RC-127 — 봇 초반 반격) */
  hurtBy: number;
  hurtAt: number;
  input: PlayerInput;
  actions: Action[];
  /** 가방 요청 (F 단계 — 사람만, 다음 틱에 처리) */
  inv: InvRequest[];
  brain: BotBrain | null;
  /** 타고 있는 차 id (RC-085) · 자리 번호(0 = 운전) */
  vehicle: number | null;
  seat: number;
}

/** 병맛 장비 연출: dry 안 나감 · jam 탄 걸림 · break 고장 · teleport 순간이동 · (D) ding 냄비 · party 고깔 · ouch 엄살 · pop 뽁뽁이 · tear 조끼 찢어짐 */
export type GearFxKind = 'dry' | 'jam' | 'break' | 'teleport' | 'ding' | 'party' | 'ouch' | 'pop' | 'tear';

export type GameEvent =
  /** part = 맞은 부위 (0 머리 · 1 몸통 · 2 팔 · 3 다리, RC-056), 빗나가면 −1 */
  | { e: 'shot'; id: number; w: string; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; hit: boolean; head: boolean; part: number; fx?: string }
  /** 병맛 장비 연출 (RC-064, 모두에게): dry 안 나감 · jam 탄 걸림 · break 고장 · teleport 순간이동 */
  | { e: 'gearFx'; id: number; fx: GearFxKind }
  | { e: 'melee'; id: number; w: string; hit: boolean; fx?: string }
  | { e: 'hit'; id: number; by: number; dmg: number }
  | { e: 'kill'; victim: number; killer: number | null; weapon: string | null; head?: boolean; trait?: string }
  | { e: 'itemAdd'; item: Item }
  | { e: 'itemDel'; id: number }
  | { e: 'jump'; id: number }
  | { e: 'land'; id: number }
  | { e: 'pickup'; id: number; kind: ItemKind; ref: string }
  /** 가방에서 버림 (F 단계, RC-070) */
  | { e: 'drop'; id: number }
  | { e: 'reload'; id: number }
  | { e: 'heal'; id: number; ref: string }
  | { e: 'zone'; phase: number; stage: ZoneState['stage'] }
  /** UFO 보급상자 등장 (RC-072) — 모두에게, 시각·위치 전부 */
  | { e: 'ufo'; ufo: Ufo }
  /** 차 타기·내리기·맞음·폭발 (RC-085) */
  | { e: 'vehEnter'; id: number; veh: number; seat: number }
  | { e: 'vehExit'; id: number; veh: number }
  | { e: 'vehHit'; veh: number; by: number; hp: number }
  | { e: 'vehBoom'; veh: number; x: number; y: number; z: number }
  /** 가스통 폭발 (S2) — 통 번호, 폭발 가운데 */
  | { e: 'barrelBoom'; id: number; x: number; y: number; z: number }
  /** 가스통에 총알이 맞음 (S4 — 맞힌 사람 표시·소리) */
  | { e: 'barrelHit'; id: number; by: number }
  /** 헬멧 쓰기·벗기 (G2c-2a, 모두에게 — 머리 위 모양을 그리려고). on = 쓰고 있음, t = 헬멧 특성 id(없으면 기본) */
  | { e: 'helmet'; id: number; on: boolean; t?: string }
  | { e: 'end'; winner: number | null; reason: EndReason };

/** last = 최후의 1인, humansOut = 사람이 모두 탈락 */
export type EndReason = 'last' | 'humansOut';

export interface PlaneState {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  duration: number;
  t: number;
  x: number;
  z: number;
}

export interface Match {
  data: GameData;
  seed: number;
  rng: Rng;
  map: MapData;
  phase: 'plane' | 'playing' | 'ended';
  time: number;
  /** 지연 보정용 최근 위치 기록 (RC-059): 틱마다 한 칸, historySec 만큼 */
  hist: HistFrame[];
  plane: PlaneState;
  zone: ZoneState;
  players: Player[];
  items: Item[];
  nextItemId: number;
  /** 아이템 id → 특성 (RC-062, 판정 원본 — RC-104 부터 Item.trait 로 공개 사본도 같이) */
  traits: Map<number, string>;
  /** 죽은 사람이 떨어뜨린 아이템 id (RC-104 — 전엔 Item.trait 유무로 구분. 탄약 처음 줍기 배율에 씀) */
  deathDrops: Set<number>;
  /** 특성·꾸러미 전용 난수 — m.rng 순서를 바꾸지 않는다 (§1.5) */
  gearRng: Rng;
  /** UFO 보급상자 (RC-072) — 스위치 features.supplyDrop 이 꺼지면 늘 비어 있음 */
  ufos: Ufo[];
  dropRng: Rng;
  /** 병맛 차량 (RC-085) — 스위치 features.vehicles 가 꺼지면 늘 비어 있음 */
  vehicles: Vehicle[];
  vehRng: Rng;
  /** 터지는 가스통 (S2, features.barrels) — 지도 장애물로도 들어가 있음, 배치는 gas_barrels.ts 시드 */
  barrels: Barrel[];
  /** 떨어진 총의 효과 상태 (아이템 id → 칸 상태, 서버만 — RC-064). 다시 주우면 이어 간다 */
  gunStates: Map<number, WeaponSlot>;
  /** 떨어진 조끼·신발의 효과 상태 (RC-065). 가방에서 버린 탄약 묶음은 빈 상태 {} (할인 배율 다시 안 붙음, RC-070) */
  wearStates: Map<number, { hits?: number; negate?: number; roll?: number }>;
  /** 주운 사람에게만 보낼 장비 정체 (서버 room 이 꺼내 보낸다, 사람만) */
  gearReveals: GearReveal[];
  events: GameEvent[];
  winner: number | null;
  endReason: EndReason | null;
  /** 시작할 때 사람이 있었는가 (봇만의 시뮬레이션에서는 사람 탈락 종료를 쓰지 않는다) */
  hadHumans: boolean;
}

/** 주운 사람에게만 가는 장비 정체 (RC-062) */
export interface GearReveal {
  to: number;
  kind: ItemKind;
  ref: string;
  trait: string;
}

/** 병맛 장비 B 단계 스위치 (match.features.gear) */
export const gearOn = (m: Match): boolean => m.data.match.features?.gear === true;

export interface RosterEntry {
  name: string;
  bot: boolean;
}

export const forward = (yaw: number): [number, number] => [Math.sin(yaw), Math.cos(yaw)];

function playerColor(i: number): number {
  // 황금각으로 색상을 고르게 분산
  const h = (i * 137.508) % 360;
  const s = 0.65;
  const l = 0.55;
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return (Math.round(f(0) * 255) << 16) | (Math.round(f(8) * 255) << 8) | Math.round(f(4) * 255);
}

function addItem(m: Match, kind: ItemKind, ref: string, amount: number, x: number, z: number, y: number, emit: boolean, trait?: string, reveal = false): Item {
  const item: Item = { id: m.nextItemId++, kind, ref, amount, x, z, y };
  if (trait) {
    m.traits.set(item.id, trait);
    item.trait = trait; // 모두에게 공개 (RC-104)
  }
  if (reveal) m.deathDrops.add(item.id);
  m.items.push(item);
  if (emit) m.events.push({ e: 'itemAdd', item });
  return item;
}

function removeItem(m: Match, id: number): void {
  const i = m.items.findIndex((it) => it.id === id);
  if (i >= 0) {
    m.items.splice(i, 1);
    m.traits.delete(id);
    m.deathDrops.delete(id);
    m.gunStates.delete(id);
    m.wearStates.delete(id);
    m.events.push({ e: 'itemDel', id });
  }
}

/** 아이템 종류별 기본 수량 */
function defaultAmount(m: Match, kind: ItemKind, ref: string): number {
  const it = m.data.items;
  if (kind === 'weapon') return it.weapons[ref]?.mag ?? 0;
  if (kind === 'ammo') return it.ammo[ref as AmmoType]?.pickup ?? 0;
  if (kind === 'melee') return 1;
  return 1;
}

/** 새로 생기는 장비의 특성 (장비 스위치가 꺼져 있거나 특성이 없는 종류면 undefined) */
function rollTrait(m: Match, kind: ItemKind, ref: string): string | undefined {
  if (!gearOn(m)) return undefined;
  const slot = gearSlotOf(kind, ref, FISTS);
  return slot ? (pickTrait(m.gearRng, m.data.gear, slot, ref) ?? undefined) : undefined;
}

/**
 * 바닥 아이템 생성. 매치 난수(m.rng)로 뽑는 것(자리마다 주 아이템 + 총 옆 탄약 ammoWithWeapon 개)은 예전과 똑같고,
 * 장비 스위치(features.gear)가 켜지면 따로 만든 난수(m.gearRng)로 특성·총 옆 탄약 추가·자리마다 덤(꾸러미)을 더한다 (RC-062, §1.4·§1.8)
 */
function spawnLoot(m: Match): void {
  const it = m.data.items;
  const gear = gearOn(m) ? m.data.gear : null;
  const g = m.gearRng;
  /** 장소(건물 번호) → 그 장소의 총 아이템 */
  const places = new Map<number, Item[]>();
  for (const p of m.map.lootPoints) {
    const [kind, ref] = weightedPick(m.rng, it.spawnWeights).split(':') as [ItemKind, string];
    const trait = rollTrait(m, kind, ref);
    const amount = kind === 'weapon' && trait ? magSizeOf(m.data.gear, it.weapons[ref]!.mag, trait) : defaultAmount(m, kind, ref);
    const main = addItem(m, kind, ref, amount, p.x, p.z, p.y, false, trait);
    if (kind === 'weapon') {
      const ammo = it.weapons[ref]!.ammo;
      for (let i = 0; i < it.ammoWithWeapon; i++) {
        addItem(m, 'ammo', ammo, it.ammo[ammo].pickup, p.x + m.rng.range(-0.5, 0.5), p.z + m.rng.range(-0.5, 0.5), p.y, false);
      }
      if (gear) {
        const [lo, hi] = gear.loot.ammoWithWeapon;
        const r = gear.loot.ammoNearM / Math.SQRT2;
        for (let i = it.ammoWithWeapon, n = g.int(lo, hi + 1); i < n; i++) {
          addItem(m, 'ammo', ammo, it.ammo[ammo].pickup, p.x + g.range(-r, r), p.z + g.range(-r, r), p.y, false);
        }
        // 장소 = 건물 (바깥 흩어진 자리는 장소로 치지 않음 — 외딴 총까지 다 정상이 되면 정상 비율이 너무 높아진다)
        if (p.b !== undefined) {
          const list = places.get(p.b);
          if (list) list.push(main);
          else places.set(p.b, [main]);
        }
      }
    }
    if (gear) {
      const counts = Object.fromEntries(gear.loot.bundleCountWeights.map((w, i) => [String(i), w]));
      const s = gear.loot.bundleScatter;
      for (let i = 0, n = Number(weightedPick(g, counts)); i < n; i++) {
        const [bk, br] = weightedPick(g, gear.loot.bundleWeights).split(':') as [ItemKind, string];
        let x = p.x + g.range(-s, s);
        let z = p.z + g.range(-s, s);
        if (isBlocked(m.map, x, z, 0.15, p.y)) [x, z] = [p.x, p.z];
        // 바깥 자리는 흩어진 곳의 땅 높이 (지형 — RC-082), 건물 안은 그 층
        const y = p.b === undefined && m.map.heights ? terrainAt(m.map, x, z) : p.y;
        addItem(m, bk, br, defaultAmount(m, bk, br), x, z, y, false, rollTrait(m, bk, br));
      }
    }
  }
  if (gear) enforceGearRules(m, places);
}

const rarityOf = (m: Match, trait: string | undefined): string | undefined => (trait ? m.data.gear.traits[trait]?.rarity : undefined);

/** 바닥 생성 규칙 보장 (§1.4): 총이 있는 장소마다 정상 총 1자루 이상, 총 전체 정상 비율 ≥ 최소, 꽝 비율 < 최대 */
function enforceGearRules(m: Match, places: Map<number, Item[]>): void {
  const lim = m.data.gear.limits;
  const toNormal = (item: Item): void => {
    const n = normalTrait(m.data.gear, 'gun', item.ref);
    if (!n) return;
    m.traits.set(item.id, n);
    item.trait = n;
    item.amount = magSizeOf(m.data.gear, m.data.items.weapons[item.ref]!.mag, n); // 탄창도 정상 크기로
  };
  for (const guns of places.values()) if (!guns.some((x) => rarityOf(m, m.traits.get(x.id)) === 'normal')) toNormal(guns[0]!);
  const guns = m.items.filter((x) => x.kind === 'weapon' && m.traits.has(x.id));
  if (guns.length === 0) return;
  const count = (r: string) => guns.filter((x) => rarityOf(m, m.traits.get(x.id)) === r).length;
  for (const x of guns) {
    if (count('dud') / guns.length < lim.maxDudShare) break;
    if (rarityOf(m, m.traits.get(x.id)) === 'dud') toNormal(x);
  }
  for (const x of guns) {
    if (count('normal') / guns.length >= lim.minNormalShare) break;
    if (rarityOf(m, m.traits.get(x.id)) !== 'normal') toNormal(x);
  }
}

/** 바닥 아이템 점검 결과 (§1.4·§1.8, 생성 직후 서버 로그·테스트) */
export interface LootReport {
  guns: number;
  normalShare: number;
  dudShare: number;
  perPlayer: { weapon: number; heal: number; armor: number; helmet: number; shoes: number };
  /** 옆(ammoNearM 안)에 맞는 탄약이 없는 총 */
  gunsWithoutAmmo: number;
  /** 규칙을 어긴 것 (빈 배열 = 정상) */
  problems: string[];
}

export function lootReport(m: Match): LootReport {
  const gear = m.data.gear;
  const guns = m.items.filter((x) => x.kind === 'weapon');
  const rar = (x: Item) => rarityOf(m, m.traits.get(x.id) ?? x.trait);
  const share = (r: string) => (guns.length ? guns.filter((x) => rar(x) === r).length / guns.length : 0);
  const n = Math.max(1, m.players.length);
  const per = (k: ItemKind) => m.items.filter((x) => x.kind === k).length / n;
  const near = gear.loot.ammoNearM + 0.01;
  const gunsWithoutAmmo = guns.filter((w) => {
    const a = m.data.items.weapons[w.ref]?.ammo;
    return !m.items.some((x) => x.kind === 'ammo' && x.ref === a && x.y === w.y && (x.x - w.x) ** 2 + (x.z - w.z) ** 2 <= near * near);
  }).length;
  const r: LootReport = { guns: guns.length, normalShare: share('normal'), dudShare: share('dud'), perPlayer: { weapon: per('weapon'), heal: per('heal'), armor: per('armor'), helmet: per('helmet'), shoes: per('shoes') }, gunsWithoutAmmo, problems: [] };
  if (gearOn(m)) {
    if (r.normalShare < gear.limits.minNormalShare) r.problems.push(`정상 총 ${(r.normalShare * 100).toFixed(1)}%`);
    if (r.dudShare >= gear.limits.maxDudShare) r.problems.push(`꽝 총 ${(r.dudShare * 100).toFixed(2)}%`);
    for (const k of ['weapon', 'heal', 'armor', 'helmet', 'shoes'] as const) if (r.perPlayer[k] < (gear.loot.perPlayer[k] ?? 0)) r.problems.push(`1인당 ${k} ${r.perPlayer[k].toFixed(1)} < ${gear.loot.perPlayer[k]}`);
  }
  if (gunsWithoutAmmo > 0) r.problems.push(`탄약 없는 총 ${gunsWithoutAmmo}`);
  return r;
}

/** 참가자 없이 섬·수송기·자기장·바닥 아이템만 만든다 (RC-080: 서버가 대기실 카운트다운 동안 미리 — 무거운 부분). addRoster 로 마저 */
const PLANE_YAW = new WeakMap<Match, number>();
export function prepareMatch(seed: number, data: GameData): Match {
  const rng = createRng(seed);
  const map = generateMap(seed, data.match.map, data.match.features?.terrain === true);
  // 가스통은 지도 바로 뒤에 (화면도 같은 순서로 놓는다 — main.ts). 끄면 지도·난수 그대로
  const barrels = data.match.features?.barrels === true && data.match.barrels ? spawnBarrels(map, data.match.barrels, seed) : [];
  const half = map.half;
  // 수송기 경로: 섬 중앙 근처를 지나는 직선
  const ang = rng.range(0, Math.PI * 2);
  const offAng = rng.range(0, Math.PI * 2);
  const off = rng.range(0, half * 0.3);
  const cx = Math.cos(offAng) * off;
  const cz = Math.sin(offAng) * off;
  const len = half + data.match.plane.edgeMargin;
  const dx = Math.cos(ang);
  const dz = Math.sin(ang);
  const plane: PlaneState = {
    x0: cx - dx * len,
    z0: cz - dz * len,
    x1: cx + dx * len,
    z1: cz + dz * len,
    duration: (len * 2) / data.match.plane.speed,
    t: 0,
    x: cx - dx * len,
    z: cz - dz * len,
  };
  const m: Match = {
    data,
    seed,
    rng,
    map,
    phase: 'plane',
    time: 0,
    hist: [],
    plane,
    zone: createZone(data.match.zone, rng, half),
    players: [],
    items: [],
    nextItemId: 1,
    traits: new Map(),
    deathDrops: new Set(),
    gearRng: createRng(seed ^ GEAR_RNG_SALT),
    ufos: [],
    dropRng: createRng(seed ^ DROP_RNG_SALT),
    vehicles: [],
    vehRng: createRng(seed ^ VEH_RNG_SALT),
    barrels,
    gearReveals: [],
    gunStates: new Map(),
    wearStates: new Map(),
    events: [],
    winner: null,
    endReason: null,
    hadHumans: false,
  };
  spawnLoot(m);
  spawnVehicles(m);
  PLANE_YAW.set(m, ang);
  return m;
}

/** 경기 만들기 = prepareMatch + addRoster (같은 시드면 미리 만들어 두었다가 넣어도 결과가 같다) */
export function createMatch(seed: number, roster: RosterEntry[], data: GameData): Match {
  return addRoster(prepareMatch(seed, data), roster);
}

/** 미리 만든 경기에 참가자를 넣는다 (한 번만) */
export function addRoster(m: Match, roster: RosterEntry[]): Match {
  if (m.players.length) throw new Error('addRoster: 이미 참가자가 있음');
  const data = m.data;
  const plane = m.plane;
  const ang = PLANE_YAW.get(m) ?? 0;
  m.hadHumans = roster.some((r) => !r.bot);
  roster.forEach((r, i) => {
    const heals: Record<string, number> = {};
    for (const k of Object.keys(data.items.heals)) heals[k] = 0;
    const p: Player = {
      id: i + 1,
      name: r.name,
      bot: r.bot,
      color: playerColor(i),
      life: 'plane',
      x: plane.x,
      z: plane.z,
      alt: data.match.plane.altitude,
      vy: 0,
      yaw: ang,
      pitch: 0,
      hp: data.match.player.maxHp,
      armor: null,
      armorTrait: null,
      helmet: null,
      helmetTrait: null,
      shoes: null,
      shoesTrait: null,
      shoeRoll: 1,
      armorHits: 0,
      negateLeft: 0,
      walkAcc: 0,
      burstLeft: 0,
      burstCd: 0,
      pose: POSE_STAND,
      ads: 0,
      aimSince: 0,
      weapons: [null, null],
      melee: null,
      meleeTrait: null,
      fistTrait: gearOn(m) ? pickTrait(m.gearRng, data.gear, 'fist', FISTS) : null,
      meleeHits: 0,
      teleportAt: 0,
      slot: 0,
      ammo: { light: 0, heavy: 0, shell: 0 },
      ammoQ: { light: [], heavy: [], shell: [] },
      heals,
      buffMul: 1,
      buffLeft: 0,
      afterMul: 1,
      afterLeft: 0,
      hotRate: 0,
      hotLeft: 0,
      hotAcc: 0,
      cooldown: 0,
      tapPending: 0,
      holdWait: 0,
      tapReadyAt: 0,
      reloadLeft: 0,
      healLeft: 0,
      pickLeft: 0,
      pickItem: -1,
      drawnId: null,
      rtt: 0,
      healRef: null,
      prevFire: false,
      kills: 0,
      damageDealt: 0,
      placement: 0,
      outAt: 0,
      protectUntil: 0,
      flopLeft: 0,
      gunUpUntil: 0,
      flopReady: 0,
      hurtBy: 0,
      hurtAt: 0,
      input: { seq: 0, mx: 0, mz: 0, yaw: ang, pitch: 0, fire: false, sprint: false },
      actions: [],
      inv: [],
      brain: null,
      vehicle: null,
      seat: 0,
    };
    if (r.bot) p.brain = createBrain(m, p);
    m.players.push(p);
  });
  return m;
}

export const aliveCount = (m: Match): number => m.players.reduce((n, p) => n + (p.life !== 'dead' ? 1 : 0), 0);
/** 손에 든 총 (근접 칸이거나 빈 칸이면 null) */
export const currentWeapon = (p: Player): WeaponSlot | null => (p.slot === 2 ? null : p.weapons[p.slot]);

/** 손에 든 근접 무기 id. 총을 들었으면 null, 빈 총 칸이면 주먹 */
export function heldMelee(p: Player): string | null {
  if (p.slot === 2) return p.melee ?? FISTS;
  return p.weapons[p.slot] ? null : FISTS;
}

/** 손에 든 것의 id (총 또는 근접 무기) */
export const heldId = (p: Player): string => currentWeapon(p)?.id ?? heldMelee(p) ?? FISTS;

export function nearestItem(m: Match, p: Player, range: number, filter?: (it: Item) => boolean): Item | null {
  let best: Item | null = null;
  let bestD = range * range;
  const reachY = m.data.match.player.pickupHeight;
  for (const it of m.items) {
    const d = (it.x - p.x) ** 2 + (it.z - p.z) ** 2;
    if (d <= bestD && Math.abs(it.y - p.alt) <= reachY && (!filter || filter(it))) {
      best = it;
      bestD = d;
    }
  }
  return best;
}

/** 떨어뜨리기. trait = 장비의 특성(따라간다), reveal = 죽어서 떨어뜨린 장비 (RC-104 부터 특성은 늘 공개 — 이 표시는 탄약 처음 줍기 배율에만, m.deathDrops) */
function dropNear(m: Match, p: Player, kind: ItemKind, ref: string, amount: number, trait?: string | null, reveal = false): Item {
  const s = m.data.match.player.dropScatter;
  for (let attempt = 0; attempt < 6; attempt++) {
    const x = p.x + m.rng.range(-s, s);
    const z = p.z + m.rng.range(-s, s);
    if (!isBlocked(m.map, x, z, 0.3, p.alt) || attempt === 5) {
      const y = attempt === 5 ? p.alt : groundHeight(m.map, x, z, 0.2, p.alt, 0.3);
      return addItem(m, kind, ref, amount, attempt === 5 ? p.x : x, attempt === 5 ? p.z : z, y, true, trait ?? undefined, reveal);
    }
  }
  throw new Error('unreachable');
}

/** 죽을 때 탄약을 떨어뜨린다 — 병맛 탄약 줄은 한 묶음씩 특성을 공개한 채로, 나머지는 보통 탄약 (E 단계) */
function dropAmmo(m: Match, p: Player): void {
  for (const ammo of Object.keys(p.ammo) as AmmoType[]) {
    let left = p.ammo[ammo];
    const pack = m.data.items.ammo[ammo]?.pickup ?? left;
    for (const t of p.ammoQ[ammo]) {
      if (left <= 0) break;
      const n = Math.min(pack, left);
      dropNear(m, p, 'ammo', ammo, n, t, true);
      left -= n;
    }
    p.ammoQ[ammo] = [];
    if (left > 0) dropNear(m, p, 'ammo', ammo, left);
  }
}

/**
 * 헬멧을 바꾸는 유일한 길 (G2c-2a) — 쓰기·벗기를 모두에게 사건으로 알린다(화면이 머리 위에 그림).
 * 새 길(다른 방식으로 헬멧을 씌우거나 벗기기)을 만들면 p.helmet 을 직접 바꾸지 말고 이걸 쓸 것
 */
function setHelmet(m: Match, p: Player, ref: string | null, trait: string | null): void {
  if (p.helmet === ref && p.helmetTrait === (ref ? trait : null)) return;
  p.helmet = ref;
  p.helmetTrait = ref ? trait : null;
  m.events.push(ref ? { e: 'helmet', id: p.id, on: true, ...(trait ? { t: trait } : {}) } : { e: 'helmet', id: p.id, on: false });
}

/** 지금 헬멧을 쓴 사람들 [번호, 특성] — 경기 중에 들어온 사람에게 시작 메시지로 (G2c-2a) */
export function wornHelmets(m: Match): [number, string | null][] {
  return m.players.filter((p) => p.helmet && p.life !== 'dead').map((p) => [p.id, p.helmetTrait]);
}

/** 입을 것(조끼·헬멧·신발)을 떨어뜨린다 — 효과 상태(택배 상자 맞은 횟수·뽁뽁이·즉흥형 속도)도 아이템에 맡겨 둔다 (RC-065) */
function dropWear(m: Match, p: Player, kind: 'armor' | 'helmet' | 'shoes', ref: string, trait: string | null, reveal: boolean): void {
  const it = dropNear(m, p, kind, ref, 1, trait, reveal);
  if (!trait) return;
  if (kind === 'armor') m.wearStates.set(it.id, { hits: p.armorHits, negate: p.negateLeft });
  if (kind === 'shoes') m.wearStates.set(it.id, { roll: p.shoeRoll });
}

/** 입을 때: 맡겨 둔 상태가 있으면 이어서, 없으면 처음 상태 */
function wearOn(m: Match, p: Player, kind: 'armor' | 'shoes', itemId: number): void {
  const saved = m.wearStates.get(itemId);
  m.wearStates.delete(itemId);
  if (kind === 'armor') {
    p.armorHits = saved?.hits ?? 0;
    p.negateLeft = saved?.negate ?? effectsOf(m.data.gear, p.armorTrait).negateHits;
  } else {
    const r = effectsOf(m.data.gear, p.shoesTrait).randomSpeed;
    p.shoeRoll = saved?.roll ?? (r ? m.gearRng.range(r[0], r[1]) : 1);
    p.burstLeft = 0;
  }
}

/** 이동에 영향을 주는 내 장비 (화면 예측도 SelfState 로 같은 값을 만든다) */
export function playerMoveMods(m: Pick<Match, 'data'>, p: Player): ReturnType<typeof moveMods> {
  const buffMul = healMoveMul(p);
  return moveMods(m.data.gear, { heldTrait: currentWeapon(p)?.trait, helmetTrait: p.helmetTrait, armorTrait: p.armorTrait, shoesTrait: p.shoesTrait, shoeRoll: p.shoeRoll, ...(buffMul !== 1 ? { buffMul } : {}) });
}

/** 총을 떨어뜨린다 — 특성이 있으면 효과 상태도 아이템에 맡겨 둔다 (RC-064) */
function dropGun(m: Match, p: Player, w: WeaponSlot, reveal: boolean): void {
  const it = dropNear(m, p, 'weapon', w.id, w.mag, w.trait, reveal);
  // 병맛 탄약이 든 탄창(E 단계)도 총과 같이 간다
  if (w.trait || w.magTrait) m.gunStates.set(it.id, { ...w });
}

/**
 * 줍기 시작 (RC-058): 가장 가까운 아이템을 pickupSec 동안 줍는다(그동안 느림, 멀어지면 취소). 0 이면 바로.
 * 못 쓰는 것(더 낮은 방어구)은 시작하지 않는다
 */
function startPickup(m: Match, p: Player): void {
  if (p.pickLeft > 0) return;
  const it = nearestItem(m, p, m.data.match.player.pickupRange);
  if (!it) return;
  if (it.kind === 'armor' && !gearOn(m)) {
    // 장비 스위치를 켜면 정체를 모르니 '더 좋은 것만'이 아니라 F 로 바꿔 입기 (§6.4 Q2)
    const cur = p.armor ? m.data.items.armor[p.armor]!.level : 0;
    if ((m.data.items.armor[it.ref]?.level ?? 0) <= cur) return;
  }
  const sec = m.data.match.player.pickupSec ?? 0;
  if (sec <= 0) {
    takeItem(m, p, it);
    return;
  }
  p.pickLeft = sec;
  p.pickItem = it.id;
}

/** 줍는 중: 아이템이 없어지거나 손이 닿지 않게 멀어지거나 회복을 시작하면 취소, 시간이 다 되면 줍는다 */
function stepPickup(m: Match, p: Player, dt: number): void {
  if (p.pickLeft <= 0) return;
  const cfg = m.data.match.player;
  const it = m.items.find((i) => i.id === p.pickItem);
  const reach = cfg.pickupRange + 0.6; // 줍는 동안 조금 움직여도 되게 여유
  if (!it || p.healLeft > 0 || (it.x - p.x) ** 2 + (it.z - p.z) ** 2 > reach * reach || Math.abs(it.y - p.alt) > cfg.pickupHeight) {
    p.pickLeft = 0;
    p.pickItem = -1;
    return;
  }
  p.pickLeft -= dt;
  if (p.pickLeft > 1e-9) return;
  p.pickLeft = 0;
  p.pickItem = -1;
  takeItem(m, p, it);
}

function takeItem(m: Match, p: Player, it: Item): void {
  const items = m.data.items;
  const trait = m.traits.get(it.id);
  switch (it.kind) {
    case 'weapon': {
      const cur = p.slot === 2 ? null : p.slot;
      const slotIdx: 0 | 1 = cur !== null && !p.weapons[cur] ? cur : !p.weapons[0] ? 0 : !p.weapons[1] ? 1 : (cur ?? 0);
      const old = p.weapons[slotIdx];
      if (old) dropGun(m, p, old, false); // 바꾸며 내려놓은 장비 (특성은 Item.trait 로 공개 — RC-104)
      p.weapons[slotIdx] = trait || m.gunStates.has(it.id) ? initGunState(m, p, { id: it.ref, mag: it.amount, ...(trait ? { trait } : {}) }, it.id) : { id: it.ref, mag: it.amount };
      p.slot = slotIdx;
      p.reloadLeft = 0;
      if (gearOn(m)) takeNearbyAmmo(m, p, it);
      break;
    }
    case 'ammo':
      addAmmo(m, p, it.ref as AmmoType, it.amount, trait, !m.deathDrops.has(it.id) && !m.wearStates.has(it.id));
      break;
    case 'armor': {
      if (gearOn(m)) {
        if (p.armor) dropWear(m, p, 'armor', p.armor, p.armorTrait, false);
        p.armor = it.ref;
        p.armorTrait = trait ?? null;
        wearOn(m, p, 'armor', it.id);
        break;
      }
      const cur = p.armor ? items.armor[p.armor]!.level : 0;
      if ((items.armor[it.ref]?.level ?? 0) <= cur) return;
      if (p.armor) dropNear(m, p, 'armor', p.armor, 1);
      p.armor = it.ref;
      break;
    }
    case 'helmet':
      if (p.helmet) dropWear(m, p, 'helmet', p.helmet, p.helmetTrait, false);
      setHelmet(m, p, it.ref, trait ?? null);
      break;
    case 'shoes':
      if (p.shoes) dropWear(m, p, 'shoes', p.shoes, p.shoesTrait, false);
      p.shoes = it.ref;
      p.shoesTrait = trait ?? null;
      wearOn(m, p, 'shoes', it.id);
      break;
    case 'heal': {
      // 병맛 회복은 특성 id 로 따로 센다 (정상 특성은 원래 아이템 그대로 — E 단계)
      const key = trait && m.data.gear.traits[trait]?.rarity !== 'normal' ? trait : it.ref;
      p.heals[key] = (p.heals[key] ?? 0) + it.amount;
      break;
    }
    case 'melee':
      if (p.melee) dropNear(m, p, 'melee', p.melee, 1, p.meleeTrait);
      p.melee = it.ref;
      p.meleeTrait = trait ?? null;
      p.meleeHits = 0;
      p.slot = 2;
      p.reloadLeft = 0;
      break;
  }
  removeItem(m, it.id);
  m.events.push({ e: 'pickup', id: p.id, kind: it.kind, ref: it.ref });
  // 정체는 주운 사람에게만 (봇은 받을 화면이 없다 — 봇 판단에도 쓰지 않음)
  if (trait && !p.bot) m.gearReveals.push({ to: p.id, kind: it.kind, ref: it.ref, trait });
}

/** 주운 총의 특성 상태 준비 (C 단계): 탄 걸림 간격·고장 탄창·통관 대기·자기장 안내견 */
function initGunState(m: Match, p: Player, w: WeaponSlot, itemId: number): WeaponSlot {
  // 떨어뜨렸다 다시 주우면 이어서 (반품·무료체험·탄 걸림 상태를 버렸다 줍기로 되돌리지 못하게, 안내견은 처음 한 번만)
  const saved = m.gunStates.get(itemId);
  if (saved) {
    m.gunStates.delete(itemId);
    const { trait: _old, ...rest } = saved;
    return { ...rest, id: w.id, mag: w.mag, ...(w.trait ? { trait: w.trait } : {}) };
  }
  const e = effectsOf(m.data.gear, w.trait);
  if (e.jamEvery) w.jamIn = m.gearRng.int(e.jamEvery[0], e.jamEvery[1] + 1);
  if (e.breakAfterMags) w.breakAt = m.gearRng.int(e.breakAfterMags[0], e.breakAfterMags[1] + 1);
  if (e.useDelaySec > 0) w.lockUntil = m.time + e.useDelaySec;
  if (e.teleportOnPickup > 0) p.teleportAt = m.time + e.teleportOnPickup;
  return w;
}

/** 지금 든 총·근접 무기·주먹의 효과 */
const gunFx = (m: Match, w: WeaponSlot | null): Readonly<GearEffects> => effectsOf(m.data.gear, w?.trait);
const meleeFx = (m: Match, p: Player, id: string): Readonly<GearEffects> => effectsOf(m.data.gear, id === FISTS ? p.fistTrait : p.meleeTrait);

/** 총을 주우면 가까운 맞는 탄약도 같이 줍는다 (§1.8 제안 A, 가방 한도는 아직 없음) */
function takeNearbyAmmo(m: Match, p: Player, gun: Item): void {
  const ammo = m.data.items.weapons[gun.ref]?.ammo;
  if (!ammo) return;
  const r = m.data.gear.loot.autoAmmoRange;
  const reachY = m.data.match.player.pickupHeight;
  for (const a of m.items.filter((x) => x.kind === 'ammo' && x.ref === ammo && Math.abs(x.y - gun.y) <= reachY && (x.x - gun.x) ** 2 + (x.z - gun.z) ** 2 <= r * r)) {
    const t = m.traits.get(a.id);
    addAmmo(m, p, ammo, a.amount, t, !m.deathDrops.has(a.id) && !m.wearStates.has(a.id));
    removeItem(m, a.id);
    if (t && !p.bot) m.gearReveals.push({ to: p.id, kind: 'ammo', ref: ammo, trait: t });
  }
}

/**
 * 탄약을 더한다 — 병맛 탄약이면 다음 장전 탄창에 붙을 특성 줄에 넣는다 (E 단계, RC-069).
 * 묶음 수 배율(할인 탄약)은 처음 바닥에 생긴 묶음만 (죽어서 떨어진 묶음은 이미 늘어난 수라 또 늘지 않게)
 */
function addAmmo(m: Match, p: Player, type: AmmoType, amount: number, trait: string | null | undefined, fresh: boolean): void {
  p.ammo[type] += fresh ? Math.round(amount * effectsOf(m.data.gear, trait).ammoAmountMul) : amount;
  if (trait && m.data.gear.traits[trait]?.rarity !== 'normal') p.ammoQ[type].push(trait);
}

/** 주운 사람에게 보낼 정체를 꺼낸다 (서버 room 이 틱마다) */
export function drainGearReveals(m: Match): GearReveal[] {
  const out = m.gearReveals;
  m.gearReveals = [];
  return out;
}

function startReload(m: Match, p: Player): void {
  const w = currentWeapon(p);
  if (!w || p.reloadLeft > 0 || p.healLeft > 0) return;
  const def = m.data.items.weapons[w.id]!;
  const e = gunFx(m, w);
  if (e.infiniteAmmo || w.mag >= magSizeOf(m.data.gear, def.mag, w.trait) || p.ammo[def.ammo] <= 0) return;
  // 반품 들어온: 정해진 수만큼 장전하면(탄창을 갈면) 그 장전 때 고장 나 사라진다 — 남은 탄이 있어도 (미리 장전해서 피하지 못하게)
  if (w.breakAt !== undefined && (w.magsUsed ?? 0) + 1 >= w.breakAt) {
    p.weapons[p.slot as 0 | 1] = null;
    m.events.push({ e: 'gearFx', id: p.id, fx: 'break' });
    return;
  }
  p.reloadLeft = def.reload * e.reloadMul;
  m.events.push({ e: 'reload', id: p.id });
}

/**
 * 지금 쓸 수 있는 회복 아이템 (H 키 자동 선택, E 단계 RC-069): ① 정상 회복(붕대·구급상자) 중 효과 큰 것 →
 * ② 병맛 회복 중 효과 큰 것('아직안죽음'은 체력 조건, 꽝은 안 고름, 시간당 회복은 이미 도는 중이면 안 고름) →
 * ③ 회복이 없을 때만 이동 버프(카페인, 버프·반동이 끝났을 때). 정상 회복만 있으면 예전과 같다
 */
export function usableHeal(m: Match, p: Player): string | null {
  let best: string | null = null;
  let bestHeal = 0;
  for (const [ref, def] of Object.entries(m.data.items.heals)) {
    if ((p.heals[ref] ?? 0) <= 0 || p.hp >= def.maxHp) continue;
    const gain = Math.min(def.maxHp, p.hp + def.heal) - p.hp;
    if (gain > bestHeal) {
      best = ref;
      bestHeal = gain;
    }
  }
  if (best) return best;
  let buff: string | null = null;
  for (const [key, n] of Object.entries(p.heals)) {
    if (n <= 0 || m.data.items.heals[key]) continue;
    const h = healDefOf(m.data.gear, m.data.items.heals, key);
    if (!h || h.rarity === 'dud') continue;
    if (h.fx.onlyBelowHp > 0 && p.hp > h.fx.onlyBelowHp) continue;
    if (h.fx.hotPerSec > 0 && p.hotLeft > 0) continue;
    const gain = Math.min(h.maxHp, p.hp + h.heal + h.fx.hotPerSec * h.fx.hotSec) - p.hp;
    if (gain > bestHeal) {
      best = key;
      bestHeal = gain;
    } else if (h.heal <= 0 && h.fx.hotPerSec <= 0 && h.fx.buffSec > 0) buff ??= key;
  }
  if (best) return best;
  return buff && p.buffLeft <= 0 && p.afterLeft <= 0 ? buff : null;
}

function startHeal(m: Match, p: Player): void {
  if (p.healLeft > 0) return;
  const key = usableHeal(m, p);
  if (!key) return;
  const h = healDefOf(m.data.gear, m.data.items.heals, key)!;
  p.healRef = key;
  p.healLeft = h.time;
  p.reloadLeft = 0;
  // 모두에게 가는 사건엔 병맛 회복의 정체를 싣지 않는다 (내 화면은 SelfState.healRef 로 안다)
  m.events.push({ e: 'heal', id: p.id, ref: h.normal ? key : 'gear' });
}

/** 회복을 다 썼을 때: 회복·이동 버프·시간당 회복 (아이템은 이때 하나 줄어든다) */
function finishHeal(m: Match, p: Player, key: string): void {
  const h = healDefOf(m.data.gear, m.data.items.heals, key);
  if (!h || (p.heals[key] ?? 0) <= 0) return;
  p.heals[key]!--;
  if (h.heal > 0) p.hp = Math.max(p.hp, Math.min(h.maxHp, p.hp + h.heal));
  if (h.fx.buffSec > 0) {
    p.buffMul = h.fx.buffMoveMul;
    p.buffLeft = h.fx.buffSec;
    p.afterMul = h.fx.afterMoveMul;
    p.afterLeft = h.fx.afterSec;
  }
  if (h.fx.hotPerSec > 0 && h.fx.hotSec > 0) {
    p.hotRate = h.fx.hotPerSec;
    p.hotLeft = h.fx.hotSec;
  }
}

/** 회복 효과 시간 (E 단계): 시간당 회복은 1씩 올린다(체력 소수점 없이), 반동 둔화는 버프가 끝난 뒤부터 잰다 */
function stepHealFx(m: Match, p: Player, dt: number): void {
  if (p.hotLeft > 0) {
    const t = Math.min(dt, p.hotLeft);
    p.hotLeft -= t;
    p.hotAcc += p.hotRate * t;
    const maxHp = m.data.match.player.maxHp;
    while (p.hotAcc >= 1 - 1e-9) {
      p.hotAcc -= 1;
      p.hp = Math.min(maxHp, p.hp + 1);
    }
    if (p.hotLeft <= 1e-9) {
      p.hotLeft = 0;
      p.hotAcc = 0;
    }
  }
  if (p.buffLeft > 0) p.buffLeft = Math.max(0, p.buffLeft - dt);
  else if (p.afterLeft > 0) p.afterLeft = Math.max(0, p.afterLeft - dt);
}

/** 지금 이동 배율 (카페인 버프 → 반동 둔화 → 1) */
export const healMoveMul = (p: Pick<Player, 'buffLeft' | 'buffMul' | 'afterLeft' | 'afterMul'>): number => (p.buffLeft > 0 ? p.buffMul : p.afterLeft > 0 ? p.afterMul : 1);

/** 가방 요청을 받는다 (서버 room 이 사람 연결에서). 땅에 있을 때 다음 틱에 처리 */
export function queueInv(p: Player, r: InvRequest): void {
  if (p.life === 'dead' || p.inv.length >= MAX_INV_QUEUE) return;
  p.inv.push(r);
}

/** 봇의 가방 요청 (RC-073): 서버 안에서 바로 처리하고 바닥에 놓인 아이템 번호를 돌려준다 — 봇이 방금 버린 걸 다시 줍지 않게 */
export function botInv(m: Match, p: Player, r: InvRequest): number | null {
  const before = m.nextItemId;
  applyInv(m, p, r);
  return m.nextItemId > before ? m.nextItemId - 1 : null;
}

/**
 * 가방 요청 처리 (F 단계, gear_design §8.3): 버린 장비는 '바꾸며 내려놓은 장비'처럼 특성을 단 채 바닥에 (효과 상태는 아이템에 맡김, 특성은 RC-104 부터 모두에게 공개).
 * 줍거나 회복하는 중이면 무시
 */
function applyInv(m: Match, p: Player, r: InvRequest): void {
  // 가방은 장비 스위치를 켰을 때만 (끄면 예전과 같게)
  if (!gearOn(m) || p.life !== 'ground' || p.pickLeft > 0) return;
  if (r.op === 'use') {
    if (p.healLeft > 0 || (p.heals[r.key] ?? 0) <= 0) return;
    const h = healDefOf(m.data.gear, m.data.items.heals, r.key);
    if (!h) return;
    if (h.fx.onlyBelowHp > 0 && p.hp > h.fx.onlyBelowHp) return;
    // 정상 회복은 H 키와 같은 한도(붕대는 75 까지) — 넘으면 안 씀
    if (h.normal && p.hp >= h.maxHp) return;
    p.healRef = r.key;
    p.healLeft = h.time;
    p.reloadLeft = 0;
    m.events.push({ e: 'heal', id: p.id, ref: h.normal ? r.key : 'gear' });
    return;
  }
  if (r.op === 'swap') {
    p.weapons = [p.weapons[1], p.weapons[0]];
    if (p.slot !== 2) p.slot = p.slot === 0 ? 1 : 0; // 들고 있던 총을 계속 든다
    p.reloadLeft = 0;
    return;
  }
  if (p.healLeft > 0) return;
  const s = r.slot;
  if (s === 'gun0' || s === 'gun1') {
    const i = s === 'gun0' ? 0 : 1;
    const w = p.weapons[i];
    if (!w) return;
    dropGun(m, p, w, false);
    p.weapons[i] = null;
    if (p.slot === i) p.reloadLeft = 0;
  } else if (s === 'melee') {
    if (!p.melee) return;
    dropNear(m, p, 'melee', p.melee, 1, p.meleeTrait);
    p.melee = null;
    p.meleeTrait = null;
    p.meleeHits = 0;
  } else if (s === 'helmet' || s === 'armor' || s === 'shoes') {
    const ref = p[s];
    if (!ref) return;
    if (s === 'helmet') {
      dropWear(m, p, 'helmet', ref, p.helmetTrait, false);
      setHelmet(m, p, null, null);
    } else if (s === 'armor') {
      dropWear(m, p, 'armor', ref, p.armorTrait, false);
      p.armor = null;
      p.armorTrait = null;
      p.armorHits = 0;
      p.negateLeft = 0;
    } else {
      dropWear(m, p, 'shoes', ref, p.shoesTrait, false);
      p.shoes = null;
      p.shoesTrait = null;
      p.shoeRoll = 1;
      p.burstLeft = 0;
      p.burstCd = 0;
    }
  } else if (s.startsWith('heal:')) {
    const key = s.slice(5);
    const n = p.heals[key] ?? 0;
    if (n <= 0) return;
    if (m.data.items.heals[key]) dropNear(m, p, 'heal', key, n);
    else if (healDefOf(m.data.gear, m.data.items.heals, key)) dropNear(m, p, 'heal', Object.keys(m.data.items.heals)[0]!, n, key);
    else return;
    p.heals[key] = 0;
  } else if (s.startsWith('ammo:')) {
    // 한 묶음씩 (병맛 탄약 줄이 있으면 맨 앞 특성이 그 묶음에 붙어 같이 나감)
    const type = s.slice(5) as AmmoType;
    const have = p.ammo[type];
    if (!(type in p.ammo) || have <= 0) return;
    const n = Math.min(have, m.data.items.ammo[type]?.pickup ?? have);
    const it = dropNear(m, p, 'ammo', type, n, p.ammoQ[type].shift());
    m.wearStates.set(it.id, {}); // 이미 손을 탄 묶음 — 다시 주워도 할인 배율이 또 붙지 않게
    p.ammo[type] -= n;
  } else return;
  m.events.push({ e: 'drop', id: p.id });
}

/** 사람이 경기 도중 나감: 그 자리에서 탈락 처리(소지품은 떨어뜨림). 이미 탈락했으면 아무것도 안 한다 */
export function forfeitPlayer(m: Match, p: Player): void {
  if (m.phase === 'ended' || p.life === 'dead') return;
  killPlayer(m, p, null, LEAVE_WEAPON);
}

/** kill 이벤트의 weapon 값: 나가기로 인한 탈락 */
export const LEAVE_WEAPON = 'leave';

function killPlayer(m: Match, victim: Player, killer: Player | null, weapon: string | null, head = false): void {
  if (victim.vehicle !== null) leaveVehicle(m, victim, false);
  victim.life = 'dead';
  victim.hp = 0;
  victim.placement = aliveCount(m) + 1;
  victim.outAt = m.time;
  victim.healLeft = 0;
  victim.healRef = null;
  victim.buffLeft = 0;
  victim.afterLeft = 0;
  victim.hotLeft = 0;
  victim.hotAcc = 0;
  victim.pickLeft = 0;
  victim.pickItem = -1;
  victim.reloadLeft = 0;
  if (killer && killer !== victim) killer.kills++;
  // 처치 때는 무기 이름(특성)을 모두에게 (§1.6 Q3)
  // 지금 든 총이 먼저 (같은 종류 총이 두 자루면 쓰지 않은 총의 정체가 나가면 안 됨)
  const held = killer ? currentWeapon(killer) : null;
  const kw = killer && weapon ? (held?.id === weapon ? held : (killer.weapons.find((x) => x?.id === weapon) ?? null)) : null;
  const ktrait = killer && weapon ? (weapon === FISTS ? killer.fistTrait : kw ? kw.trait : killer.melee === weapon ? killer.meleeTrait : null) : null;
  m.events.push({ e: 'kill', victim: victim.id, killer: killer?.id ?? null, weapon, ...(head ? { head: true } : {}), ...(ktrait ? { trait: ktrait } : {}) });
  // 킬하면 장전끝
  if (kw && killer !== victim && gunFx(m, kw).refillOnKill) kw.mag = magSizeOf(m.data.gear, m.data.items.weapons[kw.id]!.mag, kw.trait);
  // 소지품을 그 자리에 떨어뜨린다
  // 죽어서 떨어진 장비 (특성은 RC-104 부터 늘 공개 — reveal 은 m.deathDrops 표시)
  for (const w of victim.weapons) if (w) dropGun(m, victim, w, true);
  dropAmmo(m, victim);
  const healBase = Object.keys(m.data.items.heals)[0]!;
  for (const [key, n] of Object.entries(victim.heals)) {
    if (n <= 0) continue;
    // 병맛 회복은 특성을 공개한 채로 (모양은 첫 회복 아이템)
    if (m.data.items.heals[key]) dropNear(m, victim, 'heal', key, n);
    else dropNear(m, victim, 'heal', healBase, n, key, true);
  }
  if (victim.armor) dropWear(m, victim, 'armor', victim.armor, victim.armorTrait, true);
  if (victim.helmet) dropWear(m, victim, 'helmet', victim.helmet, victim.helmetTrait, true);
  if (victim.shoes) dropWear(m, victim, 'shoes', victim.shoes, victim.shoesTrait, true);
  if (victim.melee) dropNear(m, victim, 'melee', victim.melee, 1, victim.meleeTrait, true);
  victim.weapons = [null, null];
  victim.melee = null;
  victim.meleeTrait = null;
  victim.teleportAt = 0;
  victim.armor = null;
  victim.armorTrait = null;
  setHelmet(m, victim, null, null);
  victim.shoes = null;
  victim.shoesTrait = null;
}

/** 착지 보호 중인가 (RC-125) — 봇은 보호 중인 사람을 적으로 고르지 않는다(bots.ts findEnemy) */
export function isProtected(m: Match, p: Player): boolean {
  return p.protectUntil > m.time;
}

/** armorApplies = 조끼가 막는 피격인가 (몸통·근접). head = 머리 명중(처치되면 킬로그에 표시) */
function applyDamage(m: Match, victim: Player, raw: number, by: Player | null, weapon: string | null, armorApplies: boolean, head = false): void {
  if (victim.life === 'dead') return;
  // 착지 보호 (RC-125): 사람(봇 포함)에게 받는 피해만 막는다 — 자기장·주인 없는 차 피해는 그대로
  if (by && isProtected(m, victim)) return;
  const red = armorApplies && victim.armor ? m.data.items.armor[victim.armor]!.reduction : 0;
  const dmg = raw * (1 - red);
  victim.hp -= dmg;
  if (by) {
    victim.hurtBy = by.id;
    victim.hurtAt = m.time;
    by.damageDealt += dmg;
    m.events.push({ e: 'hit', id: victim.id, by: by.id, dmg: Math.round(dmg) });
  }
  if (victim.hp <= 0) killPlayer(m, victim, by, weapon, head);
}

// ---- 지연 보정 (RC-059, gear_design §2.4) ----
/** 한 틱의 위치 기록: 사람마다 HIST_FIELDS 칸 (x, z, alt, yaw, pitch, pose, 팔 모양(HELD_CODES), 땅 위) */
export interface HistFrame {
  t: number;
  s: Float32Array;
}
const HIST_FIELDS = 8;
const HELD_CODES: readonly HeldShape[] = ['other', 'gun', 'carry'];

/** 총을 앞으로 내밀고 있나: 견착·조준 중이거나 쏜 지 얼마 안 됨. 아니면 앞에총 (RC-167 — 화면에는 연출 비트 AIM_BIT) */
export function isGunUp(m: Match, p: Player): boolean {
  return p.life === 'ground' && !!currentWeapon(p) && (p.ads !== 0 || m.time < p.gunUpUntil);
}
/** 맞는 범위의 팔 모양 */
function heldShape(m: Match, p: Player): HeldShape {
  return currentWeapon(p) ? gunShape(isGunUp(m, p), p.pose) : 'other';
}

/** 틱 끝에 모든 사람의 위치를 기록 (오래된 것은 버림) */
function recordHistory(m: Match): void {
  const lc = m.data.match.lagComp;
  if (!lc) return;
  const n = m.players.length;
  const keep = Math.ceil(lc.historySec * m.data.match.tickRate) + 2;
  const old = m.hist.length >= keep ? m.hist.shift()! : null;
  const s = old && old.s.length === n * HIST_FIELDS ? old.s : new Float32Array(n * HIST_FIELDS);
  for (let i = 0; i < n; i++) {
    const p = m.players[i]!;
    const o = i * HIST_FIELDS;
    s[o] = p.x;
    s[o + 1] = p.z;
    s[o + 2] = p.alt;
    s[o + 3] = p.yaw;
    s[o + 4] = p.pitch;
    s[o + 5] = p.pose;
    s[o + 6] = HELD_CODES.indexOf(heldShape(m, p));
    s[o + 7] = p.life === 'ground' ? 1 : 0;
  }
  m.hist.push({ t: m.time, s });
}

/**
 * 이 사람이 쏠 때 되돌릴 시간(초): 경기 시각 − 화면이 보던 시각(vt).
 * 상한 = min(maxRewindSec, 잰 왕복 지연 + 보간 시간 + 여유) — 일부러 vt 를 옛날로 보내는 꼼수를 막는다. 봇·vt 없음 = 0
 */
export function rewindFor(m: Match, p: Player): number {
  const lc = m.data.match.lagComp;
  const vt = p.input.vt;
  if (!lc || p.bot || vt === undefined || !Number.isFinite(vt)) return 0;
  // 화면 보간은 흔들림에 따라 interpSec~interpMaxSec (RC-079) — 상한은 큰 쪽으로
  const cap = Math.min(lc.maxRewindSec, p.rtt + Math.max(lc.interpSec, lc.interpMaxSec ?? 0) + lc.slackSec);
  return Math.max(0, Math.min(cap, m.time - vt));
}

interface PastState {
  x: number;
  z: number;
  alt: number;
  yaw: number;
  pitch: number;
  pose: number;
  held: HeldShape;
}
const PAST: PastState = { x: 0, z: 0, alt: 0, yaw: 0, pitch: 0, pose: 0, held: 'other' };

/** rewind 초 전의 위치(기록 두 칸 사이를 이어서). 그때 땅 위가 아니었으면 null. 되돌림 0 이거나 기록이 없으면 지금 */
function rewound(m: Match, o: Player, rewind: number): PastState | null {
  const now = (): PastState => {
    PAST.x = o.x;
    PAST.z = o.z;
    PAST.alt = o.alt;
    PAST.yaw = o.yaw;
    PAST.pitch = o.pitch;
    PAST.pose = o.pose;
    PAST.held = heldShape(m, o);
    return PAST;
  };
  const h = m.hist;
  if (rewind <= 0 || h.length === 0) return now();
  const t = m.time - rewind;
  // 이번 틱의 기록은 아직 없다 — 가장 새 기록보다 뒤면 그 기록과 지금 사이
  let a: HistFrame | undefined;
  let b: HistFrame | undefined;
  for (let i = h.length - 1; i >= 0; i--) {
    if (h[i]!.t <= t) {
      a = h[i];
      b = h[i + 1];
      break;
    }
  }
  if (!a) a = h[0]!; // 기록보다 더 옛날 → 가장 오래된 기록
  const i = (o.id - 1) * HIST_FIELDS;
  if (i + HIST_FIELDS > a.s.length) return now();
  if (a.s[i + 7] !== 1) return null;
  if (!b) {
    // a 와 지금 사이
    const k = m.time > a.t ? Math.max(0, Math.min(1, (t - a.t) / (m.time - a.t))) : 1;
    const cur = { ...now() };
    PAST.x = a.s[i]! + (cur.x - a.s[i]!) * k;
    PAST.z = a.s[i + 1]! + (cur.z - a.s[i + 1]!) * k;
    PAST.alt = a.s[i + 2]! + (cur.alt - a.s[i + 2]!) * k;
    PAST.yaw = lerpAngle(a.s[i + 3]!, cur.yaw, k);
    PAST.pitch = a.s[i + 4]! + (cur.pitch - a.s[i + 4]!) * k;
    PAST.pose = k < 0.5 ? a.s[i + 5]! : cur.pose;
    PAST.held = k < 0.5 ? HELD_CODES[a.s[i + 6]!]! : cur.held;
    return PAST;
  }
  if (b.s[i + 7] !== 1) return null;
  const k = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
  PAST.x = a.s[i]! + (b.s[i]! - a.s[i]!) * k;
  PAST.z = a.s[i + 1]! + (b.s[i + 1]! - a.s[i + 1]!) * k;
  PAST.alt = a.s[i + 2]! + (b.s[i + 2]! - a.s[i + 2]!) * k;
  PAST.yaw = lerpAngle(a.s[i + 3]!, b.s[i + 3]!, k);
  PAST.pitch = a.s[i + 4]! + (b.s[i + 4]! - a.s[i + 4]!) * k;
  PAST.pose = (k < 0.5 ? a : b).s[i + 5]!;
  PAST.held = HELD_CODES[(k < 0.5 ? a : b).s[i + 6]!]!;
  return PAST;
}

const lerpAngle = (a: number, b: number, k: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;

/** 부위 판정에 쓰는 캡슐 (매번 새로 만들지 않게 하나를 다시 씀) */
const CAPS: Capsule[] = [];

/**
 * 부위별 피해 (RC-056, gear_design §2.2): 머리 피해 × 부위 배율 → (머리 한 방 처치면 끝) → 방어구(조끼 = 몸통만, 헬멧 = 머리만 — 헬멧은 D 단계) → 체력
 */
function hitPart(m: Match, victim: Player, headDamage: number, headshotKill: boolean, part: Part, by: Player, weapon: string, fixed: number | null = null, pierce = false): void {
  if (isProtected(m, victim)) return; // 착지 보호 (RC-125): 방어구 내구·뽁뽁이·소리도 그대로
  if (fixed !== null) {
    // 피해 고정(킹받는 1·스티로폼 0): 부위 배율·조끼·한 방 없이 그대로
    applyDamage(m, victim, fixed, by, weapon, false, part === PART_HEAD);
    return;
  }
  const zones = hitboxConfig(m.data.match.player).zones;
  const raw = headDamage * zones[PART_KEYS[part]];
  // 저격 머리 한 방은 보호가 있는 헬멧이면 막는다 (§6.4 Q3 — 헤드셋·고깔모자는 못 막음)
  // 철갑탄(E 단계)은 헬멧·조끼를 무시한다
  const helmet = !pierce && gearOn(m) && effectsOf(m.data.gear, victim.helmetTrait).headReduction > 0;
  if (part === PART_HEAD && headshotKill && !helmet) {
    applyDamage(m, victim, Math.max(raw, victim.hp), by, weapon, false, true);
    return;
  }
  if (gearOn(m)) {
    applyDamage(m, victim, pierce ? raw * effectsOf(m.data.gear, victim.shoesTrait).damageTakenMul : wearAdjust(m, victim, raw, part), by, weapon, false, part === PART_HEAD);
    return;
  }
  applyDamage(m, victim, raw, by, weapon, part === PART_TORSO, part === PART_HEAD);
}

/**
 * 방어구 계산 (장비 스위치 켬, §6): 머리 = 헬멧, 몸통 = 조끼(뽁뽁이 무효·택배 상자 찢어짐), 팔·다리 = 방어구 없음(온몸으로 막음 +20%),
 * 신발의 받는 피해 배율은 모든 부위. 맞을 때 소리 나는 장비는 모두에게 연출
 */
function wearAdjust(m: Match, victim: Player, raw: number, part: Part): number {
  const g = m.data.gear;
  const h = effectsOf(g, victim.helmetTrait);
  const v = effectsOf(g, victim.armorTrait);
  const s = effectsOf(g, victim.shoesTrait);
  let dmg = raw * s.damageTakenMul;
  if (part === PART_HEAD) {
    dmg *= 1 - h.headReduction;
    if (victim.helmet && h.hitSound) m.events.push({ e: 'gearFx', id: victim.id, fx: h.hitSound as GearFxKind });
  } else if (part === PART_TORSO) {
    dmg *= h.torsoTakenMul;
    if (victim.armor) {
      if (victim.negateLeft > 0) {
        // 뽁뽁이: 처음 몇 발은 완전히 무효, 다 쓰면 사라짐
        victim.negateLeft--;
        m.events.push({ e: 'gearFx', id: victim.id, fx: 'pop' });
        if (victim.negateLeft <= 0) tearVest(m, victim);
        return 0;
      }
      const red = victim.armorTrait ? v.torsoReduction : (m.data.items.armor[victim.armor]?.reduction ?? 0);
      dmg *= 1 - red;
      if (v.hitSound) m.events.push({ e: 'gearFx', id: victim.id, fx: v.hitSound as GearFxKind });
      if (v.armorBreakAfterHits > 0 && ++victim.armorHits >= v.armorBreakAfterHits) tearVest(m, victim);
    }
  } else {
    dmg *= v.limbTakenMul;
  }
  return dmg;
}

function tearVest(m: Match, p: Player): void {
  p.armor = null;
  p.armorTrait = null;
  p.armorHits = 0;
  p.negateLeft = 0;
  m.events.push({ e: 'gearFx', id: p.id, fx: 'tear' });
}

function fire(m: Match, p: Player): void {
  const w = currentWeapon(p)!;
  const def = m.data.items.weapons[w.id]!;
  const e = gunFx(m, w);
  // 전시용·통관 대기 중: 방아쇠만 철컥
  if (e.cannotFire || m.time < (w.lockUntil ?? 0)) {
    p.cooldown = 0.35;
    m.events.push({ e: 'gearFx', id: p.id, fx: 'dry' });
    return;
  }
  // 방산비리: 몇 발마다 탄 걸림 → 해결하는 동안 못 쏨
  if (w.jamIn !== undefined && e.jamEvery && --w.jamIn <= 0) {
    w.jamIn = m.gearRng.int(e.jamEvery[0], e.jamEvery[1] + 1);
    p.cooldown = e.jamFixSec;
    m.events.push({ e: 'gearFx', id: p.id, fx: 'jam' });
    return;
  }
  // 병맛 탄약 (E 단계): 지금 탄창의 특성
  const a = effectsOf(m.data.gear, w.magTrait);
  if (!e.infiniteAmmo) w.mag--;
  p.cooldown = def.interval * e.intervalMul;
  // 불량 탄약: 탄 하나를 쓰고 안 나감
  if (a.misfireChance > 0 && m.gearRng.next() < a.misfireChance) {
    m.events.push({ e: 'gearFx', id: p.id, fx: 'dry' });
    return;
  }
  p.gunUpUntil = m.time + (m.data.match.player.gunUpSec ?? 1.5);
  p.protectUntil = 0; // 실제로 쏘면 착지 보호 끝 (RC-125 — 화면은 shot 사건으로 같이 끔. 불발·탄 걸림은 그대로)
  // 온김에 한발더: 한 번에 여러 발 (있는 탄만큼)
  let shots = 1;
  for (; shots < a.shotsPerFire && (e.infiniteAmmo || w.mag > 0); shots++) if (!e.infiniteAmmo) w.mag--;
  const cfg = m.data.match.player;
  const ox = p.x;
  const myPose = poseDims(cfg, p.pose);
  const oy = p.alt + myPose.eye;
  const oz = p.z;
  // 앉으면 ×0.8, 엎드리면 ×0.6 (RC-054) · 견착 ×0.6, 조준 ×0.35 (RC-103 사격 방식) · 사람만 ×humanSpreadMul (RC-115, 난수 호출 수는 그대로)
  const spread = def.spread * myPose.spreadMul * aimModeMods(cfg, aimSpreadMode(cfg, p.ads, m.time - p.aimSince)).spreadMul * e.spreadMul * a.spreadMul * (1 + (w.bloom ?? 0)) * humanSpreadMulOf(cfg, p.bot);
  if (e.bloomPerShot > 0) w.bloom = Math.min(3, (w.bloom ?? 0) + e.bloomPerShot);
  const hb = hitboxConfig(cfg);
  const rewind = rewindFor(m, p);
  const range = def.range * e.rangeMul;
  // 거꾸로 조립된: 총알이 뒤로
  const baseYaw = e.reverseFire ? p.yaw + Math.PI : p.yaw;
  const basePitch = e.reverseFire ? -p.pitch : p.pitch;
  const magMul = (w.magsUsed ?? 0) === 0 ? e.firstMagDamageMul : e.afterFirstMagDamageMul;
  const fx = e.soundOverride ?? (a.confetti ? 'confetti' : a.tracer ? 'tracer' : e.loudMul * a.loudMul > 1 ? 'loud' : undefined);
  const fixed = a.fixedDamage ?? e.fixedDamage;
  let firstHit: Player | null = null;
  for (let k = 0; k < def.pellets * shots; k++) {
    const yaw = baseYaw + (m.rng.next() * 2 - 1) * spread;
    const pitch = basePitch + (m.rng.next() * 2 - 1) * spread * 0.6;
    const cp = Math.cos(pitch);
    const dx = Math.sin(yaw) * cp;
    const dy = Math.sin(pitch);
    const dz = Math.cos(yaw) * cp;
    // 벽·건물이 먼저면 피해 없음. 사람은 부위 캡슐(hitbox.ts)로 — 넓은 원기둥으로 먼저 거른 뒤 정밀하게 (RC-056)
    let best = raycast(m.map, ox, oy, oz, dx, dy, dz, range);
    let target: Player | null = null;
    let part: Part = PART_TORSO;
    // 차 몸체 (RC-085): 내가 탄 차는 빼고. 사람보다 먼저 맞으면 차가 맞는다
    let hitVeh: Vehicle | null = null;
    for (const v of m.vehicles) {
      if (v.id === p.vehicle) continue;
      const t = rayVehicle(v, vehKind(m, v), ox, oy, oz, dx, dy, dz);
      if (t < best) {
        best = t;
        hitVeh = v;
      }
    }
    // 가스통 (S2): 지도 광선이 이미 통에서 멈췄으면(같은 거리) 그 통이 맞음 — 차보다 멀면 차가 맞는다
    let hitBarrel: Barrel | null = null;
    const bc = m.data.match.barrels;
    if (bc) {
      for (const b of m.barrels) {
        if (!b.alive) continue;
        const t = rayCylinder(ox, oy, oz, dx, dy, dz, b.x, b.z, bc.r, b.y, b.y + bc.h);
        if (t <= best + 1e-6) {
          best = t;
          hitBarrel = b;
          hitVeh = null;
        }
      }
    }
    for (const o of m.players) {
      if (o === p || o.life !== 'ground') continue;
      // 지연 보정 (RC-059): 쏜 사람이 보던 시점의 위치·자세 (기록이 없거나 되돌림 0 이면 지금)
      const s = rewound(m, o, rewind);
      if (!s) continue;
      if (rayCylinder(ox, oy, oz, dx, dy, dz, s.x, s.z, BROAD_RADIUS, s.alt, s.alt + BROAD_HEIGHT) >= best) continue;
      const hit = rayBody(ox, oy, oz, dx, dy, dz, bodyCapsules(CAPS, s.x, s.z, s.alt, s.yaw, s.pitch, s.pose, s.held, hb));
      if (hit.t < best) {
        best = hit.t;
        target = o;
        part = hit.part;
        hitVeh = null;
        hitBarrel = null;
      }
    }
    const hy = oy + dy * best;
    const head = !!target && part === PART_HEAD;
    const hitHead = !!target && (part === PART_HEAD || e.headAlways); // 알잘딱깔센: 어디를 맞혀도 머리
    m.events.push({ e: 'shot', id: p.id, w: w.id, x0: ox, y0: oy, z0: oz, x1: ox + dx * best, y1: hy, z1: oz + dz * best, hit: !!target, head: hitHead || head, part: target ? (hitHead ? PART_HEAD : part) : -1, ...(fx ? { fx } : {}) });
    if (hitBarrel && bc) damageBarrel(m, hitBarrel, def.headDamage * e.damageMul * a.damageMul * magMul * bc.bulletMul, p);
    if (hitVeh) {
      const vc = m.data.match.vehicles!;
      damageVehicle(m, hitVeh, def.headDamage * e.damageMul * a.damageMul * magMul * vc.bulletMul, p);
    }
    if (target) {
      const rnd = e.randomDamage ? m.gearRng.range(e.randomDamage[0], e.randomDamage[1]) : 1;
      hitPart(m, target, def.headDamage * e.damageMul * a.damageMul * magMul * rnd, def.headshotKill === true, hitHead ? PART_HEAD : part, p, w.id, fixed, a.armorPierce);
      firstHit ??= target;
    }
  }
  // 밀어내기·자리 바꾸기는 사격 한 번에 한 번 (산탄 알갱이마다가 아니라)
  if (firstHit) afterHit(m, p, firstHit, e);
}

/** 맞힌 뒤 효과: 밀어내기(물렁·온김에 맞고감) · 자리 바꾸기(자리바꿔줄게) */
function afterHit(m: Match, p: Player, target: Player, e: Readonly<GearEffects>): void {
  if (target.life !== 'ground' || isProtected(m, target)) return;
  if (e.knockbackM > 0) {
    const d = Math.hypot(target.x - p.x, target.z - p.z) || 1;
    const ux = (target.x - p.x) / d;
    const uz = (target.z - p.z) / d;
    const r = m.data.match.player.radius;
    // 0.25m 씩 밀다가 막히면 멈춤 (벽을 뚫지 않게)
    for (let s = 0.25; s <= e.knockbackM + 1e-9; s += 0.25) {
      const nx = target.x + ux * 0.25;
      const nz = target.z + uz * 0.25;
      if (isBlocked(m.map, nx, nz, r, target.alt)) break;
      target.x = nx;
      target.z = nz;
    }
  }
  if (e.swapOnHitChance > 0 && p.life === 'ground' && m.gearRng.next() < e.swapOnHitChance) {
    [p.x, target.x] = [target.x, p.x];
    [p.z, target.z] = [target.z, p.z];
    [p.alt, target.alt] = [target.alt, p.alt];
  }
}

/** 자기장 안내견: 자기장 안의 안전한 빈 땅으로 (§1.3 — 안쪽 안전한 땅만, 못 찾으면 그대로) */
function teleportSafe(m: Match, p: Player): void {
  const z = m.zone;
  const r = m.data.match.player.radius;
  for (let i = 0; i < 40; i++) {
    const a = m.gearRng.range(0, Math.PI * 2);
    const d = Math.sqrt(m.gearRng.next()) * z.r * 0.8;
    const x = z.x + Math.cos(a) * d;
    const zz = z.z + Math.sin(a) * d;
    if (Math.abs(x) > m.map.half - 5 || Math.abs(zz) > m.map.half - 5 || isBlocked(m.map, x, zz, r * 2)) continue;
    p.x = x;
    p.z = zz;
    p.alt = groundHeight(m.map, x, zz, 0.2, terrainAt(m.map, x, zz), r);
    p.vy = 0;
    p.kvx = 0; // 날아가던 속도도 (S3)
    p.kvz = 0;
    m.events.push({ e: 'gearFx', id: p.id, fx: 'teleport' });
    return;
  }
}

/** 근접 공격: 정면 부채꼴(arc) 안, 사거리 안에서 가장 가까운 적 하나. 벽 너머는 못 친다 */
function swing(m: Match, p: Player, id: string): void {
  const def = m.data.items.melee[id]!;
  const e = meleeFx(m, p, id);
  p.protectUntil = 0; // 휘두르면 착지 보호 끝 (RC-125 — melee 사건)
  p.cooldown = def.interval * e.intervalMul;
  const reach = def.range * e.rangeMul + m.data.match.player.radius;
  let target: Player | null = null;
  let best = reach;
  for (const o of m.players) {
    if (o === p || o.life !== 'ground') continue;
    const dx = o.x - p.x;
    const dz = o.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > best) continue;
    let da = Math.atan2(dx, dz) - p.yaw;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    if (Math.abs(da) > def.arc / 2 && d > m.data.match.player.radius * 2) continue;
    if (Math.abs(o.alt - p.alt) > m.data.match.player.meleeHeight) continue;
    const pc = m.data.match.player;
    if (!hasLineOfSight(m.map, p.x, p.alt + poseDims(pc, p.pose).eye, p.z, o.x, o.alt + poseDims(pc, o.pose).eye, o.z)) continue;
    target = o;
    best = d;
  }
  m.events.push({ e: 'melee', id: p.id, w: id, hit: !!target, ...(e.soundOverride ? { fx: e.soundOverride } : {}) });
  if (!target || isProtected(m, target)) return; // 착지 보호 (RC-125): 방어구 계산·밀림도 건너뜀
  const rnd = e.randomDamage ? m.gearRng.range(e.randomDamage[0], e.randomDamage[1]) : 1;
  const mdmg = e.fixedDamage ?? def.damage * e.damageMul * rnd;
  // 근접은 몸통으로 친다 — 장비 스위치를 켜면 방어구 계산도 몸통 규칙(§6)
  if (gearOn(m) && e.fixedDamage === null) applyDamage(m, target, wearAdjust(m, target, mdmg, PART_TORSO), p, id, false);
  else applyDamage(m, target, mdmg, p, id, e.fixedDamage === null);
  afterHit(m, p, target, e);
  // 반품 들어온 근접 무기: 정해진 만큼 맞히면 부러짐 → 주먹
  if (id !== FISTS && e.breakAfterHits > 0 && ++p.meleeHits >= e.breakAfterHits) {
    p.melee = null;
    p.meleeTrait = null;
    p.meleeHits = 0;
    m.events.push({ e: 'gearFx', id: p.id, fx: 'break' });
  }
}

/** 스스로 쓰러지기 스위치 (RC-146) */
export const flopOn = (d: GameData['match']): boolean => d.features?.flop === true && !!d.player.flop;

/**
 * 스스로 쓰러지기 (RC-146 2a, 사용자 결정): G 로 눕고 다시 누르거나 maxSec 가 지나면 일어난다. 일어나면 standSec 동안 못 쏘고 cooldownSec 뒤 다시 쓸 수 있다.
 * 차 안·스위치 꺼짐이면 안 됨, 땅 위(점프·떨어지는 중 포함)에서만. 누우면 하던 줍기·장전·회복은 취소. 타이머 규칙은 flop.ts flopTick(화면 예측과 같이). 돌려주는 값 = 이번 틱에 누워 있는지
 */
function stepFlop(m: Match, p: Player, key: boolean, inVehicle: boolean, dt: number): boolean {
  const fc = m.data.match.player.flop;
  const st = { left: p.flopLeft, ready: p.flopReady };
  const r = flopTick(st, key, flopOn(m.data.match) && !inVehicle && p.life === 'ground', fc, dt);
  p.flopLeft = st.left;
  p.flopReady = st.ready;
  if (r.stood) {
    p.cooldown = Math.max(p.cooldown, fc?.standSec ?? 0);
    p.pose = POSE_STAND;
  }
  if (r.started) {
    p.pickLeft = 0;
    p.reloadLeft = 0;
    p.healLeft = 0;
    p.healRef = null;
    p.tapPending = 0;
  }
  return r.flopping;
}

function stepPlayer(m: Match, p: Player, dt: number): void {
  const cfg = m.data.match.player;
  const items = m.data.items;
  const actions = p.actions;
  p.actions = [];
  if (p.life === 'dead') return;
  const inp = p.input;
  p.yaw = inp.yaw;
  p.pitch = inp.pitch;

  if (p.life === 'plane') {
    p.x = m.plane.x;
    p.z = m.plane.z;
    if (actions.includes('jump') || m.plane.t >= m.plane.duration) {
      p.life = 'air';
      p.alt = m.data.match.plane.altitude;
      m.events.push({ e: 'jump', id: p.id });
    }
    return;
  }

  // 탄 채로 끊긴 사람을 이어받은 봇은 내린다 (RC-087 — 봇은 운전 안 함). 내릴 자리가 없으면 다음 틱에 다시
  if (p.bot && p.vehicle !== null) leaveVehicle(m, p, true);
  const healing = p.healLeft > 0;
  // 차에 탄 사람 (RC-085): 걷지 않고 자리 자세. 위치는 stepVehicles 가 자리에 맞춘다
  const veh = p.vehicle !== null ? vehicleOf(m, p.vehicle) : null;
  // 자세 (RC-054): 땅에 서 있을 때만. 달리기·점프를 누르면 일어선다 (점프는 그 틱엔 일어서기만)
  const jumpKey = actions.includes('jump');
  // 스스로 쓰러지기 (RC-146 2a): 땅 위(점프·낙하 중 포함)에서 G — 판정은 엎드림(pose 2) 그대로, 그동안 아무것도 못 함
  const wasFlop = p.flopLeft > 0; // 일어나는 틱엔 점프 안 함
  const flopping = stepFlop(m, p, actions.includes('flop'), veh !== null, dt);
  const wasDown = p.pose !== POSE_STAND;
  const pose = flopping ? POSE_PRONE : veh ? ((vehKind(m, veh).seatsAt[p.seat]?.pose ?? POSE_STAND) as Pose) : resolvePose(p.pose, inp.pose ?? POSE_STAND, { enabled: posturesOn(m.data.match), onGround: p.life === 'ground' && (p.vy ?? 0) === 0, sprint: inp.sprint, jump: jumpKey });
  if (pose !== p.pose && !flopping) {
    p.cooldown = Math.max(p.cooldown, poseChangeSec(cfg, p.pose, pose)); // 바꾸는 동안 사격 불가
    p.pose = pose;
  } else if (pose !== p.pose) {
    p.pose = pose;
  }
  const jump = jumpKey && pose === POSE_STAND && !wasDown && !flopping && !wasFlop;
  // 사격 방식 (RC-103): 견착·조준은 조금·많이 느리고 조준은 달리기 불가 (화면 예측도 같은 aimModeMods)
  const ads = !veh && p.life === 'ground' ? (inp.ads ?? 0) : 0;
  if (ads !== 0 && p.ads === 0) p.aimSince = m.time; // 견착 → 조준은 이어서 (짧게 눌러 조준을 켜도 누른 순간부터 셈)
  p.ads = ads;
  const am = aimModeMods(cfg, p.ads);
  // 들고 있는 총·헬멧·조끼·신발의 이동 효과 (화면 예측도 같은 moveMods)
  const mods = playerMoveMods(m, p);
  const speedMul = mods.speedMul * am.speedMul;
  const bx = p.x;
  const bz = p.z;
  const landed = veh ? false : stepBody(
    p,
    {
      mx: flopping ? 0 : inp.mx, mz: flopping ? 0 : inp.mz, sprint: inp.sprint && am.canSprint && !flopping, healing, jump, pose, yaw: inp.yaw, picking: p.pickLeft > 0,
      ...(speedMul !== 1 ? { speedMul } : {}),
      ...(mods.jumpMul !== 1 ? { jumpMul: mods.jumpMul } : {}),
      ...(mods.burst ? { burst: mods.burst } : {}),
      ...(mods.slideRate > 0 ? { slideRate: mods.slideRate } : {}),
    },
    m.map, cfg, dt,
  );
  // 만보기 신발: 땅에서 100m 걸을 때마다 체력 +healPer100m
  const heal100 = p.shoesTrait ? effectsOf(m.data.gear, p.shoesTrait).healPer100m : 0;
  if (heal100 > 0 && p.life === 'ground') {
    p.walkAcc += Math.hypot(p.x - bx, p.z - bz);
    while (p.walkAcc >= 100) {
      p.walkAcc -= 100;
      p.hp = Math.min(cfg.maxHp, p.hp + heal100);
    }
  }
  if (landed) {
    m.events.push({ e: 'land', id: p.id });
    // 착지 보호 (RC-125): 리뷰 "착지하자마자 보이지 않는 적에게 죽음"
    p.protectUntil = m.time + (m.data.match.player.landProtectSec ?? 0);
  }
  if (p.life !== 'ground') return;

  for (const a of flopping ? [] : actions) {
    if (a === 'pickup') {
      // F: 타고 있으면 내리기, 아니면 아이템보다 가까운 차에 타기 (RC-085)
      if (p.vehicle !== null) leaveVehicle(m, p, true);
      else if (!tryEnterVehicle(m, p)) startPickup(m, p);
    } else if (a === 'reload') startReload(m, p);
    else if (a === 'heal') {
      if (!(p.vehicle !== null && p.seat === 0)) startHeal(m, p); // 운전 중엔 못 씀
    }
    else if (a === 'slot1' || a === 'slot2' || a === 'slot3') {
      const s = a === 'slot1' ? 0 : a === 'slot2' ? 1 : 2;
      if (s !== p.slot) {
        p.slot = s;
        p.reloadLeft = 0;
        p.cooldown = Math.max(p.cooldown, 0.3);
      }
    }
  }

  for (const r of p.inv.splice(0)) if (!flopping) applyInv(m, p, r);
  stepPickup(m, p, dt);
  // 병맛 장비 (C 단계): 자기장 안내견 순간이동 · 1초당 -1발 · 연사 퍼짐이 쉬면 줄어듦
  if (p.teleportAt > 0 && m.time >= p.teleportAt) {
    p.teleportAt = 0;
    // 그 사이 버렸으면 끝 (§1.3 — 버리면 효과 없음)
    const still = p.weapons.some((x) => x && gunFx(m, x).teleportOnPickup > 0);
    if (still && p.life === 'ground') teleportSafe(m, p);
  }
  const heldGun = currentWeapon(p);
  if (heldGun?.trait) {
    const ge = gunFx(m, heldGun);
    if (ge.magDrainPerSec > 0 && p.life === 'ground' && heldGun.mag > 0) {
      heldGun.drain = (heldGun.drain ?? 0) + ge.magDrainPerSec * dt;
      while (heldGun.drain >= 1 && heldGun.mag > 0) {
        heldGun.drain -= 1;
        heldGun.mag--;
      }
    }
    if (heldGun.bloom && !inp.fire) heldGun.bloom = Math.max(0, heldGun.bloom - dt * 1.5);
  }
  // 꺼내는 시간 (RC-058): 손에 든 총이 바뀌면(줍기·칸 바꾸기) 그 총의 drawSec 동안 못 쏜다
  const gunNow = currentWeapon(p)?.id ?? null;
  if (gunNow !== p.drawnId) {
    p.drawnId = gunNow;
    if (gunNow) p.cooldown = Math.max(p.cooldown, items.weapons[gunNow]!.drawSec ?? 0);
  }
  p.cooldown = Math.max(0, p.cooldown - dt);
  p.holdWait = Math.max(0, p.holdWait - dt);
  if (p.healLeft > 0 && p.healRef && (inp.mx !== 0 || inp.mz !== 0) && effectsOf(m.data.gear, p.healRef).stillOnly) {
    // 5분만 더: 움직이면 취소 (아이템은 그대로)
    p.healLeft = 0;
    p.healRef = null;
  }
  if (p.healLeft > 0) {
    p.healLeft -= dt;
    if (p.healLeft <= 0 && p.healRef) {
      finishHeal(m, p, p.healRef);
      p.healLeft = 0;
      p.healRef = null;
    }
  }
  stepHealFx(m, p, dt);
  const w = currentWeapon(p);
  if (p.reloadLeft > 0 && w) {
    p.reloadLeft -= dt;
    if (p.reloadLeft <= 0) {
      const def = items.weapons[w.id]!;
      const n = Math.min(magSizeOf(m.data.gear, def.mag, w.trait) - w.mag, p.ammo[def.ammo]);
      w.mag += n;
      p.ammo[def.ammo] -= n;
      p.reloadLeft = 0;
      // 병맛 탄약 (E 단계): 새로 채운 탄창에 줄의 맨 앞 특성 (탄창을 다 비우지 않고 갈아도 새 탄창 기준)
      if (n > 0) w.magTrait = p.ammoQ[def.ammo].shift();
      if (w.trait) w.magsUsed = (w.magsUsed ?? 0) + 1;
    }
  }
  // 차에 타면 근접 공격 못 함 (RC-085)
  const melee = p.vehicle === null && !flopping ? heldMelee(p) : null;
  // 근접 (RC-055): 클릭(attack)마다 한 번 — 간격(tapInterval) 안이면 1방까지 저장했다가 간격이 끝나면 나간다.
  // 누르고 있으면 예전처럼 interval 마다 자동(봇은 이 길만 씀 → 봇 동작·난수 순서 그대로)
  const taps = melee ? actions.filter((a) => a === 'attack').length : 0;
  if (!melee) p.tapPending = 0;
  if (melee && p.healLeft <= 0) {
    const mdef = m.data.items.melee[melee]!;
    let pending = p.tapPending + taps;
    if (pending > 0 && p.cooldown <= 1e-6) {
      swing(m, p, melee);
      // 연타 중이면 앞 간격에서 이어서 잰다(남은 자투리를 한 틱까지만 넘김) → 0.15초는 4·5틱이 섞여 평균 0.15초
      const base = p.tapReadyAt > m.time - dt ? p.tapReadyAt : m.time; // 쉬다가 처음 누른 것이면 지금부터
      const mfx = meleeFx(m, p, melee);
      const next = base + (mdef.tapInterval ?? mdef.interval) * mfx.intervalMul;
      p.tapReadyAt = next;
      p.cooldown = Math.max(0, next - m.time);
      p.holdWait = mdef.interval * mfx.intervalMul;
      pending--;
    }
    p.tapPending = Math.min(1, pending);
    if (inp.fire && taps === 0 && p.tapPending === 0 && p.cooldown <= 0 && p.holdWait <= 0) swing(m, p, melee);
  }
  // 퇴근 5분 전 폭주 중 달리면 사격 불가 (§5.1)
  if (inp.fire && !flopping && w && p.healLeft <= 0 && p.reloadLeft <= 0 && seatCanFire(m, p, w.id) && !(p.burstLeft > 0 && inp.sprint && (inp.mx !== 0 || inp.mz !== 0))) {
    const def = items.weapons[w.id]!;
    const trigger = def.auto || !p.prevFire;
    if (w.mag <= 0) {
      if (trigger) startReload(m, p);
    } else if (trigger && p.cooldown <= 0) {
      fire(m, p);
    }
  }
  p.prevFire = inp.fire;
}

/** 시뮬레이션 1틱 */
export function stepMatch(m: Match, dt: number): void {
  if (m.phase === 'ended') return;
  m.time += dt;

  const pl = m.plane;
  if (pl.t < pl.duration) {
    pl.t = Math.min(pl.duration, pl.t + dt);
    const k = pl.t / pl.duration;
    pl.x = pl.x0 + (pl.x1 - pl.x0) * k;
    pl.z = pl.z0 + (pl.z1 - pl.z0) * k;
  }

  for (const p of m.players) if (p.brain && p.life !== 'dead') thinkBot(m, p, dt);
  for (const p of m.players) stepPlayer(m, p, dt);
  stepVehicles(m, dt);

  if (m.phase === 'plane' && m.players.every((p) => p.life !== 'plane')) m.phase = 'playing';
  recordHistory(m);

  const z = m.zone;
  const before = `${z.phase}:${z.stage}`;
  stepZone(z, m.data.match.zone, m.rng, m.map.half, dt);
  if (`${z.phase}:${z.stage}` !== before) {
    m.events.push({ e: 'zone', phase: z.phase, stage: z.stage });
    if (z.stage === 'wait') maybeSendUfo(m);
  }
  stepUfos(m);
  for (const p of m.players) {
    if ((p.life === 'ground' || p.life === 'air') && isOutsideZone(z, p.x, p.z)) applyDamage(m, p, z.dps * dt, null, null, false);
  }

  const humansOut = m.data.match.endWhenHumansOut && m.hadHumans && !m.players.some((p) => !p.bot && p.life !== 'dead');
  if (aliveCount(m) <= 1 || humansOut) {
    const alive = m.players.filter((p) => p.life !== 'dead');
    // 사람이 모두 탈락해 끝나면 남은 봇은 공동 1위(생존)로 둔다
    for (const p of alive) {
      p.placement = 1;
      p.outAt = m.time;
    }
    m.winner = alive.length === 1 ? alive[0]!.id : null;
    m.endReason = alive.length <= 1 ? 'last' : 'humansOut';
    m.phase = 'ended';
    m.events.push({ e: 'end', winner: m.winner, reason: m.endReason });
  }
}

/** UFO 보급상자 스위치 */
export const supplyOn = (m: Pick<Match, 'data'>): boolean => m.data.match.features?.supplyDrop === true && !!m.data.match.supplyDrop;

/** 자기장이 새 단계 기다림에 들어갔을 때: 정한 단계면 UFO 를 보낸다 — 다음 안전 구역 안 빈 땅 (건물·지붕·물체 위 아님) */
function maybeSendUfo(m: Match): void {
  const sd = m.data.match.supplyDrop;
  if (!supplyOn(m) || !sd || !sd.phases.includes(m.zone.phase + 1)) return;
  const z = m.zone;
  const g = m.dropRng;
  const R = Math.max(1, z.toR * sd.landInsideK);
  for (let i = 0; i < 80; i++) {
    const a = g.range(0, Math.PI * 2);
    const d = Math.sqrt(g.next()) * R;
    const x = z.toX + Math.cos(a) * d;
    const zz = z.toZ + Math.sin(a) * d;
    if (Math.abs(x) > m.map.half - 20 || Math.abs(zz) > m.map.half - 20) continue;
    // 빈 땅: 발 높이에서 안 막히고, 위로 아무것도 없음(가장 높은 면이 땅)
    const ground = terrainAt(m.map, x, zz);
    if (isBlocked(m.map, x, zz, sd.clearM, ground) || groundHeight(m.map, x, zz, sd.clearM, 1000, 0) > ground + 0.3) continue;
    const fa = g.range(0, Math.PI * 2);
    const t0 = m.time;
    const t1 = t0 + sd.approachSec;
    const t2 = t1 + sd.heightM / sd.descendSpeed;
    const u: Ufo = {
      id: m.ufos.length + 1, x, z: zz, y: ground,
      fromX: Math.max(-m.map.half, Math.min(m.map.half, x + Math.cos(fa) * sd.spawnDistM)),
      fromZ: Math.max(-m.map.half, Math.min(m.map.half, zz + Math.sin(fa) * sd.spawnDistM)),
      h: sd.heightM, t0, t1, t2, t3: t2 + sd.leaveSec, landed: false,
    };
    m.ufos.push(u);
    m.events.push({ e: 'ufo', ufo: { ...u } });
    return;
  }
}

/** 상자가 땅에 닿을 때: 아래 있던 사람은 옆으로 살짝 밀고(피해 없음), 아이템 3~4개를 상자 주위에 */
function stepUfos(m: Match): void {
  for (const u of m.ufos) {
    if (u.landed || m.time < u.t2) continue;
    u.landed = true;
    landCrate(m, u);
  }
}

function landCrate(m: Match, u: Ufo): void {
  const sd = m.data.match.supplyDrop!;
  const g = m.dropRng;
  const r = m.data.match.player.radius;
  for (const p of m.players) {
    if (p.life !== 'ground' || p.alt > u.y + 1) continue;
    const d = Math.hypot(p.x - u.x, p.z - u.z);
    if (d >= sd.clearM * 0.6) continue;
    const ux = d > 0.01 ? (p.x - u.x) / d : 1;
    const uz = d > 0.01 ? (p.z - u.z) / d : 0;
    const nx = u.x + ux * sd.clearM * 0.7;
    const nz = u.z + uz * sd.clearM * 0.7;
    if (!isBlocked(m.map, nx, nz, r, p.alt)) {
      p.x = nx;
      p.z = nz;
    }
  }
  const items = m.data.items;
  const gear = gearOn(m) ? m.data.gear : null;
  const list: { kind: ItemKind; ref: string; amount: number; trait?: string }[] = [];
  // 총 1 (희귀 이상 보장 — 외계 alienChance) + 맞는 탄약 묶음
  const guns = Object.keys(items.weapons);
  const gun = guns[g.int(0, guns.length)]!;
  const gt = gear ? (pickTraitOf(g, gear, 'gun', gun, g.next() < sd.alienChance ? ['alien'] : ['rare']) ?? pickTraitOf(g, gear, 'gun', gun, ['rare', 'alien'])) : null;
  list.push({ kind: 'weapon', ref: gun, amount: magSizeOf(m.data.gear, items.weapons[gun]!.mag, gt), ...(gt ? { trait: gt } : {}) });
  const ammo = items.weapons[gun]!.ammo;
  for (let i = 0; i < sd.ammoPacks; i++) list.push({ kind: 'ammo', ref: ammo, amount: items.ammo[ammo].pickup });
  // 헬멧·조끼·신발 중 n 개 (희귀 위주, 장비 스위치가 꺼져 있으면 조끼만 — 헬멧·신발은 장비 기능)
  const best = Object.entries(items.armor).sort((a, b) => b[1].level - a[1].level)[0]?.[0];
  const wearKinds: ('armor' | 'helmet' | 'shoes')[] = gear ? ['armor', 'helmet', 'shoes'] : ['armor'];
  const nWear = g.int(sd.wearCount[0], sd.wearCount[1] + 1);
  for (let i = 0; i < nWear && wearKinds.length; i++) {
    const kind = wearKinds.splice(g.int(0, wearKinds.length), 1)[0]!;
    const ref = kind === 'armor' ? best : kind === 'helmet' ? Object.keys(m.data.gear.helmets)[0] : Object.keys(m.data.gear.shoes)[0];
    if (!ref) continue;
    const slot = kind === 'armor' ? 'vest' : kind;
    const t = gear ? (pickTraitOf(g, gear, slot, ref, ['rare']) ?? pickTraitOf(g, gear, slot, ref, ['silly'])) : null;
    list.push({ kind, ref, amount: 1, ...(t ? { trait: t } : {}) });
  }
  list.push({ kind: 'heal', ref: sd.heal, amount: 1 });
  // 상자 둘레에 고르게
  list.forEach((it, i) => {
    const a = (i / list.length) * Math.PI * 2 + g.range(-0.3, 0.3);
    let x = u.x + Math.cos(a) * sd.scatterM;
    let zz = u.z + Math.sin(a) * sd.scatterM;
    if (isBlocked(m.map, x, zz, 0.3)) {
      x = u.x;
      zz = u.z;
    }
    const item = addItem(m, it.kind, it.ref, it.amount, x, zz, terrainAt(m.map, x, zz), true, it.trait);
    item.supply = true;
  });
}

// ---- 병맛 차량 (RC-085, terrain_vehicle_plan §5) ----

/** 차량 스위치 */
export const vehiclesOn = (m: Pick<Match, 'data'>): boolean => m.data.match.features?.vehicles === true && !!m.data.match.vehicles;

export const vehKind = (m: Match, v: Vehicle): VehicleKindConfig => m.data.match.vehicles!.kinds[v.kind]!;
export const vehicleOf = (m: Match, id: number): Vehicle | null => m.vehicles.find((v) => v.id === id) ?? null;
const playerById = (m: Match, id: number): Player | null => {
  const p = m.players[id - 1];
  return p && p.id === id ? p : (m.players.find((o) => o.id === id) ?? null);
};

/** 마을 둘레(마을 반지름 × spawnRing)의 빈 땅에 차를 놓는다 — m.vehRng 만 쓴다 */
function spawnVehicles(m: Match): void {
  const vc = m.data.match.vehicles;
  if (!vehiclesOn(m) || !vc || !m.map.towns.length) return;
  const g = m.vehRng;
  const weights: Record<string, number> = {};
  for (const [id, k] of Object.entries(vc.kinds)) weights[id] = k.weight;
  for (let i = 0; i < vc.count; i++) {
    const kind = weightedPick(g, weights);
    const k = vc.kinds[kind]!;
    // 놓을 마을 종류 (의자 = 도시·공단, RC-088). 그런 마을이 없으면 아무 마을
    const only = k.towns?.length ? m.map.towns.filter((t) => k.towns!.includes(t.kind)) : [];
    const towns = only.length ? only : m.map.towns;
    for (let tries = 0; tries < 30; tries++) {
      const t = towns[g.int(0, towns.length)]!;
      const a = g.range(0, Math.PI * 2);
      const d = t.r * g.range(vc.spawnRing[0], vc.spawnRing[1]);
      const x = t.x + Math.cos(a) * d;
      const z = t.z + Math.sin(a) * d;
      if (Math.abs(x) > m.map.half - 20 || Math.abs(z) > m.map.half - 20) continue;
      const ground = terrainAt(m.map, x, z);
      // 빈 땅: 둘레가 안 막히고 위에 아무것도 없음 · 다른 차와 떨어짐
      if (isBlocked(m.map, x, z, k.radius * 1.5, ground) || groundHeight(m.map, x, z, k.radius, 1000, 0) > ground + 0.3) continue;
      if (m.vehicles.some((o) => Math.hypot(o.x - x, o.z - z) < 4)) continue;
      m.vehicles.push({ id: m.vehicles.length + 1, kind, x, z, y: ground, yaw: g.range(-Math.PI, Math.PI), speed: 0, ...(k.rocket ? { fuel: k.rocket.fuelSec } : {}), hp: k.hp, seats: new Array<number | null>(k.seats).fill(null), lastHitBy: null, ramCd: new Map() });
      break;
    }
  }
}

/** F 를 눌렀을 때: 가장 가까운 아이템보다 가까운, 빈자리 있는 차에 탄다 (봇은 아직 안 탐 — V1c) */
function tryEnterVehicle(m: Match, p: Player): boolean {
  const vc = m.data.match.vehicles;
  if (!m.vehicles.length || !vc || p.bot || p.life !== 'ground' || (p.vy ?? 0) !== 0) return false;
  let best: Vehicle | null = null;
  let bestD = vc.enterRange;
  for (const v of m.vehicles) {
    if (Math.abs(p.alt - v.y) > 1.5 || !v.seats.includes(null)) continue;
    const d = Math.hypot(v.x - p.x, v.z - p.z);
    // 벽 너머 차는 못 탄다 (허리 높이에서 차 가운데까지 막힘 없음)
    if (d < bestD && hasLineOfSight(m.map, p.x, p.alt + 0.6, p.z, v.x, v.y + 0.5, v.z)) {
      best = v;
      bestD = d;
    }
  }
  if (!best) return false;
  const it = nearestItem(m, p, m.data.match.player.pickupRange);
  if (it && Math.hypot(it.x - p.x, it.z - p.z) < bestD) return false;
  const seat = best.seats.indexOf(null);
  best.seats[seat] = p.id;
  p.vehicle = best.id;
  p.seat = seat;
  p.vy = 0;
  p.kvx = 0; // 날아가던 속도도 (S3)
  p.kvz = 0;
  p.pickLeft = 0;
  p.pickItem = -1;
  if (seat === 0) {
    p.healLeft = 0; // 운전하면 회복 취소
    p.healRef = null;
  }
  placeRider(m, best, vehKind(m, best), p);
  m.events.push({ e: 'vehEnter', id: p.id, veh: best.id, seat });
  return true;
}

/** 차에서 내린다. place = 차 옆 빈 땅에 내려 놓기 (죽을 때는 그 자리). 내릴 곳이 모두 막혔으면 안 내린다 */
function leaveVehicle(m: Match, p: Player, place: boolean): void {
  const v = p.vehicle !== null ? vehicleOf(m, p.vehicle) : null;
  if (place && v && !placeOutside(m, p, v)) return;
  p.vehicle = null;
  const seat = p.seat;
  p.seat = 0;
  p.pose = POSE_STAND;
  p.vy = 0;
  p.kvx = 0; // 날아가던 속도도 (S3)
  p.kvz = 0;
  if (!v) return;
  if (v.seats[seat] === p.id) v.seats[seat] = null;
  m.events.push({ e: 'vehExit', id: p.id, veh: v.id });
}

/** 차 옆(오른쪽·왼쪽·뒤·앞 순서)의 빈 땅으로 — 차에서 그곳까지 벽이 없어야 함. 다 막혔으면 false (그대로 탄 채) */
function placeOutside(m: Match, p: Player, v: Vehicle): boolean {
  const k = vehKind(m, v);
  const r = m.data.match.player.radius;
  const s = Math.sin(v.yaw);
  const c = Math.cos(v.yaw);
  const side = k.halfWidth + r + 0.35;
  const back = Math.max(k.halfLength, ...k.seatsAt.map((q) => -q.forward)) + r + 0.35;
  const cands: [number, number][] = [[side, 0], [-side, 0], [0, -back], [0, k.halfLength + r + 0.35]];
  for (const [sd, f] of cands) {
    const x = v.x + s * f + c * sd;
    const z = v.z + c * f - s * sd;
    const alt = groundHeight(m.map, x, z, r, v.y + 0.6, 0.6);
    if (Math.abs(alt - v.y) > 1.2 || isBlocked(m.map, x, z, r, alt)) continue;
    if (!hasLineOfSight(m.map, v.x, v.y + 0.5, v.z, x, alt + 0.5, z)) continue;
    p.x = x;
    p.z = z;
    p.alt = alt;
    return true;
  }
  return false;
}

function placeRider(m: Match, v: Vehicle, k: VehicleKindConfig, p: Player): void {
  const q = seatPos(v, k, p.seat);
  p.x = q.x;
  p.z = q.z;
  p.alt = q.alt;
  p.vy = 0;
  p.kvx = 0; // 날아가던 속도도 (S3)
  p.kvz = 0;
}

/** 이 자리에서 이 총을 쏠 수 있는가: 운전자 못 쏨, 동승자는 passengerGuns 만 */
function seatCanFire(m: Match, p: Player, gun: string): boolean {
  if (p.vehicle === null) return true;
  if (p.seat === 0) return false;
  return m.data.match.vehicles?.passengerGuns.includes(gun) === true;
}

/** 차에 피해. 체력이 다하면 폭발 */
function damageVehicle(m: Match, v: Vehicle, dmg: number, by: Player | null): void {
  if (v.hp <= 0 || dmg <= 0) return;
  v.hp -= dmg;
  if (by) {
    v.lastHitBy = by.id;
    m.events.push({ e: 'vehHit', veh: v.id, by: by.id, hp: Math.max(0, Math.round(v.hp)) });
  }
  if (v.hp <= 0) explodeVehicle(m, v);
}

/** 폭발: 탄 사람을 내려놓고, 반경 안의 사람에게 거리만큼 줄어드는 피해 (마지막으로 맞힌 사람 기록), 차는 없어진다 */
function explodeVehicle(m: Match, v: Vehicle): void {
  const k = vehKind(m, v);
  const i = m.vehicles.indexOf(v);
  if (i >= 0) m.vehicles.splice(i, 1);
  v.hp = 0;
  m.events.push({ e: 'vehBoom', veh: v.id, x: v.x, y: v.y, z: v.z });
  const r = m.data.match.player.radius;
  for (let s = 0; s < v.seats.length; s++) {
    const id = v.seats[s];
    if (id === null || id === undefined) continue;
    v.seats[s] = null;
    const p = playerById(m, id);
    if (!p) continue;
    p.vehicle = null;
    p.seat = 0;
    p.pose = POSE_STAND;
    p.alt = groundHeight(m.map, p.x, p.z, r, p.alt + 0.1, 0.6);
    m.events.push({ e: 'vehExit', id: p.id, veh: v.id });
  }
  const by = v.lastHitBy !== null ? playerById(m, v.lastHitBy) : null;
  for (const o of m.players) {
    if (o.life !== 'ground' && o.life !== 'air') continue;
    const d = Math.hypot(o.x - v.x, o.z - v.z, o.alt - v.y);
    if (d >= k.explodeRadius) continue;
    // 벽 뒤는 안전 (차 가운데 → 몸 가운데)
    if (!hasLineOfSight(m.map, v.x, v.y + 0.5, v.z, o.x, o.alt + 0.9, o.z)) continue;
    applyDamage(m, o, k.explodeDamage * (1 - d / k.explodeRadius), by, v.kind, false);
  }
  // 근처 가스통도 터질 수 있다
  for (const b of m.barrels) {
    if (!b.alive) continue;
    const d = Math.hypot(b.x - v.x, b.z - v.z, b.y + 0.5 - v.y);
    if (d < k.explodeRadius) damageBarrel(m, b, k.explodeDamage * (1 - d / k.explodeRadius), by);
  }
}

/**
 * 크게 날리기 (S3, 사용자 선택): 땅 위 살아 있는 사람을 폭발 반대쪽으로 띄워 날린다 (세기 k = 1 − 거리/반경).
 * 높이 launchUp·수평 launchSpeed 에 비례, 벽은 stepBody 가 막음, 떨어지는 피해 없음. 차에 탄 사람·착지 보호 중(사람이 일으킨 폭발)은 안 날아감
 */
function launch(m: Match, o: Player, cx: number, cz: number, k: number, by: Player | null): void {
  const bc = m.data.match.barrels!;
  if (o.life !== 'ground' || o.vehicle !== null || k <= 0) return;
  if (by && isProtected(m, o)) return;
  if (bc.launchUp <= 0 && bc.launchSpeed <= 0) return;
  const d = Math.hypot(o.x - cx, o.z - cz);
  // 바로 위에 있으면 방향이 없으니 몸이 보는 반대쪽
  const ux = d > 0.05 ? (o.x - cx) / d : -Math.sin(o.yaw);
  const uz = d > 0.05 ? (o.z - cz) / d : -Math.cos(o.yaw);
  const g = m.data.match.player.gravity;
  o.vy = Math.max(o.vy ?? 0, Math.sqrt(2 * g * bc.launchUp * k));
  o.kvx = (o.kvx ?? 0) + ux * bc.launchSpeed * k;
  o.kvz = (o.kvz ?? 0) + uz * bc.launchSpeed * k;
}

/** 가스통에 피해 (S2). 체력이 다하면 폭발 — 쏜 사람이 처치자 */
function damageBarrel(m: Match, b: Barrel, dmg: number, by: Player | null): void {
  if (!b.alive || b.hp <= 0 || dmg <= 0) return;
  b.hp -= dmg;
  if (by && b.hp > 0) m.events.push({ e: 'barrelHit', id: b.id, by: by.id });
  if (b.hp <= 0) explodeBarrels(m, b, by);
}

/**
 * 폭발: 통을 지도에서 빼고(몸·총알·시야를 더 막지 않음), 반경 안·벽 뒤가 아닌 사람에게 거리만큼 줄어드는 피해,
 * 차·다른 통에도 피해. 연쇄는 대기열로(목록 순서 — 결정론), 연쇄로 터진 통도 처음 쏜 사람이 처치자.
 */
function explodeBarrels(m: Match, first: Barrel, by: Player | null): void {
  const bc = m.data.match.barrels!;
  const queue: Barrel[] = [first];
  first.hp = 0;
  for (let qi = 0; qi < queue.length; qi++) {
    const b = queue[qi]!;
    removeBarrel(m.map, b);
    const cy = b.y + bc.h * 0.5;
    m.events.push({ e: 'barrelBoom', id: b.id, x: b.x, y: cy, z: b.z });
    for (const o of m.players) {
      if (o.life !== 'ground' && o.life !== 'air') continue;
      const d = Math.hypot(o.x - b.x, o.z - b.z, o.alt + 0.9 - cy);
      if (d >= bc.radius) continue;
      if (!hasLineOfSight(m.map, b.x, cy, b.z, o.x, o.alt + 0.9, o.z)) continue;
      const k = 1 - d / bc.radius;
      applyDamage(m, o, bc.damage * k, by, 'barrel', false);
      launch(m, o, b.x, b.z, k, by);
    }
    for (const v of [...m.vehicles]) {
      const d = Math.hypot(v.x - b.x, v.z - b.z, v.y - cy);
      if (d < bc.radius) damageVehicle(m, v, bc.damage * bc.vehicleMul * (1 - d / bc.radius), by);
    }
    for (const o of m.barrels) {
      if (!o.alive || o.hp <= 0) continue;
      const d = Math.hypot(o.x - b.x, o.z - b.z);
      if (d >= bc.radius) continue;
      o.hp -= bc.damage * bc.chainMul * (1 - d / bc.radius);
      if (o.hp <= 0) queue.push(o);
    }
  }
}

/** 차 움직이기 (모든 사람이 움직인 뒤): 운전자 입력 → 이동·경사 → 벽 충돌 피해 → 치임 → 탄 사람 자리 맞추기 */
function stepVehicles(m: Match, dt: number): void {
  if (!m.vehicles.length) return;
  const vc = m.data.match.vehicles!;
  const pr = m.data.match.player.radius;
  for (const v of m.vehicles.slice()) {
    if (v.hp <= 0) continue;
    const k = vehKind(m, v);
    const dId = v.seats[0];
    const driver = dId !== null && dId !== undefined ? playerById(m, dId) : null;
    const drive = driver && driver.life === 'ground' && driver.healLeft <= 0 && !driver.bot; // 못 내린 봇은 몰지 않음 (RC-087)
    const res = stepVehicle(v, drive ? driver.input.mx : 0, drive ? driver.input.mz : 0, m.map, k, dt);
    v.thrust = res.thrust;
    // 로켓 연료: 아무도 안 타면 천천히 다시 차오름 (RC-088)
    if (k.rocket && !driver) v.fuel = Math.min(k.rocket.fuelSec, (v.fuel ?? 0) + (k.rocket.fuelSec / k.rocket.refillSec) * dt);
    if (res.crash > k.crashMinSpeed) damageVehicle(m, v, (res.crash - k.crashMinSpeed) * k.crashDamagePerMs, null);
    if (v.hp <= 0) continue;
    // 치임: 움직이는 쪽(앞 또는 뒤)에 닿은 걷는 사람
    const sp = Math.abs(v.speed);
    if (sp > k.ramMinSpeed) {
      const dir = Math.sign(v.speed);
      const fx = Math.sin(v.yaw) * dir;
      const fz = Math.cos(v.yaw) * dir;
      const reach = k.radius + pr;
      for (const o of m.players) {
        if (o.life !== 'ground' || o.vehicle !== null) continue;
        if (o.alt > v.y + k.bodyH || o.alt + 1 < v.y) continue;
        const dx = o.x - v.x;
        const dz = o.z - v.z;
        const d = Math.hypot(dx, dz);
        if (d >= reach || (d > 0.01 && (dx * fx + dz * fz) / d < 0.2)) continue;
        if (m.time < (v.ramCd.get(o.id) ?? -1)) continue;
        if (drive && isProtected(m, o)) continue; // 착지 보호 (RC-125): 사람이 모는 차에 밀리지도 않음
        v.ramCd.set(o.id, m.time + vc.ramCooldownSec);
        // 밀어내기: 차가 가는 방향 + 옆으로 비킨 쪽, 0.25m 씩 (벽을 뚫지 않게)
        const ux = d > 0.01 ? dx / d : fx;
        const uz = d > 0.01 ? dz / d : fz;
        const kx = fx + ux;
        const kz = fz + uz;
        const kl = Math.hypot(kx, kz) || 1;
        const knock = Math.min(k.ramKnockM, k.ramKnockM * (sp / k.maxSpeed));
        for (let s = 0.25; s <= knock + 1e-9; s += 0.25) {
          const nx = o.x + (kx / kl) * 0.25;
          const nz = o.z + (kz / kl) * 0.25;
          if (isBlocked(m.map, nx, nz, pr, o.alt)) break;
          o.x = nx;
          o.z = nz;
        }
        applyDamage(m, o, (sp - k.ramMinSpeed) * k.ramDamagePerMs, drive ? driver : null, v.kind, true);
        v.speed *= 0.7;
      }
    }
    for (const id of v.seats) {
      if (id === null || id === undefined) continue;
      const p = playerById(m, id);
      if (p && p.life !== 'dead') placeRider(m, v, k, p);
    }
  }
}

/** 쌓인 이벤트를 꺼내고 비운다 (서버가 스냅숏마다 호출) */
export function drainEvents(m: Match): GameEvent[] {
  const ev = m.events;
  m.events = [];
  return ev;
}
