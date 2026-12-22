/**
 * data/*.json 을 읽어 타입을 붙인다. 밸런스 수치는 전부 여기서 나온다 (PRINCIPLES 2).
 * 브라우저(Vite)와 서버(Node) 모두 import attributes 로 같은 파일을 읽는다.
 */
import type { VehiclesConfig } from './vehicle.ts';
import type { BarrelsConfig } from './gas_barrels.ts';
import matchJson from '../../data/match.json' with { type: 'json' };
import itemsJson from '../../data/items.json' with { type: 'json' };
import botsJson from '../../data/bots.json' with { type: 'json' };
import economyJson from '../../data/economy.json' with { type: 'json' };
import gearJson from '../../data/gear.json' with { type: 'json' };
import { validateGear, type GearConfig } from './gear.ts';
import brainJson from '../../data/bot_brain.json' with { type: 'json' };
import typeBrainsJson from '../../data/bot_type_brains.json' with { type: 'json' };
import { validateBgm } from './music_catalog.ts';
import { validatePostures, type PostureConfig } from './posture.ts';
import type { FlopConfig } from './flop.ts';
import { validateHitbox, type HitboxConfig } from './hitbox.ts';
import { validateAimAssist, type AimAssistConfig } from './aim_assist.ts';
import { loadNet, validateNet, validateTuning, validateTypes, type BotType, type BrainNet, type BrainTuning, type TrainingConfig } from './bot_brain.ts';

export type AmmoType = 'light' | 'heavy' | 'shell';

export interface WeaponDef {
  name: string;
  ammo: AmmoType;
  /** 머리 한 발 피해 — 부위 배율(player.hitbox.zones: 머리 1 · 몸통 0.5 · 팔·다리 0.25)을 곱한다 (RC-056, gear_design §3.2) */
  headDamage: number;
  /** 머리에 맞으면 헬멧이 없을 때 한 방에 처치 (저격, §2.6 Q2) */
  headshotKill?: boolean;
  /** 꺼내는 시간(초): 줍거나 바꿔 든 뒤 이만큼 지나야 쏠 수 있다 (RC-058) */
  drawSec?: number;
  pellets: number;
  interval: number;
  mag: number;
  reload: number;
  spread: number;
  range: number;
  auto: boolean;
  color: string;
}

export interface MeleeDef {
  name: string;
  damage: number;
  /** 누르고 있을 때 자동으로 휘두르는 간격(초) */
  interval: number;
  /** 클릭할 때마다 휘두를 수 있는 최소 간격(초, RC-055 주먹 연타). 없으면 interval */
  tapInterval?: number;
  /** 사거리(m, 몸 중심 기준) */
  range: number;
  /** 정면 판정 각도 폭(rad) */
  arc: number;
  color: string;
}

/** 맨손 공격의 근접 무기 id */
export const FISTS = 'fists';

export interface ZonePhaseDef {
  waitSec: number;
  shrinkSec: number;
  radius: number;
  dps: number;
}

export type BuildingKindName = 'house' | 'shop' | 'warehouse' | 'office' | 'apartment';

export interface SupplyDropConfig {
  /** 자기장 몇 단계(1부터)의 기다림 동안 하나씩 */
  phases: number[];
  /** UFO 가 멈추는 높이(m)·날아오는 시간(초)·상자 내려오는 속도(m/s)·착지 뒤 떠나는 시간(초)·등장 거리(m) */
  heightM: number;
  approachSec: number;
  descendSpeed: number;
  leaveSec: number;
  spawnDistM: number;
  /** 다음 안전 구역 반지름의 이 비율 안에 떨어짐 · 빈 땅 반지름(m) · 아이템 흩어짐(m) */
  landInsideK: number;
  clearM: number;
  scatterM: number;
  /** 내용: 총 1 + 맞는 탄약 묶음 수 · 헬멧/조끼/신발 [최소, 최대] · 회복 아이템 id · 총이 외계 특성일 확률(나머지는 희귀) */
  ammoPacks: number;
  wearCount: [number, number];
  heal: string;
  alienChance: number;
  /** 봇: 이 거리 안이고 체력이 이 이상이면 보급상자로 간다 */
  botRange: number;
  botMinHp: number;
}

/** 지형 높이맵 수치 (RC-082, heightmap.ts) */
export interface TerrainConfig {
  /** 높이 격자 간격(m) */
  gridM: number;
  /** 완만한 언덕: 높이(m)·크기(m) */
  hillHeightM: number;
  hillScaleM: number;
  /** 작은 능선·도랑: ±높이(m)·크기(m) */
  detailHeightM: number;
  detailScaleM: number;
  /** 산 개수·높이·반지름 범위 */
  mountains: [number, number];
  mountainHeightM: [number, number];
  mountainRadiusM: [number, number];
  /** 섬 가장자리에서 높이가 0 으로 줄어드는 폭(m) */
  beachM: number;
  /** 마을 안을 마을 중심 높이로 누르는 정도 0~1 */
  townFlatten: number;
  /** 건물 자리 땅을 건물 중심 높이로 이만큼(0~1) 다듬는다 — 비탈 받침대가 너무 높지 않게, 가장자리는 buildingPadM 에 걸쳐 원래 땅으로 */
  buildingFlatten: number;
  buildingPadM: number;
  /** 오르막 감속: 경사(높이/거리) 1 당 속도 감소 비율, 최소 배율 */
  uphillSlow: number;
  minUphillMul: number;
}

export interface MatchConfig {
  /** 배경음악 선택 (RC-051) — 화면은 /api/status 로 받는다 */
  audio?: { bgm?: Record<string, string> };
  /**
   * 지연 보정 (RC-059, gear_design §2.4): 쏜 사람이 보던 시점으로 되돌린 위치로 판정.
   * 되돌림 = 경기 시각 − 화면이 보던 시각(input.vt), 단 (핑 + interpSec + slackSec) 와 maxRewindSec 를 넘지 않음.
   * interpSec 는 화면이 다른 사람을 과거로 보간하는 시간(main.ts 도 이 값을 씀), historySec 만큼 위치를 보관.
   * interpMaxSec(RC-079): 화면이 수신 흔들림에 맞춰 보간 시간을 interpSec~interpMaxSec 에서 자동 조절 — 서버 상한도 이 값으로
   */
  lagComp?: { maxRewindSec: number; interpSec: number; slackSec: number; historySec: number; interpMaxSec?: number };
  /** 단계별 기능 스위치 (gear_design.md §10.2) — 덜 된 기능은 꺼 둔다 */
  /** 단계별 기능 스위치 (gear_design §10.2). gear = 병맛 장비 B 단계(RC-062: 특성·꾸러미·총 옆 탄약·탄약 자동 줍기) */
  features?: { postures?: boolean; gear?: boolean; supplyDrop?: boolean; terrain?: boolean; vehicles?: boolean; barrels?: boolean; flop?: boolean };
  /** 터지는 가스통 (병맛 업그레이드 S2, 스위치 features.barrels) — 화면도 같은 시드로 배치하므로 재배포 범위 */
  barrels?: BarrelsConfig;
  /** 병맛 차량 (RC-085, 스위치 features.vehicles) */
  vehicles?: VehiclesConfig;
  /** UFO 보급상자 (RC-072, gear_design §11 — 서버만 읽음, 화면은 ufo 사건의 시각으로 그린다) */
  supplyDrop?: SupplyDropConfig;
  tickRate: number;
  snapshotRate: number;
  maxPlayers: number;
  /** 동시에 열 수 있는 방(경기) 수 (RC-066, 서버만 — 없으면 3). 방마다 경기 인원만큼 봇이 돌아 서버 부담이 커진다 */
  maxRooms?: number;
  /** 모든 방에 살아 있는 봇 합의 목표 (RC-080, 무료 서버 부담). 새 경기를 시작할 때 다른 방 봇이 많으면 이 방 봇을 줄인다. 없으면 제한 없음 */
  botBudget?: number;
  /** botBudget 으로 줄여도 방마다 최소 봇 수 */
  minRoomBots?: number;
  fillWithBots: boolean;
  /** 사람이 한 명이라도 있던 판에서 사람이 모두 탈락하면 즉시 끝낸다 */
  endWhenHumansOut: boolean;
  lobbyCountdownSec: number;
  /** 대기실 전원 준비 시 시작까지 초 */
  readyCountdownSec: number;
  postMatchSec: number;
  map: {
    size: number;
    towns: number;
    townRadius: number;
    /** 마을 종류별 출현 비율·크기 배율·건물 수·건물 구성 비율 */
    townKinds: Record<'village' | 'city' | 'industrial', { weight: number; radiusScale: number; buildings: [number, number]; mix: Partial<Record<BuildingKindName, number>> }>;
    /** 건물 종류별 크기(반폭·반깊이 m)·층수·층높이·주변 여백 */
    buildingKinds: Record<BuildingKindName, { width: [number, number]; depth: [number, number]; floors: [number, number]; floorH: number; margin: number }>;
    scatterBuildings: number;
    scatterMix: Partial<Record<BuildingKindName, number>>;
    trees: number;
    rocks: number;
    crates: number;
    /** 건물 층마다 루팅 지점 수 (+ 넓이 lootAreaPerExtra ㎡ 마다 1) */
    lootPerFloor: [number, number];
    lootAreaPerExtra: number;
    lootScatter: number;
    cellSize: number;
    /** 지형 높낮이 (RC-082, 스위치 features.terrain) */
    terrain?: TerrainConfig;
  };
  plane: { altitude: number; speed: number; edgeMargin: number };
  player: {
    maxHp: number;
    radius: number;
    walkSpeed: number;
    sprintSpeed: number;
    healingSpeed: number;
    /** 사격 방식 (RC-103): 견착(우클릭 누름)·조준(우클릭 짧게 토글)의 탄 퍼짐·이동 배율. 조준은 달리기 불가 */
    aimModes?: { shoulderSpread: number; adsSpread: number; shoulderMove: number; adsMove: number; settleSec?: number };
    /** 조준 보조 (RC-114): 사람 화면에서만 — 조준점을 적 근처로 가져가면 끌림·감속. 화면은 /api/status 로 받음(live) */
    aimAssist?: AimAssistConfig;
    /** 사람 탄 퍼짐 배율 (RC-115): 사람이 쏠 때만 모든 퍼짐에 곱함(봇은 그대로). 0~1, 서버만 읽음(live) */
    humanSpreadMul?: number;
    /** 줍는 데 걸리는 시간(초)과 그동안 이동 속도 배율 (RC-058) */
    pickupSec?: number;
    pickupMoveMul?: number;
    /** 바라보는 방향과 다르게 움직일 때 속도 배율: 옆 · 뒤 (RC-058). 달리기는 앞쪽 sprintAngleDeg 안에서만 */
    strafeSpeedMul?: number;
    backSpeedMul?: number;
    sprintAngleDeg?: number;
    freeFallSpeed: number;
    parachuteSpeed: number;
    parachuteAltitude: number;
    airSpeed: number;
    pickupRange: number;
    dropScatter: number;
    muzzleOffset: number;
    /** 키(m) — 총알 판정 원기둥 높이 */
    height: number;
    /** 눈높이 — 총알·시야가 나가는 높이 */
    eyeHeight: number;
    /** 피격 부위 캡슐 굵기·부위 배율 (RC-056, hitbox.ts) */
    hitbox?: HitboxConfig;
    /** 걸어서 올라설 수 있는 턱 높이 */
    stepHeight: number;
    /** 앉기·엎드리기 수치 (RC-054, posture.ts) */
    postures?: PostureConfig;
    /** 발밑이 비었을 때 떨어지는 속도 (m/s) */
    fallSpeed: number;
    /** 점프 처음 속도(m/s)와 중력(m/s²) */
    jumpSpeed: number;
    gravity: number;
    /** 줍기·근접 공격이 닿는 높이 차 */
    pickupHeight: number;
    /** 착지 보호 시간 (초, RC-125) — 0 이면 끔. 쏘거나 휘두르면 바로 끝 */
    landProtectSec?: number;
    /** 견착·조준 없이 쏜 뒤 총을 앞으로 내민 채 있는 시간(초) — 지나면 앞에총으로 (RC-167). 없으면 1.5 */
    gunUpSec?: number;
    /** 스스로 쓰러지기 (RC-146 2a, 스위치 features.flop): 최대 누워 있는 초 · 일어난 뒤 다시 쓸 때까지 · 일어나며 못 쏘는 초 */
    flop?: FlopConfig;
    /** 폭발에 날아간 뒤 땅에서 멈추는 빠르기(초당, S3) — 클수록 덜 미끄러짐 */
    launchFriction?: number;
    /** 날아가는 동안 걷는 입력 배율 0~1 (S3) */
    launchAirControl?: number;
    meleeHeight: number;
  };
  /** firstRevealSec: 경기 시작 후 첫 안전 구역을 알려 주기까지(초). 그 전엔 스냅숏에 목표를 숨긴다 */
  zone: { startRadius: number; firstRevealSec: number; phases: ZonePhaseDef[] };
}

export interface ItemsConfig {
  weapons: Record<string, WeaponDef>;
  melee: Record<string, MeleeDef>;
  ammo: Record<AmmoType, { name: string; pickup: number; color: string }>;
  armor: Record<string, { name: string; level: number; reduction: number; color: string }>;
  heals: Record<string, { name: string; heal: number; maxHp: number; time: number; color: string }>;
  spawnWeights: Record<string, number>;
  ammoWithWeapon: number;
}

export interface BotsConfig {
  thinkInterval: number;
  viewRange: number;
  /** 가스통 노리기 (S5, RC-136): 적이 통에서 enemyM 안이고 내가 통에서 safeM 밖이면 통을 쏜다 */
  barrelShot?: { enemyM: number; safeM: number };
  /** 초반 봇 공격성 낮추기 (RC-126): 경기 시작 뒤 untilSec 초까지 적을 알아보는 거리 = viewRange × viewRangeMul */
  earlyCalm?: { untilSec: number; viewRangeMul: number; aimErrorMul?: number; reactionMul?: number; unarmedRangeM?: number; rampSec?: number; retaliateSec?: number };
  /** 시야에서 사라진 적을 기억하는 시간(초, RC-108) — 0 이면 기억 안 함 */
  chaseMemorySec?: number;
  reactionSec: number;
  aimErrorRad: number;
  /** 총을 새로 들거나 새 적을 볼 때 조준이 자리 잡는 시간(초)과 처음 조준 오차 배율 (RC-058) */
  settleSec?: number;
  settleAimMul?: number;
  /** 봇의 주먹·근접 클릭 간격(초, 반응 배율이 곱해짐). 없거나 0 이면 누르고 있기 (RC-073, bots B12) */
  meleeTapSec?: number;
  /** 다가오는 차 피하기 (RC-087, bots B20): 앞 range m 안·속도 minSpeed 이상인 차의 길(차 반지름 + 사람 반지름 + margin) 위면 옆으로 달림 */
  vehicleDodge?: { range: number; minSpeed: number; margin: number };
  lootSearchRange: number;
  healBelowHp: number;
  jumpWindow: [number, number];
  stuckSec: number;
  /** MLP 두뇌(data/bot_brain.json)를 쓰는 봇 비율 0~1. 나머지·두뇌 파일이 비면 규칙 AI */
  brainShare: number;
  /** 두뇌 봇 실력(성격 skill)에 따른 조준 오차·반응 시간 폭. 0.5 = ×0.5~×1.5 (평균 ×1 — 규칙 봇과 같은 평균 난이도) */
  skillAimSpread: number;
  /** 두뇌 행동 성향 손잡이 (학습 없이 조정, 어드민 화면) */
  brainTuning?: BrainTuning;
  /** 두뇌 봇 유형 (RC-039). 비율대로 나뉘고 유형마다 두뇌(bot_type_brains.json)·손잡이·학습 목표가 있다 */
  types?: BotType[];
  /** GitHub Actions 학습 기본값 */
  training?: TrainingConfig;
  /** 봇 이름 = 접두어 + 번호 (예: [BOT]1 ~ [BOT]100) */
  namePrefix: string;
}

export const HAT_KINDS = ['none', 'beret', 'cap', 'helmet', 'beanie'] as const;
export const TOP_KINDS = ['tee', 'hoodie', 'shirt', 'tank', 'jacket', 'tactical', 'ghillie', 'track', 'coat', 'puffer'] as const;
export const BOTTOM_KINDS = ['jeans', 'cargo', 'shorts', 'track', 'ghillie'] as const;
export const HAIR_KINDS = ['short', 'ponytail', 'bob'] as const;
export type HatKind = (typeof HAT_KINDS)[number];
export type TopKind = (typeof TOP_KINDS)[number];
export type BottomKind = (typeof BOTTOM_KINDS)[number];
export type HairKind = (typeof HAIR_KINDS)[number];
export type SkinRarity = 'common' | 'rare' | 'epic' | 'legendary';
export const RARITIES: readonly SkinRarity[] = ['common', 'rare', 'epic', 'legendary'];

/**
 * 스킨(캐릭터 옷차림, RC-023): 몸·머리·상의·하의·신발·모자·소품. 색이 null 이면 판마다 정해지는 색.
 * 모양은 클라이언트 outfit.ts 가 기본 도형으로 만든다. 꾸미기 전용(능력치 없음)
 */
export interface SkinDef {
  name: string;
  rarity: SkinRarity;
  desc: string;
  body: 'male' | 'female';
  hair: HairKind;
  hairColor: string | null;
  top: TopKind;
  /** null = 경기에서 정해지는 플레이어 색 */
  topColor: string | null;
  /** 보조 색: 줄무늬·안쪽 옷·털 깃·넥타이·복면 */
  accent: string;
  bottom: BottomKind;
  bottomColor: string | null;
  boots: string;
  hat: HatKind;
  hatColor: string;
  glasses: boolean;
  mask: boolean;
  gloves: boolean;
  tie: boolean;
  kneePads: boolean;
  belt: boolean;
  /** 멜빵형 전술 하네스(앞 두 줄, 뒤 X) */
  harness: boolean;
  /** 벨트 주머니 */
  pouches: boolean;
  /** 오른쪽 허벅지 권총집 */
  holster: boolean;
  /** 목이 긴 끈 군화 */
  tallBoots: boolean;
}

/** 게임 재화(경기마다 얻는 코인)와 스킨 상점 */
export interface EconomyConfig {
  currency: { name: string; icon: string };
  signupCoins: number;
  rewards: {
    participation: number;
    perKill: number;
    /** 한 판에서 처치 보상을 받는 최대 처치 수 */
    maxKills: number;
    /** 경기 시작부터 이만큼(초) 버티지 못하면 보상 없음 (들어왔다 바로 나가며 코인 모으기 방지) */
    minSurviveSec: number;
    /** 순위가 top 이내면 coins (위에서부터 처음 맞는 것 하나) */
    placementBonus: { top: number; coins: number }[];
  };
  /** 상점 랜덤 상자 (RC-171, D-025): 값 · 이미 가진 것이 나오면 돌려주는 비율 · 등급별 무게(합이 100 이 아니어도 됨) */
  box: { price: number; refundShare: number; odds: Record<SkinRarity, number> };
  /** 모두가 가지고 시작하는 스킨 (상자에서 안 나옴) */
  defaultSkin: string;
  skins: Record<string, SkinDef>;
}

export interface GameData {
  match: MatchConfig;
  items: ItemsConfig;
  bots: BotsConfig;
  economy: EconomyConfig;
  /** 병맛 장비 특성·파밍 꾸러미 (RC-062) */
  gear: GearConfig;
  /** 봇 MLP 두뇌. null = 학습 전(모든 봇 규칙 AI) */
  brain: BrainNet | null;
  /** 유형별 두뇌 (없는 유형은 brain 을 쓴다) */
  typeBrains: Record<string, BrainNet>;
}

export const DATA: GameData = {
  match: matchJson as unknown as MatchConfig, // JSON 의 배열이 튜플 타입과 직접 비교되지 않아 unknown 을 거침 (값은 validateData 가 검사)
  items: itemsJson as ItemsConfig,
  bots: botsJson as BotsConfig,
  economy: economyJson as EconomyConfig,
  gear: gearJson as unknown as GearConfig,
  brain: loadNet(brainJson),
  typeBrains: loadTypeBrains(typeBrainsJson),
};

/** 유형별 두뇌 파일 → 층이 있는 것만 */
export function loadTypeBrains(json: unknown): Record<string, BrainNet> {
  const out: Record<string, BrainNet> = {};
  if (json && typeof json === 'object' && !Array.isArray(json)) for (const [k, v] of Object.entries(json)) {
    const net = loadNet(v);
    if (net) out[k] = net;
  }
  return out;
}

/** 데이터 오류를 문자열 목록으로 돌려준다 (테스트에서 사용). */
export function validateData(d: GameData): string[] {
  const errors: string[] = [];
  const kinds = { weapon: d.items.weapons, ammo: d.items.ammo, armor: d.items.armor, heal: d.items.heals, melee: d.items.melee } as Record<string, Record<string, unknown>>;
  errors.push(...validateBgm(d.match.audio?.bgm));
  errors.push(...validatePostures(d.match.player.postures));
  errors.push(...validateHitbox(d.match.player.hitbox));
  errors.push(...validateAimAssist(d.match.player.aimAssist));
  const hsm = d.match.player.humanSpreadMul;
  if (hsm !== undefined && !(typeof hsm === 'number' && hsm >= 0 && hsm <= 1)) errors.push('match.player.humanSpreadMul: 0~1');
  const bs = d.bots.barrelShot;
  if (bs && !(bs.enemyM >= 0 && bs.enemyM <= 20 && bs.safeM >= 0 && bs.safeM <= 40)) errors.push('bots.barrelShot: enemyM 0~20, safeM 0~40');
  const ec = d.bots.earlyCalm;
  if (ec && !(ec.untilSec >= 0 && ec.viewRangeMul > 0 && ec.viewRangeMul <= 1 && (ec.aimErrorMul ?? 1) >= 1 && (ec.reactionMul ?? 1) >= 1 && (ec.unarmedRangeM ?? 0) >= 0 && (ec.rampSec ?? 0) >= 0 && (ec.retaliateSec ?? 0) >= 0)) errors.push('bots.earlyCalm: untilSec ≥ 0, viewRangeMul 0~1, 배율 ≥ 1, unarmedRangeM ≥ 0, rampSec ≥ 0, retaliateSec ≥ 0');
  const gus = d.match.player.gunUpSec;
  if (gus !== undefined && !(typeof gus === 'number' && gus >= 0 && gus <= 10)) errors.push('match.player.gunUpSec: 0~10');
  const lps = d.match.player.landProtectSec;
  if (lps !== undefined && !(typeof lps === 'number' && lps >= 0 && lps <= 15)) errors.push('match.player.landProtectSec: 0~15');
  const flop = d.match.player.flop;
  if (flop !== undefined) {
    if (!(flop.maxSec > 0 && flop.maxSec <= 10)) errors.push('match.player.flop.maxSec: 0 초과 10 이하');
    if (!(flop.cooldownSec >= 0 && flop.cooldownSec <= 60)) errors.push('match.player.flop.cooldownSec: 0~60');
    if (!(flop.standSec >= 0 && flop.standSec <= 3)) errors.push('match.player.flop.standSec: 0~3');
  }
  const lf = d.match.player.launchFriction;
  if (lf !== undefined && !(lf > 0 && lf <= 50)) errors.push('match.player.launchFriction: 0 초과 50 이하');
  const lac = d.match.player.launchAirControl;
  if (lac !== undefined && !(lac >= 0 && lac <= 1)) errors.push('match.player.launchAirControl: 0~1');
  const lc = d.match.lagComp;
  if (lc && !(lc.maxRewindSec >= 0 && lc.interpSec >= 0 && lc.slackSec >= 0 && lc.historySec >= lc.maxRewindSec)) errors.push('match.lagComp: 0 이상, historySec ≥ maxRewindSec');
  if (lc?.interpMaxSec !== undefined && !(lc.interpMaxSec >= lc.interpSec && lc.interpMaxSec <= 1)) errors.push('match.lagComp.interpMaxSec: interpSec 이상 1 이하');
  if (!d.items.melee[FISTS]) errors.push('melee.fists(주먹) 정의 없음');
  const sd = d.match.supplyDrop;
  if (sd) {
    const nPh = d.match.zone.phases.length;
    if (!Array.isArray(sd.phases) || sd.phases.some((p) => !Number.isInteger(p) || p < 2 || p > nPh)) errors.push(`match.supplyDrop.phases: 2~${nPh} 정수 목록 (1단계 기다림은 경기 시작과 함께라 UFO 없음)`);
    for (const k of ['heightM', 'approachSec', 'descendSpeed', 'leaveSec', 'spawnDistM', 'clearM', 'scatterM', 'botRange'] as const) if (!(sd[k] > 0)) errors.push(`match.supplyDrop.${k}: 양수`);
    if (!(sd.landInsideK > 0 && sd.landInsideK <= 1)) errors.push('match.supplyDrop.landInsideK: 0~1');
    if (!(sd.alienChance >= 0 && sd.alienChance <= 1)) errors.push('match.supplyDrop.alienChance: 0~1');
    if (!(Number.isInteger(sd.ammoPacks) && sd.ammoPacks >= 0)) errors.push('match.supplyDrop.ammoPacks: 0 이상 정수');
    if (!(Array.isArray(sd.wearCount) && sd.wearCount.length === 2 && Number.isInteger(sd.wearCount[0]) && sd.wearCount[0] >= 0 && sd.wearCount[1] >= sd.wearCount[0])) errors.push('match.supplyDrop.wearCount: [최소, 최대] 정수');
    if (!d.items.heals[sd.heal]) errors.push(`match.supplyDrop.heal: 회복 아이템 ${sd.heal} 없음`);
    if (!(sd.botMinHp >= 0)) errors.push('match.supplyDrop.botMinHp: 0 이상');
    // 하강이 그 단계 기다림 안에 끝나야 한다
    for (const p of sd.phases ?? []) {
      const w = d.match.zone.phases[p - 1]?.waitSec ?? 0;
      if (sd.approachSec + sd.heightM / sd.descendSpeed > w) errors.push(`match.supplyDrop: ${p}단계 기다림 ${w}초 안에 내려오지 못함`);
    }
  }
  const mr = d.match.maxRooms;
  if (mr !== undefined && !(Number.isInteger(mr) && mr >= 1 && mr <= 10)) errors.push('match.maxRooms: 1~10 정수');
  const ter = d.match.map.terrain;
  if (ter) {
    const pair = (v: [number, number]) => Array.isArray(v) && v.length === 2 && v[0] >= 0 && v[1] >= v[0];
    if (!(ter.gridM >= 1 && ter.gridM <= 32)) errors.push('match.map.terrain.gridM: 1~32');
    if (!(ter.hillHeightM >= 0 && ter.hillScaleM > 0 && ter.detailHeightM >= 0 && ter.detailScaleM > 0 && ter.beachM > 0)) errors.push('match.map.terrain: 높이 0 이상, 크기·해변 폭 0 초과');
    if (!(pair(ter.mountains) && pair(ter.mountainHeightM) && pair(ter.mountainRadiusM) && ter.mountainRadiusM[0] > 0)) errors.push('match.map.terrain: 산 범위 [최소, 최대]');
    if (!(ter.buildingFlatten >= 0 && ter.buildingFlatten <= 1 && ter.buildingPadM > 0)) errors.push('match.map.terrain: buildingFlatten 0~1, buildingPadM 0 초과');
    if (!(ter.townFlatten >= 0 && ter.townFlatten <= 1 && ter.uphillSlow >= 0 && ter.minUphillMul > 0 && ter.minUphillMul <= 1)) errors.push('match.map.terrain: townFlatten 0~1, uphillSlow ≥ 0, minUphillMul 0~1');
  }
  const bc = d.match.barrels;
  if (bc) {
    if (!(Number.isInteger(bc.count) && bc.count >= 0 && bc.count <= 300 && Number.isInteger(bc.clusterMax) && bc.clusterMax >= 1 && bc.clusterMax <= 6)) errors.push('match.barrels: count 0~300 정수, clusterMax 1~6 정수');
    if (!(bc.r > 0 && bc.r <= 1 && bc.h > 0 && bc.h <= 2 && bc.hp > 0 && bc.bulletMul >= 0)) errors.push('match.barrels: r 0~1, h 0~2, hp 0 초과, bulletMul 0 이상');
    if (!(bc.radius > 0 && bc.radius <= 20 && bc.damage >= 0 && bc.vehicleMul >= 0 && bc.chainMul >= 0 && bc.launchUp >= 0 && bc.launchUp <= 30 && bc.launchSpeed >= 0 && bc.launchSpeed <= 40)) errors.push('match.barrels: radius 0~20, damage·vehicleMul·chainMul 0 이상, launchUp 0~30, launchSpeed 0~40');
    if (!(bc.ring[0] >= 0 && bc.ring[1] >= bc.ring[0] && bc.clearM >= 0)) errors.push('match.barrels.ring: [최소, 최대], clearM 0 이상');
  }
  const vc = d.match.vehicles;
  if (vc) {
    if (!(Number.isInteger(vc.count) && vc.count >= 0 && vc.count <= 200 && vc.enterRange > 0)) errors.push('match.vehicles: count 0~200 정수, enterRange 0 초과');
    if (!(vc.bulletMul >= 0 && vc.ramCooldownSec >= 0)) errors.push('match.vehicles: bulletMul·ramCooldownSec 0 이상');
    if (!(vc.spawnRing[0] > 0 && vc.spawnRing[1] >= vc.spawnRing[0])) errors.push('match.vehicles.spawnRing: [최소, 최대]');
    for (const g of vc.passengerGuns) if (!d.items.weapons[g]) errors.push(`match.vehicles.passengerGuns: 없는 총 ${g}`);
    for (const [id, k] of Object.entries(vc.kinds)) {
      if (!(k.seats >= 1 && k.seatsAt.length === k.seats)) errors.push(`match.vehicles.kinds.${id}: seats 와 seatsAt 개수가 같아야 함`);
      if (k.seatsAt.some((q) => ![0, 1, 2].includes(q.pose))) errors.push(`match.vehicles.kinds.${id}.seatsAt: pose 는 0·1·2`);
      if (!(k.hp > 0 && k.radius > 0 && k.halfLength > 0 && k.halfWidth > 0 && k.bodyH > 0 && k.maxSpeed > 0 && k.accel > 0 && k.brake > 0 && k.turnRate > 0 && k.weight >= 0)) errors.push(`match.vehicles.kinds.${id}: 수치는 0 초과`);
      const rk = k.rocket;
      if (rk && !(rk.fuelSec > 0 && rk.refillSec > 0 && rk.thrust >= 0 && rk.maxSpeed >= k.maxSpeed)) errors.push(`match.vehicles.kinds.${id}.rocket: 연료·차오름 0 초과, 분사 최고 속도 ≥ maxSpeed`);
      if (k.seatRadius !== undefined && !(k.seatRadius > 0 && k.seatRadius < 1)) errors.push(`match.vehicles.kinds.${id}.seatRadius 는 0~1`);
      if (k.towns?.some((t) => !['village', 'city', 'industrial'].includes(t))) errors.push(`match.vehicles.kinds.${id}.towns: village·city·industrial`);
      if (!(k.explodeRadius >= 0 && k.explodeDamage >= 0 && k.ramMinSpeed >= 0 && k.ramDamagePerMs >= 0 && k.crashMinSpeed >= 0 && k.crashDamagePerMs >= 0)) errors.push(`match.vehicles.kinds.${id}: 폭발·치임 수치는 0 이상`);
    }
  }
  const bb = d.match.botBudget;
  const mb = d.match.minRoomBots;
  if (bb !== undefined && !(Number.isInteger(bb) && bb >= 0 && bb <= 1000)) errors.push('match.botBudget: 0~1000 정수');
  if (mb !== undefined && !(Number.isInteger(mb) && mb >= 0 && mb <= 100)) errors.push('match.minRoomBots: 0~100 정수');
  errors.push(
    ...validateGear(
      d.gear,
      { gun: Object.keys(d.items.weapons), melee: Object.keys(d.items.melee).filter((id) => id !== FISTS), fist: [FISTS], vest: Object.keys(d.items.armor), helmet: Object.keys(d.gear?.helmets ?? {}), shoes: Object.keys(d.gear?.shoes ?? {}), heal: Object.keys(d.items.heals), ammo: Object.keys(d.items.ammo) },
      kinds,
    ),
  );
  if (d.items.spawnWeights[`melee:${FISTS}`]) errors.push('주먹은 바닥에 스폰되면 안 됨');
  for (const [id, w] of Object.entries(d.items.melee)) if (w.range <= 0 || w.interval <= 0 || w.arc <= 0 || (w.tapInterval !== undefined && !(w.tapInterval > 0))) errors.push(`melee ${id}: 수치 오류`);
  for (const id of Object.keys(d.items.melee)) if (id in d.items.weapons) errors.push(`melee ${id}: 총기 id 와 겹침`);
  for (const key of Object.keys(d.items.spawnWeights)) {
    const [kind, ref] = key.split(':');
    if (!kind || !ref || !kinds[kind]?.[ref]) errors.push(`spawnWeights: 알 수 없는 아이템 ${key}`);
  }
  for (const [id, w] of Object.entries(d.items.weapons)) {
    if (!(w.ammo in d.items.ammo)) errors.push(`weapon ${id}: 탄약 ${w.ammo} 없음`);
    if (w.mag <= 0 || w.interval <= 0 || w.pellets <= 0) errors.push(`weapon ${id}: 수치 오류`);
    if (typeof w.headDamage !== 'number' || !(w.headDamage >= 0)) errors.push(`weapon ${id}: headDamage(머리 한 발 피해) 없음 — RC-056 부터 damage 대신`);
  }
  let r = d.match.zone.startRadius;
  for (const [i, p] of d.match.zone.phases.entries()) {
    if (p.radius >= r) errors.push(`zone phase ${i}: 반경이 줄지 않음`);
    r = p.radius;
  }
  if (!d.bots.namePrefix) errors.push('bots.namePrefix 가 비어 있음');
  if (!(d.bots.brainShare >= 0 && d.bots.brainShare <= 1)) errors.push('bots.brainShare 는 0~1');
  if (!(d.bots.skillAimSpread >= 0 && d.bots.skillAimSpread < 1)) errors.push('bots.skillAimSpread 는 0 이상 1 미만');
  if (d.bots.meleeTapSec !== undefined && !(d.bots.meleeTapSec >= 0 && d.bots.meleeTapSec <= 2)) errors.push('bots.meleeTapSec 는 0~2');
  if (d.bots.chaseMemorySec !== undefined && !(d.bots.chaseMemorySec >= 0 && d.bots.chaseMemorySec <= 60)) errors.push('bots.chaseMemorySec 는 0~60');
  const vd = d.bots.vehicleDodge;
  if (vd && !(vd.range >= 0 && vd.range <= 60 && vd.minSpeed >= 0 && vd.minSpeed <= 40 && vd.margin >= 0 && vd.margin <= 5)) errors.push('bots.vehicleDodge: 거리 0~60, 최소 속도 0~40, 여유 0~5');
  if (d.brain) errors.push(...validateNet(d.brain));
  errors.push(...validateTuning(d.bots.brainTuning));
  errors.push(...validateTypes(d.bots.types, d.typeBrains ?? {}));
  const tr = d.bots.training;
  if (tr && !(tr.gens >= 1 && tr.gens <= 2000 && tr.pop >= 4 && tr.pop <= 64 && tr.matches >= 1 && tr.matches <= 20)) errors.push('bots.training: 세대 1~2000, 개체 4~64, 세대당 판 1~20');
  const eco = d.economy;
  const def = eco.skins[eco.defaultSkin];
  if (!def) errors.push(`economy.defaultSkin ${eco.defaultSkin} 없음`);
  const box = eco.box;
  if (!box || !Number.isInteger(box.price) || box.price < 1 || box.price > 100000) errors.push('economy.box.price: 1~100000 정수');
  if (!box || !(box.refundShare >= 0 && box.refundShare <= 1)) errors.push('economy.box.refundShare: 0~1');
  if (!box?.odds || RARITIES.some((r) => !(box.odds[r] >= 0 && box.odds[r] <= 1000))) errors.push('economy.box.odds: 등급마다 0~1000');
  else if (!Object.entries(eco.skins).some(([id, s]) => id !== eco.defaultSkin && box.odds[s.rarity] > 0)) errors.push('economy.box.odds: 나올 수 있는 스킨이 없음');
  const hex = /^#[0-9a-f]{6}$/i;
  for (const [id, s] of Object.entries(eco.skins)) {
    if (!/^[a-z][a-z0-9_]*$/.test(id)) errors.push(`skin ${id}: id 는 영문 소문자`);
    if (!RARITIES.includes(s.rarity)) errors.push(`skin ${id}: 등급 ${s.rarity} 모름`);
    if (!HAT_KINDS.includes(s.hat)) errors.push(`skin ${id}: 모자 ${s.hat} 모름`);
    if (!TOP_KINDS.includes(s.top)) errors.push(`skin ${id}: 상의 ${s.top} 모름`);
    if (!BOTTOM_KINDS.includes(s.bottom)) errors.push(`skin ${id}: 하의 ${s.bottom} 모름`);
    if (!HAIR_KINDS.includes(s.hair)) errors.push(`skin ${id}: 머리 ${s.hair} 모름`);
    if (s.body !== 'male' && s.body !== 'female') errors.push(`skin ${id}: 몸 ${s.body} 모름`);
    for (const c of [s.hairColor, s.topColor, s.accent, s.bottomColor, s.boots, s.hatColor]) if (c !== null && !hex.test(c)) errors.push(`skin ${id}: 색 ${c} 오류`);
  }
  const tops = eco.rewards.placementBonus.map((b) => b.top);
  if (tops.some((t, i) => i > 0 && t <= tops[i - 1]!)) errors.push('placementBonus 의 top 은 오름차순');
  return errors;
}

/** n 번째 봇 이름 (1부터) */
export const botName = (d: GameData, n: number): string => `${d.bots.namePrefix}${n}`;
