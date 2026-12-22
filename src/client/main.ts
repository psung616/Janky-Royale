/**
 * 클라이언트 진입점: 화면 전환(타이틀 → 로비 → 게임 → 결과), 입력 전송, 예측·보간, 렌더.
 *
 * 네트워크 모델
 * - 서버 권위. 클라이언트는 고정 틱마다 입력(seq 번호)을 보낸다.
 * - 내 캐릭터 이동은 core 의 같은 stepBody 로 미리 움직이고(예측), 스냅숏이 오면
 *   서버 위치에서 아직 처리 안 된 입력을 다시 적용한다(보정).
 * - 다른 플레이어는 INTERP_DELAY 만큼 과거 시점을 두 스냅숏 사이로 보간해 그린다.
 */
import '../style.css';
import * as THREE from 'three';
import { DATA } from '../core/data.ts';
import { effectsOf, moveMods, traitDisplayName } from '../core/gear.ts';
import { generateMap, hasLineOfSight, raycast, rayCylinder, terrainAt, terrainBlocks, type MapData } from '../core/map.ts';
import { flopOn, LEAVE_WEAPON, type EndReason, type Item, type Ufo } from '../core/match.ts';
import { flopTick, type FlopState } from '../core/flop.ts';
import { aimModeMods, AIM_ADS, stepBody, type Body } from '../core/movement.ts';
import { seatPos, stepVehicle, type VehicleBody, type VehicleKindConfig } from '../core/vehicle.ts';
import type { RenderVehicle } from './vehicles.ts';
import { poseDims, posturesOn, resolvePose } from '../core/posture.ts';
import { bodyCapsules, gunShape, hitboxConfig, rayBody, torsoAimY, type Capsule } from '../core/hitbox.ts';
import { AIM_BIT, cleanRoomCode, FLOP_BIT, LIFE_CODES, MAX_PITCH, PLAYER_FIELDS, PROTOCOL_VERSION, VEH_FIELDS, vehicleKinds, type JoinIntent, type LobbyInfo, type LobbyPlayer, type ResultRow, type RosterInfo, type SelfState, type ServerMsg, type Snapshot } from '../core/protocol.ts';
import { GAME_SUBTITLE, GAME_TITLE } from '../branding.ts';
import { Input } from './input.ts';
import { clientInfo, isTouch, registerServiceWorker } from './platform.ts';
import { enterAutoFullscreen, fsOffered, isFullscreen, onFullscreenChange, toggleFullscreen } from './fullscreen.ts';
import { TouchControls } from './touch.ts';
import { applyCrosshair, onCrosshairChange } from './crosshair.ts';
import { cameraSettings, fxSettings, gfxSettings, keyLabel, onFxChange, setFx, aimAssistSetting, SHOULDER_TOGGLE } from './settings.ts';
import { MusicPlayer } from './music.ts';
import { cleanBgm, type BgmPage } from '../core/music_catalog.ts';
import { MAX_NAME, randomNickname } from './nickname.ts';
import { NEWS } from './news.ts';
import { hitAngle, stepLength, STREAK_WINDOW, surfaceAt } from './feedback.ts';
import { CAMERA } from './camera_config.ts';
import { aimAt } from './camera_rig.ts';
import { aimAssistStep, cleanAimAssist, pickAimTarget, type AimAssistConfig, type AimCandidate } from '../core/aim_assist.ts';
import { Splash } from './splash.ts';
import { authProfile, authToken, patchProfile, refreshProfile, showAuthScreen, type AuthMode } from './auth.ts';
import { coinText } from './shop.ts';
import { HeldMsgs } from './held_msgs.ts';
import { bodiesReady, newBodyOn, preloadBodies } from './skinned_body.ts';
import { showHome } from './home.ts';
import { Net } from './net.ts';
import { BENCH, Bench, LocalNet } from './bench.ts';
import { Sound, type Sfx, type SoundPos } from './sound.ts';
import { World, type HeldInfo, type RenderPlayer, type ViewMode } from './world.ts';
import { weaponIndex } from '../core/protocol.ts';
import { Hud, deviceIcon, escapeHtml, fmtTime } from './hud.ts';
import { helpTip, installHelpTips, withHelp } from './help_tip.ts';
import { bindSettingsTabs, settingsTabsHtml } from './settings_tabs.ts';
import { controlsBoxHtml, hideLandingKeys, showLandingKeys } from './controls_help.ts';
import { Inventory, PickupCard } from './inventory.ts';
import { countAboard, DUST_COLOR, engineGain, kmh, planeRemainingSec, windGain } from './drop.ts';
import { spawnBarrels, removeBarrel, type Barrel } from '../core/gas_barrels.ts';

/** 다른 사람을 이만큼 과거로 보간해 그린다 (data/match.json lagComp.interpSec, RC-059).
 * RC-079: 스냅숏 도착 간격이 흔들리면 interpMaxSec 까지 자동으로 늘린다 — 간격이 보간 시간을 넘으면 그릴 것이 없어 멈칫하므로.
 * 서버 지연 보정 상한도 interpMaxSec 기준이라 판정은 그대로 맞는다 */
const INTERP_BASE = DATA.match.lagComp?.interpSec ?? 0.12;
const INTERP_MAX = Math.max(INTERP_BASE, DATA.match.lagComp?.interpMaxSec ?? INTERP_BASE);
let INTERP_DELAY = INTERP_BASE;
/** 최근 큰 도착 간격(초, 천천히 줄어듦) */
let snapGapPeak = 0;
function noteSnapGap(sec: number): void {
  snapGapPeak = Math.max(snapGapPeak, Math.min(sec, INTERP_MAX + 0.05)); // 경기 시작 멈춤 같은 아주 긴 간격은 잘라서
}
function updateInterp(dt: number): void {
  snapGapPeak *= Math.exp(-dt / 8); // 약 8초에 걸쳐 잊음
  const target = Math.min(INTERP_MAX, Math.max(INTERP_BASE, snapGapPeak + 0.03));
  // 늘릴 땐 빨리(약 0.25초), 줄일 땐 천천히(약 2.5초) — 다른 사람 움직임이 튀지 않게
  INTERP_DELAY += (target - INTERP_DELAY) * Math.min(1, dt * (target > INTERP_DELAY ? 4 : 0.4));
  if (world) world.perf.interpMs = INTERP_DELAY * 1000;
}
/** 서버가 잰 왕복 지연(ms) — ?fps 표시 */
let pingMs = 0;

/** 지금 화면이 다른 사람을 그리는 경기 시각 (지연 보정에 보냄) */
function renderTime(g: GameState): number {
  return g.lastSnapTime + (performance.now() - g.lastSnapAt) / 1000 - INTERP_DELAY;
}
const NAME_KEY = 'janky_royale.name';
const VIEW_KEY = 'janky_royale.view';
/** 스냅숏 '든 것' 번호 → 모델 정보 (총 다음 근접 무기 순서, protocol.weaponIndex 와 같음) */
const HELD: HeldInfo[] = weaponIndex({ data: DATA }).map((id) => {
  const gun = DATA.items.weapons[id];
  if (gun) return { kind: 'gun', id, color: gun.color };
  return { kind: id === 'fists' ? 'fists' : 'melee', id, color: DATA.items.melee[id]!.color };
});
const weaponName = (id: string | null) => (id === 'barrel' ? '가스통' : id ? (DATA.items.weapons[id]?.name ?? DATA.items.melee[id]?.name ?? DATA.match.vehicles?.kinds[id]?.name ?? id) : '');

// ---- 병맛 차량 (RC-085 V1b) ----
/** 화면이 아는 차 한 대 (스냅숏 기준) — seats = [운전자 id, 동승자 id] (0 = 빔) */
interface VehSnap extends RenderVehicle {
  seats: [number, number];
  /** 로켓 연료(초, 로켓 없으면 0) — 뿜는 중은 RenderVehicle.thrust (RC-088) */
  fuel: number;
}
const VEH_KINDS = vehicleKinds({ data: DATA });
const vehKindOf = (kind: string | undefined): VehicleKindConfig | undefined => (kind ? DATA.match.vehicles?.kinds[kind] : undefined);
/** 3인칭 카메라를 차에 타면 이만큼 더 뒤로(m) */
const RIDE_CAM_DIST = 1.4;
function applyVehRows(map: Map<number, VehSnap>, rows: number[] | undefined): void {
  if (!rows) return;
  for (let i = 0; i + VEH_FIELDS <= rows.length; i += VEH_FIELDS) {
    const [id, ki, x, z, y, yaw, speed, hp, s0, s1, fuel, thrust] = rows.slice(i, i + VEH_FIELDS) as [number, number, number, number, number, number, number, number, number, number, number, number];
    map.set(id, { id, kind: VEH_KINDS[ki] ?? '', x, z, y, yaw, speed, hp, seats: [s0, s1], fuel, thrust: thrust === 1 });
  }
}
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** 보간된 차 (frame 마다) */
let lastVeh = new Map<number, VehSnap>();
/** 무기별 총소리 (RC-031) */
const shotSfx = (w: string): Sfx => (['pistol', 'smg', 'rifle', 'shotgun', 'sniper'].includes(w) ? (`shot-${w}` as Sfx) : 'shot-rifle');

interface ParsedSnap {
  time: number;
  phase: Snapshot['phase'];
  alive: number;
  plane: { x: number; z: number; t: number };
  zone: { x: number; z: number; r: number; toX: number; toZ: number; toR: number; stage: number; timer: number; phase: number };
  players: Map<number, Omit<RenderPlayer, 'color'> & { hp: number }>;
  /** 이 시각의 차 전부 (바뀐 차만 오므로 앞 스냅숏에서 이어받아 채운다) */
  vehicles: Map<number, VehSnap>;
}

interface Pending {
  seq: number;
  mx: number;
  mz: number;
  sprint: boolean;
  healing: boolean;
  jump: boolean;
  pose: number;
  /** 바라본 방향 — 옆·뒤로 움직이면 느림, 달리기는 앞쪽만 (RC-058, 서버와 같은 stepBody 규칙) */
  yaw: number;
  /** 줍는 중 (느림) */
  picking: boolean;
  /** 스스로 쓰러지기 (RC-146): 이 틱에 G 를 눌렀나 · 쓰러지기가 허용됐나 — 보정 때 서버 타이머에서 다시 돌린다(flopTick) */
  flopKey?: boolean;
  flopOk?: boolean;
  /** 들고 있는 장비의 이동 배율 (형님, RC-064) — 서버와 같은 값 */
  speedMul?: number;
  /** 신발 (RC-065) — 서버와 같은 값 */
  jumpMul?: number;
  burst?: { mul: number; sec: number; cooldownSec: number; turnRate: number } | null;
  slideRate?: number;
}

/** 화면이 기억하는 UFO 보급상자 (한 번만 내는 소리 표시 포함, RC-072) */
type UfoSeen = Ufo & { beamPlayed?: boolean; landPlayed?: boolean };

interface GameState {
  map: MapData;
  ufos: UfoSeen[];
  /** 지금 헬멧을 쓴 사람 → 헬멧 특성 id(null = 기본) (G2c-2a — 서버 helmet 사건·시작 메시지. world 가 머리 위에 그림) */
  helmets: Map<number, string | null>;
  /** 터지는 가스통 (S2) — 서버와 같은 시드로 놓아 몸 충돌 예측이 맞게. 터지면 지도에서 뺀다 */
  barrels: Barrel[];
  roster: Map<number, RosterInfo>;
  you: number | null;
  items: Map<number, Item>;
  planePath: [number, number, number, number];
  snaps: ParsedSnap[];
  lastSnapTime: number;
  lastSnapAt: number;
  me: SelfState | null;
  body: Body | null;
  pending: Pending[];
  seq: number;
  /** 서버에 보낼 조준 각 (3인칭은 조준점 기준) */
  aim: { yaw: number; pitch: number } | null;
  acc: number;
  spectate: number | null;
  ended: boolean;
  deathShown: boolean;
  lastZoneKey: string;
  smoothX: number;
  smoothZ: number;
  /** 마지막 입력 틱 직전 내 위치 — 틱(30Hz) 사이를 화면 프레임마다 이어 그린다 (RC-029, 낙하·이동 끊김 방지) */
  prevPos: { x: number; z: number; alt: number } | null;
  /** 시작 메시지의 차 목록 (첫 스냅숏 전) */
  vehBase: Map<number, VehSnap>;
  /** 내가 탄 차와 자리 (서버 확인 기준) */
  ride: { id: number; seat: number } | null;
  /** 운전 중 예측하는 차 (서버와 같은 stepVehicle) · 직전 틱 상태(틱 사이 보간) */
  drive: VehicleBody | null;
  /** 준비 화면 (RC-119): 'compile' = 셰이더 미리 컴파일 중(그리지 않음), 숫자 = 준비 화면 뒤에서 더 그릴 프레임 수, false = 끝 */
  warming: 'compile' | number | false;
  /** 준비 화면을 걷을 때 띄울 안내 (RC-119) */
  startNotice: string;
  /** 이 판에서 땅에 내린 적 있음 (RC-120 첫 착지 키 줄) */
  landed: boolean;
  prevDrive: VehicleBody | null;
  /** 내가 모는 로켓 의자가 지난 입력 틱에 뿜었나 (RC-088) */
  thrusting: boolean;
}

const $ = (id: string) => document.getElementById(id)!;
const overlay = $('overlay');
const canvas = $('view') as HTMLCanvasElement;
document.title = GAME_TITLE;

// 성능 측정 모드(?bench, RC-077): 서버 대신 브라우저 안 경기
const localNet = BENCH ? new LocalNet() : null;
const bench = localNet ? new Bench(localNet) : null;
const net = localNet ?? new Net();
const input = new Input(canvas);
registerServiceWorker();
document.body.classList.toggle('touch', isTouch);
// 병맛 장비 F 단계 (RC-070): 가방·줍기 카드 — 장비 스위치를 켰을 때만
const gearUi = DATA.match.features?.gear === true;
document.body.classList.toggle('gear-on', gearUi);
// 스스로 쓰러지기 (RC-149): 휴대폰 버튼·조작법 줄은 스위치를 켰을 때만
document.body.classList.toggle('flop-on', flopOn(DATA.match));
/** 터치 '가방' 버튼이 보내는 가상 키 */
const BAG_TOGGLE = 'BagToggle';
const bag = gearUi ? new Inventory(DATA, (r) => net.send({ t: 'inv', ...r }), (a) => input.pushAction(a)) : null;
const pickupCard = gearUi ? new PickupCard(DATA) : null;
if (bag) {
  bag.onToggle = (open) => {
    // 연 동안: 이동은 그대로, 조준·사격 막고 마우스를 풀어 칸을 누를 수 있게
    input.noFire = open;
    if (open && document.pointerLockElement) document.exitPointerLock();
  };
}
const touch = isTouch ? new TouchControls(input) : null;
if (touch) {
  // '무기' 버튼: 총1 → 총2 → 근접(주먹) 순서로, 빈 총 칸은 건너뛴다
  touch.onSwap = () => {
    const me = game?.me;
    if (!me) return;
    for (let k = 1; k <= 3; k++) {
      const next = (me.slot + k) % 3;
      if (next === 2 || me.weapons[next]) {
        input.pushAction(next === 0 ? 'slot1' : next === 1 ? 'slot2' : 'slot3');
        return;
      }
    }
  };
  const p = document.querySelector('#bigmap p');
  if (p) p.textContent = '지도 버튼으로 닫기';
}
const sound = new Sound();
// 주소에 ?mute 를 붙이면 소리 없이 실행 (자동화 테스트용)
const MUTED = new URLSearchParams(location.search).has('mute') || BENCH;
// 음량: 설정(전체·효과음·배경음악), ?mute 나 첫 화면 음소거 버튼이면 0 (RC-031·RC-051)
const applySoundVolume = () => sound.setVolume(MUTED || fxSettings.muted ? 0 : fxSettings.master, fxSettings.sfx, fxSettings.music);
applySoundVolume();
onFxChange(applySoundVolume);

// ---- 배경음악 (RC-051): 페이지마다 다른 곡, 무엇을 틀지는 서버(/api/status → 어드민 '음악' 탭)가 정한다 ----
const music = new MusicPlayer(() => sound.musicOut());
sound.onUnlock(() => music.retry());
// 처음엔 기본값 — 실제 선택은 서버(/api/status)가 알려 준다. 화면이 번들의 DATA.match.audio 를 쓰지 않는다(admin A4·A13)
let bgm = cleanBgm(undefined);
let musicPage: BgmPage | null = null;
function setMusicPage(page: BgmPage | null): void {
  musicPage = page;
  music.play(page ? bgm[page] : null);
}
// 브라우저는 첫 클릭·키 전에는 소리를 못 낸다 → 그때 켜고 기다리던 곡을 시작
const unlockAudio = () => sound.unlock();
window.addEventListener('pointerdown', unlockAudio, { once: true });
window.addEventListener('keydown', unlockAudio, { once: true });

/** 서버 상태 (RC-051): 접속 인원(사람만)·대기실/경기·배경음악 선택 */
interface ServerStatus {
  ok: boolean;
  online: number;
  phase: 'lobby' | 'match';
  bgm?: unknown;
  /** 조준 보조 수치 (RC-114, 어드민 경기 탭 → 재배포 없이) */
  aim?: unknown;
}
/**
 * 조준 보조 수치 (RC-114): 서버(/api/status)가 알려 준 값을 쓴다 — 어드민 저장이 재배포 없이 다음 대기실부터 적용.
 * 받기 전에만 번들 값(같은 data/match.json)으로 시작한다.
 */
let aimAssistCfg: AimAssistConfig | null = cleanAimAssist(DATA.match.player.aimAssist);
async function fetchStatus(): Promise<ServerStatus | null> {
  try {
    const res = await fetch('./api/status', { cache: 'no-store' });
    if (!res.ok) return null;
    const st = (await res.json()) as ServerStatus;
    if (st.aim !== undefined) aimAssistCfg = cleanAimAssist(st.aim);
    if (st.bgm) {
      bgm = cleanBgm(st.bgm);
      if (musicPage) music.play(bgm[musicPage]);
    }
    return st;
  } catch {
    return null;
  }
}

/** 움직임 줄이기 설정 (RC-051): 인트로 로고 이동·배경 움직임을 끈다 */
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// 버튼에 마우스를 올리면 아주 짧은 '틱' (마우스가 있는 기기만, RC-051)
let hoverBtn: Element | null = null;
document.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse') return;
  const b = (e.target as Element | null)?.closest?.('#overlay button, #overlay summary');
  if (b && b !== hoverBtn && !(b as HTMLButtonElement).disabled) sound.play('hover');
  hoverBtn = b ?? null;
});
/** 손맛 상태: 마지막 내 사격 탄착점(머리 명중 추정), 연속 처치, 발소리, 낙하산·빈 탄창 */
/** 3인칭 조준점 보정에 쓰는 캡슐 (매 프레임 다시 씀) */
const AIM_CAPS: Capsule[] = [];
/** 내가 방금 쏜 총알: 맞은 부위(서버가 정함, RC-056 — 0 머리 · 1 몸통 · 2 팔 · 3 다리, −1 빗나감) */
let lastMyShot: { y1: number; at: number; part: number } | null = null;
let streak = { n: 0, at: -99 };
const stepAcc = new Map<number, { x: number; z: number; acc: number }>();
let chuteSounded = false;
let prevFire = false;
const hud = new Hud(DATA);
let world: World | null = null;
let game: GameState | null = null;
let lobby: LobbyInfo | null = null;
/** 서버가 준 내 접속 번호 (대기실 목록에서 '나' 표시) */
let myClientId = 0;
let screen: 'title' | 'lobby' | 'loading' | 'game' = 'title';
/** 경기 시작 메시지 순번 (RC-119): '전장 준비 중' 화면을 그린 뒤 만들기 — 그 사이 화면이 바뀌면 버림 */
let startSeq = 0;
/** 지난 프레임의 내 상태 (RC-119: 수송기 → 낙하로 바뀌는 순간 탑승 안내를 지움) */
let prevMyLife: string | undefined;
/** 피해 원인 구분 (RC-123): 마지막으로 총·근접에 맞은 시각, 지난 프레임 내 체력 */
let lastShotHurtAt = 0;
let prevHpSeen: number | null = null;
let lastFrame = performance.now();
let viewMode: ViewMode = localStorage.getItem(VIEW_KEY) === 'first' ? 'first' : 'third';
let myMoveSpeed = 0;
let lastMyPos: { x: number; z: number } | null = null;
/** 내 자세 (예측, RC-054). 서버 값(SelfState.pose)으로 보정 */
let myPose = 0;
/** 내 스스로 쓰러짐 예측 (RC-146) — 서버 SelfState.flop + 확인 안 된 입력으로 다시 계산 */
const myFlop: FlopState = { left: 0, ready: 0 };
/** 클릭으로 화면에서 먼저 휘두른 시각들 (RC-055) — 서버의 melee 사건이 오면 하나씩 지운다 */
let predictedSwings: number[] = [];
const PREDICT_WINDOW_MS = 700;
/** 클릭 즉시 주먹·근접 동작 (서버 확인을 기다리지 않음 — 캔슬 연타 느낌). 실제 판정은 서버가 클릭마다 한다 */
function predictSwing(g: GameState): void {
  if (g.you === null || g.body?.life !== 'ground' || (g.me?.heal ?? 0) > 0) return;
  const idx = g.snaps.at(-1)?.players.get(g.you)?.weapon;
  const held = idx !== undefined && idx >= 0 ? HELD[idx] : undefined;
  if (held?.kind !== 'fists' && held?.kind !== 'melee') return;
  world?.attack(g.you, true);
  sound.play('swing');
  const now = performance.now();
  predictedSwings = predictedSwings.filter((t) => now - t < PREDICT_WINDOW_MS);
  predictedSwings.push(now);
}
function takePredictedSwing(): boolean {
  const now = performance.now();
  predictedSwings = predictedSwings.filter((t) => now - t < PREDICT_WINDOW_MS);
  return predictedSwings.shift() !== undefined;
}
let shownPose = -1;
/** 터치 앉기·엎드림 버튼 켜짐 표시 */
function updatePoseHud(pose: number): void {
  if (pose === shownPose) return;
  shownPose = pose;
  document.querySelector('#touch .t-crouch')?.classList.toggle('on', pose === 1);
  document.querySelector('#touch .t-prone')?.classList.toggle('on', pose === 2);
}

function getWorld(): World {
  world ??= new World(canvas, DATA);
  return world;
}

// ---------- 화면 ----------

/** '새 소식' 읽음 표시 (RC-098): 맨 위 소식이 마지막으로 연 것과 다르면 금색 점 */
const NEWS_SEEN_KEY = 'janky_royale.news_seen';
const newsKey = () => (NEWS[0] ? `${NEWS[0].date} ${NEWS[0].text}` : '');
function newsUnread(): boolean {
  try {
    return !!NEWS[0] && localStorage.getItem(NEWS_SEEN_KEY) !== newsKey();
  } catch {
    return false;
  }
}

// ---------- 첫 화면: 로딩 → 전장 인트로 → 이름 입력 ----------

const splash = new Splash($('splash') as HTMLCanvasElement);

/** 타이틀·대기실은 전장 그림 위에 띄운다. 경기가 시작되면 그림을 멈춘다(3D 화면에 GPU 양보) */
/** mode: 'intro' = 전장 그림(처음 3초), 'scene' = 2.5D 장면(첫 화면·회원 메인·대기실, RC-055) */
function useSplash(on: boolean, mode: 'intro' | 'scene' = 'scene'): void {
  if (on) splash.setMode(mode);
  if (on) splash.start();
  else splash.stop();
  overlay.classList.toggle('on-splash', on);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 로딩 화면(index.html 에 있음)을 닫고 전장 인트로를 보여 준 뒤 이름 입력 화면으로 */
async function boot(): Promise<void> {
  installHelpTips(); // ? 도움말 말풍선 (RC-117)
  void preloadBodies(); // 새 몸을 쓰면 첫 화면·대기실에 있는 동안 모델을 받아 둔다 (G3a)
  const loading = document.getElementById('loading');
  const text = document.getElementById('loading-text');
  if (BENCH) {
    loading?.remove();
    await net.connect();
    return;
  }
  if (text) text.textContent = '전장을 준비하는 중...';
  useSplash(true, 'intro');
  // 전장 그림(약 350KB)을 다 받을 때까지 (느린 연결이면 최대 6초) + 깜빡이지 않게 최소 1.4초
  // 로그인 유지 확인도 함께 (만료된 토큰은 지운다)
  await Promise.all([Promise.race([splash.ready, sleep(6000)]), Promise.race([refreshProfile(), sleep(3000)]), Promise.race([fetchStatus(), sleep(3000)]), sleep(Math.max(300, 1400 - performance.now()))]);
  loading?.classList.add('ready');
  if (text) text.textContent = '준비 완료!';
  await sleep(400);
  loading?.classList.add('done');
  setTimeout(() => loading?.remove(), 700);
  showIntro();
}

/** 전장 그림을 전체 화면으로 보여 주는 인트로. 안내 문구 없이 약 3초 뒤 저절로, 또는 클릭·키를 누르면 바로 다음으로 (RC-048) */
function showIntro(): void {
  screen = 'title';
  hud.show(false);
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="intro">
      <h1 class="intro-logo">${escapeHtml(GAME_TITLE)}</h1>
      <p class="intro-sub">${escapeHtml(GAME_SUBTITLE)}</p>
    </div>`;
  let done = false;
  const next = () => {
    if (done) return;
    done = true;
    window.removeEventListener('keydown', next);
    overlay.removeEventListener('pointerdown', next);
    // 인트로 로고가 패널 로고 자리로 줄어들며 이동 (FLIP, 0.5초) — 다시 나타나는 대신 이어지게 (RC-051)
    const from = overlay.querySelector('.intro-logo')?.getBoundingClientRect();
    showTitle();
    const to = overlay.querySelector<HTMLElement>('.panel.title h1, .home-logo');
    if (from && to && !reducedMotion() && typeof to.animate === 'function') {
      const r = to.getBoundingClientRect();
      const s = from.height / Math.max(1, r.height);
      to.animate(
        [{ transform: `translate(${from.left + from.width / 2 - (r.left + r.width / 2)}px, ${from.top + from.height / 2 - (r.top + r.height / 2)}px) scale(${s})` }, { transform: 'none' }],
        { duration: 480, easing: 'cubic-bezier(.2,.8,.2,1)' },
      );
    }
  };
  window.addEventListener('keydown', next);
  overlay.addEventListener('pointerdown', next);
  setTimeout(next, 3200);
}

/** 서버에 접속해 대기실로. 회원은 토큰을 실어 보내 계정 닉네임·스킨으로 들어간다 */
async function joinGame(name: string, token: string | null, join: JoinIntent = { mode: 'quick' }): Promise<void> {
  sound.unlock();
  sound.play('click');
  enterAutoFullscreen();
  try {
    await net.connect();
    net.send({ t: 'hello', v: PROTOCOL_VERSION, name, client: clientInfo, ...(token ? { token } : {}), join });
    showLobby();
  } catch {
    showTitle('서버에 연결할 수 없습니다. 게임 서버가 켜져 있는지 확인하세요 (npm run dev).');
  }
}

/** 친구 방 초대 링크(?room=코드, RC-067) — 시작을 누르면 고르는 화면 없이 그 방으로. 한 번 쓰면 주소에서 지운다 */
let pendingRoomCode = cleanRoomCode(new URLSearchParams(location.search).get('room'));

/**
 * 게임 시작을 누른 뒤 (RC-067): 초대 링크로 왔으면 바로 그 방, 아니면 고르기 화면
 * (빠른 매칭 · 친구 방 만들기 · 코드로 참가). back = 뒤로 가기
 */
function startPlay(name: string, token: string | null, back: () => void): void {
  if (pendingRoomCode) {
    const code = pendingRoomCode;
    pendingRoomCode = '';
    history.replaceState(null, '', location.pathname);
    void joinGame(name, token, { mode: 'code', code });
    return;
  }
  showPlayChooser(name, token, back);
}

function showPlayChooser(name: string, token: string | null, back: () => void): void {
  screen = 'title';
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="panel play-choose">
      <h2>어떻게 할까요?</h2>
      <button id="pc-quick" class="primary wide">빠른 매칭</button>
      <div class="pc-friend">
        ${withHelp('<h3>친구와 함께</h3>', '친구 방을 만들면 6자리 코드와 초대 링크가 생겨요. 친구에게 보내면 같은 방에 들어오고, 방장이 시작해요. 받은 코드는 아래 칸에 넣고 참가를 누르세요.', 'pc-head')}
        <button id="pc-create" class="primary ghost wide">친구 방 만들기</button>
        ${withHelp('<label class="pc-check"><input type="checkbox" id="pc-bots" checked /> 빈 자리를 봇으로 채우기</label>', '끄면 사람끼리만 해요. 켜면 경기 인원까지 남는 자리를 봇이 채워요.', 'pc-head')}
        <div class="pc-code">
          <input id="pc-code" maxlength="7" placeholder="방 코드 6자리" autocomplete="off" spellcheck="false" aria-label="방 코드" />
          <button id="pc-join" class="ghost" disabled>참가</button>
        </div>
      </div>
      <button id="pc-back" class="ghost small">뒤로</button>
    </div>`;
  const codeEl = $('pc-code') as HTMLInputElement;
  const joinBtn = $('pc-join') as HTMLButtonElement;
  codeEl.addEventListener('keydown', (e) => e.stopPropagation()); // 입력칸 키가 게임 조작으로 가지 않게
  codeEl.addEventListener('input', () => {
    codeEl.value = codeEl.value.toUpperCase();
    joinBtn.disabled = !cleanRoomCode(codeEl.value);
  });
  const go = (join: JoinIntent) => {
    for (const b of overlay.querySelectorAll<HTMLButtonElement>('button')) b.disabled = true;
    void joinGame(name, token, join);
  };
  $('pc-quick').onclick = () => go({ mode: 'quick' });
  $('pc-create').onclick = () => go({ mode: 'create', bots: ($('pc-bots') as HTMLInputElement).checked });
  joinBtn.onclick = () => {
    const code = cleanRoomCode(codeEl.value);
    if (code) go({ mode: 'code', code });
  };
  codeEl.addEventListener('keyup', (e) => {
    if (e.key === 'Enter' && !joinBtn.disabled) joinBtn.click();
  });
  $('pc-back').onclick = () => {
    sound.play('click');
    back();
  };
}

/** 관리자가 보낸 비밀번호 재설정 링크(?reset=표) — 한 번만 쓰고 주소에서 지운다 (RC-040) */
let pendingReset = (() => {
  const t = new URLSearchParams(location.search).get('reset') ?? '';
  return /^[0-9a-f]{64}$/.test(t) ? t : '';
})();

/** 첫 화면: 회원은 사이드바 메인 화면(home.ts), 게스트는 이름 입력 + 로그인·회원가입 */
function showTitle(error = ''): void {
  hideLandingKeys(); // 연결이 끊겨 첫 화면으로 와도 키 줄이 남지 않게 (RC-120)
  screen = 'title';
  hud.show(false);
  useSplash(true);
  overlay.hidden = false;
  if (pendingReset) {
    const t = pendingReset;
    pendingReset = '';
    history.replaceState(null, '', location.pathname);
    showAuthScreen(overlay, 'reset-pw', () => showTitle(), '', t);
    return;
  }
  const me = authProfile();
  if (me) {
    setMusicPage('home');
    void fetchStatus(); // 어드민이 곡을 바꿨으면 회원도 새로고침 없이 (RC-051)
    showHome(overlay, {
      play: (x) => sound.play(x),
      onStart: () => startPlay(me.nickname, authToken(), () => showTitle()),
      onLogout: () => showTitle(),
      onChangePassword: () => showAuthScreen(overlay, 'reset-pw', () => showTitle()),
      sensKind: isTouch ? 'touch' : 'mouse',
      error,
    });
    return;
  }
  setMusicPage('title');
  const saved = localStorage.getItem(NAME_KEY) ?? '';
  const news = NEWS.slice(0, 3).map((n) => `<li><time>${escapeHtml(n.date)}</time> ${escapeHtml(n.text)}</li>`).join('');
  overlay.innerHTML = `
    <div class="title-screen">
      <div class="panel title${error ? ' shake' : ''}">
        <h1>${escapeHtml(GAME_TITLE)}</h1>
        <p class="sub">${escapeHtml(GAME_SUBTITLE)}</p>
        <div class="name-field">
          <label for="name" class="field-label">이름</label>
          <div class="name-row">
            <input id="name" maxlength="${MAX_NAME}" value="${escapeHtml(saved)}" placeholder="닉네임" autocomplete="off" spellcheck="false" aria-describedby="name-count" />
            <button type="button" id="dice" class="icon-btn" aria-label="랜덤 닉네임" title="랜덤 닉네임">🎲</button>
          </div>
          <span id="name-count" class="name-count" aria-live="polite"></span>
        </div>
        <button id="join" class="primary wide"><span class="spin" aria-hidden="true"></span><span class="btn-label">게스트로 접속</span></button>
        <div class="auth-entry"><button type="button" class="ghost" data-auth="login">로그인</button><button type="button" class="ghost" data-auth="signup">회원가입</button>${helpTip(`게스트: 가입 없이 바로 할 수 있지만 기록·${DATA.economy.currency.name}은 저장되지 않아요.\n로그인: 경기마다 ${DATA.economy.currency.name}이 쌓여 옷을 모을 수 있고, 캐릭터도 고르고, 기록이 남아요.`)}</div>
        ${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
      </div>
    </div>
    <div class="title-corner tr">
      <span id="srv" class="srv-pill" data-state="wait"><i aria-hidden="true"></i><span>연결 확인 중</span></span>
      <button type="button" id="mute" class="icon-btn" aria-pressed="false"></button>
      ${fsOffered ? '<button type="button" id="title-fs" class="icon-btn" aria-label="전체 화면" title="전체 화면"><span class="fs-ico" aria-hidden="true"></span></button>' : ''}
    </div>
    <div class="title-corner br">
      <details class="news${newsUnread() ? ' unread' : ''}"><summary>새 소식</summary><ul>${news}</ul></details>
      <footer class="foot-line"><span class="ver">v${escapeHtml(__APP_VERSION__)}</span><a href="./privacy.html" target="_blank" rel="noopener">개인정보처리방침</a><a href="./terms.html" target="_blank" rel="noopener">이용약관</a><a href="https://github.com/psung616/Janky-Royale/issues" target="_blank" rel="noopener">문의</a></footer>
    </div>`;
  // 조작법·감도·그래픽은 첫 화면에 띄우지 않는다 (RC-048): 회원은 메인 화면 설정 탭, 경기 중엔 Esc 메뉴에서 바꾼다
  const nameEl = $('name') as HTMLInputElement;
  const countEl = $('name-count');
  const showCount = () => (countEl.textContent = `${nameEl.value.length}/${MAX_NAME}`);
  showCount();
  nameEl.addEventListener('input', showCount);
  if (!isTouch) nameEl.focus(); // 모바일은 화면 키보드가 바로 뜨지 않게
  $('dice').onclick = () => {
    sound.unlock();
    sound.play('click');
    nameEl.value = randomNickname(Math.random, nameEl.value);
    showCount();
  };
  // 새 소식을 열면 읽음으로 (RC-098 — 금색 점 지움)
  const newsEl = overlay.querySelector('details.news');
  newsEl?.addEventListener('toggle', () => {
    if (!(newsEl as HTMLDetailsElement).open) return;
    newsEl.classList.remove('unread');
    try {
      localStorage.setItem(NEWS_SEEN_KEY, newsKey());
    } catch {
      /* 저장 못 해도 괜찮음 */
    }
  });
  // 음소거 (게스트는 설정 탭이 없어서 여기서) — 같은 음량 설정에 저장 (RC-051)
  const muteBtn = $('mute') as HTMLButtonElement;
  const showMute = () => {
    muteBtn.textContent = fxSettings.muted ? '🔇' : '🔊';
    muteBtn.setAttribute('aria-pressed', String(fxSettings.muted));
    muteBtn.setAttribute('aria-label', fxSettings.muted ? '소리 켜기' : '소리 끄기');
  };
  showMute();
  muteBtn.onclick = () => {
    setFx({ muted: !fxSettings.muted });
    showMute();
    sound.unlock();
  };
  // 전체 화면 (RC-061): 게스트 첫 화면에서도 바로 켤 수 있게
  const titleFs = document.getElementById('title-fs');
  if (titleFs) titleFs.onclick = () => toggleFullscreen();
  pollServerStatus();
  for (const b of overlay.querySelectorAll<HTMLButtonElement>('[data-auth]')) {
    b.onclick = () => {
      sound.unlock();
      sound.play('click');
      showAuthScreen(overlay, b.dataset.auth as AuthMode, () => showTitle());
    };
  }
  const join = () => {
    const btn = $('join') as HTMLButtonElement;
    if (btn.disabled) return;
    const name = nameEl.value.trim() || randomNickname();
    localStorage.setItem(NAME_KEY, name);
    // 연결하는 동안 버튼 안 스피너 + '접속 중…' (실패하면 showTitle 이 다시 그려 원래대로)
    btn.disabled = true;
    btn.classList.add('loading');
    btn.querySelector('.btn-label')!.textContent = '접속 중…';
    startPlay(name, null, () => showTitle());
  };
  $('join').onclick = join;
  // 중괄호 필수: on* 속성 핸들러가 false 를 반환하면 브라우저가 기본 동작(글자 입력)을 취소한다
  nameEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) join();
  });
}

/** 첫 화면 오른쪽 위 서버 상태 (RC-051): 30초마다, 첫 화면을 떠나면 스스로 멈춘다. 실패해도 오류 창 없이 '연결 확인 중' */
let statusTimer: ReturnType<typeof setInterval> | null = null;
function pollServerStatus(): void {
  const paint = (st: ServerStatus | null) => {
    const pill = document.getElementById('srv');
    if (!pill) return;
    pill.dataset.state = st?.ok ? 'ok' : 'wait';
    pill.querySelector('span')!.textContent = st?.ok ? `서버 정상 · ${st.online}명 접속 중` : '연결 확인 중';
  };
  const tick = () => {
    if (!document.getElementById('srv')) {
      if (statusTimer) clearInterval(statusTimer);
      statusTimer = null;
      return;
    }
    void fetchStatus().then(paint);
  };
  tick();
  if (!statusTimer) statusTimer = setInterval(tick, 30_000);
}

function showLobby(): void {
  screen = 'lobby';
  readyWant = null;
  hideLandingKeys();
  bag?.setOpen(false);
  setMusicPage('lobby');
  void fetchStatus();
  useSplash(true);
  hud.show(false);
  overlay.hidden = false;
  renderLobby();
}

const LOBBY_STATE_TEXT: Record<LobbyPlayer['state'], [icon: string, text: string]> = {
  waiting: ['○', '대기 중'],
  ready: ['✔', '준비 완료'],
  alive: ['●', '경기 중 (생존)'],
  dead: ['✕', '경기 중 (탈락)'],
};

/**
 * 준비 요청 (RC-121, 플레이 리뷰 "대기실 복귀 후 준비 버튼 먹통"): 누르는 즉시 버튼을 '준비 중…'으로 바꿔 반응을 보이고,
 * 서버의 대기실 소식에 내 상태가 반영되면 풀린다. 2초 안에 반영이 없으면 한 번 다시 보내고, 5초면 안내 후 풀어 다시 누를 수 있게.
 */
let readyWant: { want: boolean } | null = null;
function sendReady(want: boolean): void {
  const mine = { want };
  readyWant = mine;
  net.send({ t: 'ready', ready: want });
  renderLobby();
  // 대기실을 떠났으면(경기 시작 등) 다시 보내지도 안내하지도 않음 — 늦게 간 재전송이 다음 판 준비가 되지 않게
  setTimeout(() => {
    if (readyWant === mine && screen === 'lobby') net.send({ t: 'ready', ready: want });
  }, 2000);
  setTimeout(() => {
    if (readyWant !== mine) return;
    readyWant = null;
    if (screen !== 'lobby') return;
    renderLobby();
    showToast('서버 응답이 늦어요 — 다시 눌러 보고, 계속되면 새로고침해 주세요');
  }, 5000);
}

/** 버튼은 한 번만 만들고 내용만 갱신한다 (1초마다 다시 그리면 그 순간의 클릭이 사라진다) */
function renderLobby(): void {
  if (screen !== 'lobby') return;
  if (!document.getElementById('lobby-root')) {
    overlay.innerHTML = `
      <div class="panel lobby" id="lobby-root">
        <h2 id="lobby-title">대기실</h2>
        <div id="lobby-status"></div>
        <div id="friend-box" class="friend-box" hidden>
          <div class="fb-code"><span>방 코드</span><b id="fb-code"></b><button id="fb-copy" class="ghost small">초대 링크 보내기</button></div>
          <div id="fb-host" class="fb-host" hidden>
            ${withHelp('<label class="pc-check"><input type="checkbox" id="fb-bots" /> 빈 자리를 봇으로 채우기</label>', '끄면 사람끼리만 해요. 켜면 경기 인원까지 남는 자리를 봇이 채워요.', 'pc-head')}
            <button id="fb-start" class="primary">경기 시작</button>
          </div>
          <p id="fb-wait" class="sub" hidden>방장이 시작하면 경기가 시작됩니다</p>
        </div>
        <ul class="lobby-list" id="lobby-list"></ul>
        <p class="sub" id="lobby-next"></p>
        ${controlsBoxHtml(isTouch)}
        <div class="row">
          <button id="ready" class="primary">준비</button>
          <button id="spectate" class="primary ghost" hidden>경기 관전</button>
          <button id="lobby-exit" class="ghost">나가기</button>
        </div>
      </div>`;
    $('lobby-exit').onclick = () => exitToMenu();
    $('ready').onclick = () => {
      sound.play('click');
      const me = lobby?.players.find((p) => p.id === myClientId);
      // 반영을 기다리는 중에 다시 누르면 취소 (서버 상태가 아직 바뀌기 전이라도)
      sendReady(readyWant ? !readyWant.want : me?.state !== 'ready');
    };
    $('spectate').onclick = () => {
      sound.play('click');
      net.send({ t: 'spectate' });
    };
    // 친구 방 (RC-067): 초대 링크 보내기(휴대폰은 공유 창, 아니면 복사) · 방장 조작
    $('fb-copy').onclick = () => {
      const code = lobby?.friend?.code;
      if (!code) return;
      sound.play('click');
      const url = `${location.origin}${location.pathname}?room=${code}`;
      const text = `${GAME_TITLE} 같이 하자! 방 코드 ${code}`;
      if (isTouch && navigator.share) {
        navigator.share({ title: GAME_TITLE, text, url }).catch(() => {});
        return;
      }
      navigator.clipboard
        ?.writeText(`${text} ${url}`)
        .then(() => showToast('초대 링크를 복사했습니다 — 친구에게 붙여 넣어 보내세요'))
        .catch(() => showToast(`초대 링크: ${url}`));
    };
    $('fb-bots').onchange = (e) => net.send({ t: 'roomBots', bots: (e.target as HTMLInputElement).checked });
    $('fb-start').onclick = () => {
      sound.play('click');
      net.send({ t: 'begin' });
    };
  }
  const l = lobby;
  // 방이 여러 개 (RC-066): 내가 들어간 방 번호
  $('lobby-title').textContent = l?.friend ? `친구 방 · 방 ${l.room}` : l?.room ? `대기실 · 방 ${l.room}` : '대기실';
  const fr = l?.friend ?? null;
  const amHost = !!fr && fr.hostId === myClientId;
  $('friend-box').hidden = !fr;
  if (fr) {
    $('fb-code').textContent = fr.code;
    const lobbyIdle = !l?.matchRunning && l?.countdown == null && !l?.hold;
    $('fb-host').hidden = !amHost || !lobbyIdle;
    $('fb-wait').hidden = amHost || !lobbyIdle;
    ($('fb-bots') as HTMLInputElement).checked = fr.bots;
  }
  const players = l?.players ?? [];
  const max = l?.maxPlayers ?? DATA.match.maxPlayers;
  const me = players.find((p) => p.id === myClientId);
  const iAmReady = me?.state === 'ready';
  const humansNext = Math.min(players.length, max);
  const m = l?.match ?? null;
  let status = '';
  if (m && l?.matchRunning) {
    status = `
      <div class="lobby-status">
        <b>${m.ended ? '경기 종료 · 결과 발표 중' : `경기 진행 중 ${fmtTime(m.time)}`}</b>
        <span>생존: 사람 ${m.aliveHumans} · 봇 ${m.aliveBots}</span>
      </div>`;
  } else if (l?.hold) {
    // 서버 업데이트를 기다리는 중 (RC-068): 카운트다운이 0 에서 멈춰 있다
    status = `<div class="lobby-status hold"><b>잠시 기다려 주세요</b><span>${escapeHtml(l.hold)}</span></div>`;
  } else if (l?.countdown != null) {
    // RC-102: 자동 시작이 없어서 카운트는 모두 준비했을 때(친구 방은 방장이 시작했을 때)만 생긴다
    status = `<div class="lobby-status go"><b class="countdown">${l.countdown}초 뒤 출발</b><span>${fr ? '방장이 시작했습니다' : '모두 준비 완료!'}</span></div>`;
  } else if (!fr && players.length) {
    // 자동 시작 없음 (RC-102): 모두 준비해야 시작 — 몇 명이 준비했는지
    const nReady = players.filter((p) => p.state === 'ready').length;
    status = `<div class="lobby-status"><b>모두 준비하면 시작합니다</b><span>준비 ${nReady} / ${players.length}명</span></div>`;
  }
  const list = players
    .map((p) => {
      const [icon, text] = LOBBY_STATE_TEXT[p.state];
      return `<li class="${p.state}${p.id === myClientId ? ' me' : ''}"><i>${icon}</i><b>${deviceIcon(p.client)}${escapeHtml(p.name)}${p.id === myClientId ? ' (나)' : ''}</b><span>${text}</span></li>`;
    })
    .join('');
  const setHtml = (id: string, html: string) => {
    const el = $(id);
    if (el.innerHTML !== html) el.innerHTML = html;
  };
  // 접속 기기 요약: 🖥️ 컴퓨터 n명 · 📱 모바일 n명
  const mobiles = players.filter((p) => p.client?.device === 'mobile').length;
  const pcs = players.length - mobiles;
  status += players.length ? `<div class="device-count"><span title="컴퓨터로 접속">🖥️ 컴퓨터 ${pcs}명</span><span title="휴대폰·태블릿으로 접속">📱 모바일 ${mobiles}명</span></div>` : '';
  setHtml('lobby-status', status);
  setHtml('lobby-list', list);
  const botsNext = fr && !fr.bots ? 0 : Math.max(0, max - humansNext);
  $('lobby-next').textContent = `다음 판: 사람 ${humansNext} + 봇 ${botsNext} (최대 ${max}명)`;
  const ready = $('ready');
  ready.hidden = !!fr; // 친구 방은 방장이 시작
  // 보낸 준비 요청이 서버 소식에 반영됐으면 풀림 (경기 중엔 내 상태가 alive/dead 라 반영을 알 수 없어 바로 풀림)
  if (readyWant && (iAmReady === readyWant.want || (me && me.state !== 'ready' && me.state !== 'waiting'))) readyWant = null;
  ready.textContent = readyWant ? (readyWant.want ? '준비 중…' : '취소 중…') : iAmReady ? '준비 취소' : '준비';
  ready.classList.toggle('on', readyWant ? readyWant.want : iAmReady);
  ready.classList.toggle('pending', !!readyWant);
  $('spectate').hidden = !(m && l?.matchRunning && !m.ended);
}

function showDeath(): void {
  if (!game) return;
  leaveConfirmOpen = false; // 메뉴를 연 채 탈락하면 메뉴는 탈락 화면으로 바뀜
  const placement = (game.snaps.at(-1)?.alive ?? 0) + 1;
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="panel death">
      <h2>탈락 · #${placement}</h2>
      <p>처치 ${game.me?.kills ?? 0}</p>
      <p class="sub">${isTouch ? '' : '<kbd>Space</kbd> 다른 생존자 관전'}</p>
      <div class="row">
        <button id="death-next" class="primary ghost">다음 생존자 보기</button>
        <button id="death-leave" class="primary">대기실로 나가기</button>
      </div>
    </div>`;
  $('death-leave').onclick = () => leaveGame();
  $('death-next').onclick = () => cycleSpectate();
}

function showResults(winner: number | null, rows: ResultRow[], reason: EndReason): void {
  if (!game) return;
  game.ended = true;
  leaveConfirmOpen = false;
  hideLandingKeys();
  const humansOut = reason === 'humansOut';
  const survivors = rows.filter((r) => r.placement === 1).length;
  const mine = rows.find((r) => r.id === game!.you);
  const won = mine && winner === mine.id;
  if (won) sound.play('win');
  const winnerName = winner ? (game.roster.get(winner)?.name ?? '?') : '없음';
  // 표는 10위까지 + 내가 그 밖이면 '…' 뒤에 내 줄 (RC-123 — 47위면 내 줄이 안 보였음)
  const top = rows.slice(0, 10);
  const mineBelow = !!mine && !top.includes(mine);
  const rowHtml = (r: ResultRow) =>
    `<tr class="${r.id === game!.you ? 'me' : ''}">${humansOut && r.placement === 1 ? '<td class="survived">생존</td>' : `<td>#${r.placement}</td>`}<td>${r.bot ? '' : deviceIcon(game!.roster.get(r.id)?.client)}${escapeHtml(r.name)}${r.bot ? '' : ' <small>플레이어</small>'}</td><td>${r.kills}</td><td>${r.damage}</td></tr>`;
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="panel results${won ? ' won' : ''}">
      <h2 class="${won ? 'win' : ''}">${won ? '최후의 생존자!' : mine ? `#${mine.placement} / ${rows.length}` : '경기 종료'}</h2>
      <p class="sub">${humansOut ? `플레이어가 모두 탈락해 경기를 끝냅니다 · 봇 ${survivors}명 생존` : `우승: ${escapeHtml(winnerName)}`}${mine && !won ? ` · 내 처치 ${mine.kills} · 피해량 ${mine.damage}` : ''}</p>
      ${won && mine ? `<div class="win-cards"><div><b>#1</b><span>순위 / ${rows.length}</span></div><div><b>${mine.kills}</b><span>처치</span></div><div><b>${mine.damage}</b><span>피해량</span></div></div>` : ''}
      <table>
        <tr><th>순위</th><th>이름</th><th>처치</th><th>피해량</th></tr>
        ${top.map(rowHtml).join('')}
        ${mineBelow ? `<tr class="gap"><td colspan="4">…</td></tr>${rowHtml(mine!)}` : ''}
      </table>
      <p class="sub">${DATA.match.postMatchSec}초 뒤 대기실로 돌아갑니다</p>
      <div class="row"><button id="res-again" class="primary">다시 하기</button><button id="res-exit" class="primary ghost">${authProfile() ? '메인으로' : '첫 화면으로'}</button></div>
    </div>`;
  $('res-exit').onclick = () => exitToMenu();
  // 다시 하기 (RC-123): 결과를 기다리지 않고 바로 대기실 + 준비 — 같은 방에서 다음 판
  $('res-again').onclick = () => {
    const friend = !!lobby?.friend;
    leaveGame();
    if (!friend) sendReady(true); // 친구 방은 방장이 시작 — 준비 없이 대기실로
  };
  if (document.pointerLockElement) document.exitPointerLock();
}

// ---------- 메시지 ----------

function parseSnap(s: Snapshot): ParsedSnap {
  const players: ParsedSnap['players'] = new Map();
  for (let i = 0; i + PLAYER_FIELDS <= s.p.length; i += PLAYER_FIELDS) {
    const [id, x, z, alt, yaw, hp, life, weapon, armor, pitch, pose, fx] = s.p.slice(i, i + PLAYER_FIELDS) as number[] as [number, number, number, number, number, number, number, number, number, number, number, number];
    players.set(id, { id, x, z, alt, yaw, hp, life, weapon, armor, pitch, pose, ...(fx ? { fx } : {}) });
  }
  const zz = s.zone;
  return {
    time: s.time,
    phase: s.phase,
    alive: s.alive,
    plane: { x: s.plane[0], z: s.plane[1], t: s.plane[2] },
    zone: { x: zz[0]!, z: zz[1]!, r: zz[2]!, toX: zz[3]!, toZ: zz[4]!, toR: zz[5]!, stage: zz[6]!, timer: zz[7]!, phase: zz[8]! },
    players,
    vehicles: new Map(),
  };
}

/** 경기 준비 화면에서 새 몸 모델을 기다리는 최대 시간 */
const BODY_WAIT_MS = 4000;
/** 준비 화면 동안 온 경기 소식 (경기를 만든 직후 처리) */
const held = new HeldMsgs();
const MATCH_LOADING_HTML = '<div class="panel match-loading"><i class="ml-spin"></i><h2>전장 준비 중…</h2><p class="sub">섬과 건물을 만드는 중입니다</p></div>';

/**
 * 경기 시작 (RC-119): 섬·건물 만들기와 첫 그리기(셰이더 컴파일)가 화면을 몇 초 멈추게 하므로
 * 먼저 '전장 준비 중' 화면을 그리고(한 프레임 양보) 만든 뒤, 셰이더를 미리 컴파일하는 동안 그 화면을 둔다.
 */
function queueStart(msg: Extract<ServerMsg, { t: 'start' }>): void {
  if (screen === 'game') return startGame(msg); // 경기 화면에서 다시 오는 시작(관전 → 다음 판 등)은 바로
  const my = ++startSeq;
  screen = 'loading';
  held.clear();
  readyWant = null;
  bag?.setOpen(false);
  overlay.hidden = false;
  overlay.innerHTML = MATCH_LOADING_HTML;
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    if (my !== startSeq || screen !== 'loading') return;
    startGame(msg);
    for (const m of held.drain()) net.onMessage(m);
  };
  // 그려진 뒤에 만들기. 창이 뒤에 있으면 rAF 가 멈추므로 시간 제한도 같이
  const start = () => {
    requestAnimationFrame(() => setTimeout(go, 0));
    setTimeout(go, 200);
  };
  // 새 몸 모델이 아직이면 준비 화면에서 조금 기다린다 — 경기 중에 몸이 바뀌며 멈칫하지 않게 (G3a). 못 받아도 시작은 한다
  if (!newBodyOn() || bodiesReady()) return start();
  void Promise.race([preloadBodies(), sleep(BODY_WAIT_MS)]).then(start);
}

/** 준비 화면 뒤에서 그릴 첫 프레임 수 — 첫 그리기(지형·건물 GPU 업로드, 그림자 셰이더)가 가장 오래 멈춘다 */
const WARM_FRAMES = 4;

/** 준비 화면을 걷는다 (다른 화면 — 나가기 확인 등 — 으로 바뀌었으면 그대로 둠) */
function endWarm(g: GameState): void {
  if (!game) world?.warmUp(false); // 준비 중에 나갔음 — 모형만 치움
  if (game !== g || g.warming === false) return;
  g.warming = false;
  world?.warmUp(false);
  if (overlay.querySelector('.match-loading')) {
    overlay.hidden = true;
    overlay.innerHTML = '';
  }
  // 이미 뛰어내렸으면(준비 화면이 오래 걸림) 수송기 안내는 띄우지 않음
  if (g.startNotice && !(g.you !== null && g.body && g.body.life !== 'plane')) hud.showNotice(g.startNotice);
}

function startGame(msg: Extract<ServerMsg, { t: 'start' }>): void {
  const map = generateMap(msg.seed, DATA.match.map, DATA.match.features?.terrain === true);
  // 서버 prepareMatch 와 같은 순서 (지도 바로 뒤)
  const barrels = DATA.match.features?.barrels === true && DATA.match.barrels ? spawnBarrels(map, DATA.match.barrels, msg.seed) : [];
  // 경기 중에 들어왔으면 이미 터진 통은 뺀다 (RC-135)
  for (const id of msg.barrelsGone ?? []) {
    const b = barrels[id];
    if (b) removeBarrel(map, b);
  }
  myFlop.left = 0; // 새 경기 — 쓰러짐 예측 초기화 (RC-146)
  myFlop.ready = 0;
  game = {
    map,
    barrels,
    roster: new Map(msg.roster.map((r) => [r.id, r])),
    you: msg.you,
    items: new Map(msg.items.map((it) => [it.id, it])),
    planePath: msg.plane,
    // 경기 중에 들어왔으면 이미 보낸 UFO 도 (이미 지난 소리는 다시 안 냄)
    ufos: (msg.ufos ?? []).map((u) => ({ ...u, beamPlayed: true, landPlayed: true })),
    helmets: new Map(msg.helmets ?? []),
    snaps: [],
    lastSnapTime: 0,
    lastSnapAt: performance.now(),
    me: null,
    body: null,
    pending: [],
    seq: 0,
    aim: null,
    acc: 0,
    spectate: null,
    ended: false,
    deathShown: false,
    lastZoneKey: '',
    smoothX: 0,
    prevPos: null,
    smoothZ: 0,
    vehBase: new Map(),
    ride: null,
    drive: null,
    prevDrive: null,
    thrusting: false,
    warming: 'compile',
    startNotice: '',
    landed: false,
  };
  applyVehRows(game.vehBase, msg.vehicles);
  lastVeh = new Map(game.vehBase);
  const [x0, z0, x1, z1] = msg.plane;
  input.yaw = Math.atan2(x1 - x0, z1 - z0);
  const w = getWorld();
  w.build(map, msg.roster, msg.items);
  if (DATA.match.barrels) w.barrels.build(game.barrels, DATA.match.barrels.r, DATA.match.barrels.h);
  for (const u of game.ufos) w.ufos.add(u);
  hud.setMap(map);
  hud.show(true);
  overlay.hidden = false;
  overlay.innerHTML = MATCH_LOADING_HTML;
  useSplash(false);
  screen = 'game';
  prevMyLife = undefined;
  prevHpSeen = null;
  leaveConfirmOpen = false; // 메뉴를 연 채 연결이 끊겼다 다시 들어와도 Esc 메뉴·나가기 버튼·조준 보조가 막히지 않게 (RC-122)
  // 셰이더 미리 컴파일 (RC-119): 첫 그리기에서 한꺼번에 하면 몇 초 멈춤. 끝나면(최대 4초) 준비 화면을 걷는다
  const g = game;
  const warmDone = () => {
    if (game === g && g.warming === 'compile') g.warming = WARM_FRAMES;
  };
  w.warmUp(true);
  w.renderer.compileAsync(w.scene, w.camera).then(warmDone, warmDone);
  setTimeout(warmDone, 4000);
  setTimeout(() => endWarm(g), 15000); // 창이 뒤에 있어 그리지 못해도 결국 걷음
  setMusicPage(null); // 경기 중엔 배경음악 없음 (서서히 꺼짐)
  // 시작 안내는 준비 화면을 걷을 때 (endWarm) — 그 전에 띄우면 준비 화면 뒤에서 시간이 다 지나 버린다
  g.startNotice = msg.you === null ? '관전 중 · 다음 판에 참가합니다' : `수송기 탑승 · ${isTouch ? '<b>점프</b> 버튼으로' : '<kbd>Space</kbd> 로'} 뛰어내리세요`;
  bench?.begin(map, w.renderer);
}

function feedName(id: number | null): string {
  if (id === null || !game) return '';
  const r = game.roster.get(id);
  const me = id === game.you;
  const bot = !!r?.bot;
  return `<b class="${me ? 'me' : bot ? 'bot' : ''}">${bot ? '' : deviceIcon(r?.client)}${escapeHtml(r?.name ?? '?')}</b>`;
}

function distToMe(x: number, z: number): number {
  if (!game) return 0;
  const p = viewTarget();
  return p ? Math.hypot(p.x - x, p.z - z) : 0;
}

/** 미니맵에 잠깐 보이는 적: 플레이어 id → 끝나는 시각(ms) */
const revealed = new Map<number, number>();
/** 착지 보호 (RC-125): 사람 id → 끝나는 시각(ms). 서버와 같은 규칙 — land 사건에서 켜고 shot·melee 사건에서 끔 (프로토콜 변경 없음) */
const shielded = new Map<number, number>();
/** 죽을 때 날아가기 (래그돌 S1): 이번 스냅숏 사건에서 본 쏜 방향(쏜 사람 id → 수평 방향)·폭발 위치 */
const shotDir = new Map<number, { dx: number; dz: number }>();
let lastBoom: { x: number; z: number; at: number } | null = null;
/** 처치 사건 → 날아가는 방향·세기 (화면 연출만) */
function knockFor(g: GameState, victim: number, killer: number | null, weapon: string | null): void {
  if (!world || weapon === LEAVE_WEAPON) return;
  const vp = victim === g.you && g.body ? g.body : lastInterp.get(victim);
  if (!vp) return;
  // 폭발 처치는 주인이 없어도(아무도 안 쏜 차가 부딪혀 터짐) 날린다 — 자기장 사망(무기 없음)은 제외
  if ((killer !== null || weapon === 'barrel' || vehKindOf(weapon ?? undefined)) && lastBoom && performance.now() - lastBoom.at < 300 && Math.hypot(vp.x - lastBoom.x, vp.z - lastBoom.z) < 15) {
    world.knock(victim, vp.x - lastBoom.x, vp.z - lastBoom.z, 'boom', 1);
    return;
  }
  if (killer === null) return;
  const sd = shotDir.get(killer);
  const kp = killer === g.you && g.body ? g.body : lastInterp.get(killer);
  const dx = sd ? sd.dx : kp ? vp.x - kp.x : 0;
  const dz = sd ? sd.dz : kp ? vp.z - kp.z : 0;
  if (dx === 0 && dz === 0) return;
  const gun = DATA.items.weapons[weapon ?? ''];
  if (gun) world.knock(victim, dx, dz, 'gun', Math.max(0, Math.min(1, (gun.headDamage - 20) / 180)));
  else world.knock(victim, dx, dz, 'melee', 1);
}

/** 소리 자리: 거리 + 내가 보는 방향 기준 좌우 (RC-031) */
function soundAt(x: number, z: number, y?: number): SoundPos {
  const p = game ? viewTarget() : null;
  if (!p || !game) return { dist: 0, pan: 0 };
  const dist = Math.hypot(p.x - x, p.z - z);
  // 언덕·산 너머 소리는 먹먹하게 (지형 — RC-083). 높이를 모르면 땅 위 1.5m
  const map = game.map;
  const muffled = dist > 8 && terrainBlocks(map, p.x, p.alt + 1.6, p.z, x, y ?? terrainAt(map, x, z) + 1.5, z);
  return { dist, pan: dist < 0.5 ? 0 : Math.sin(hitAngle(p.x, p.z, input.yaw, x, z)) * 0.8, muffled };
}

function handleSnap(s: Snapshot): void {
  const g = game;
  if (!g) return;
  const ps = parseSnap(s);
  const before = g.snaps.at(-1)?.zone;
  if (before && before.toR >= before.r - 0.5 && ps.zone.toR < ps.zone.r - 0.5 && ps.zone.stage === 0) {
    hud.showNotice('<i class="zone">첫 안전 구역이 표시되었습니다 (지도 M)</i>');
  }
  // 앞 스냅숏 값을 이어받는다 (바뀐 차만 오므로 — 뿜기를 멈추면 thrust 0 줄이 옴)
  ps.vehicles = new Map(g.snaps.at(-1)?.vehicles ?? g.vehBase);
  applyVehRows(ps.vehicles, s.v);
  for (const e of s.ev) if (e.e === 'vehBoom') ps.vehicles.delete(e.veh);
  g.snaps.push(ps);
  if (g.snaps.length > 40) g.snaps.shift();
  g.lastSnapTime = ps.time;
  const snapNow = performance.now();
  world?.perf.snapGap(snapNow - g.lastSnapAt); // 스냅숏 도착 간격 (RC-078, 정상 약 66ms)
  if (g.snaps.length > 0) noteSnapGap((snapNow - g.lastSnapAt) / 1000);
  g.lastSnapAt = snapNow;

  shotDir.clear();
  for (const e of s.ev) {
    switch (e.e) {
      case 'itemAdd':
        g.items.set(e.item.id, e.item);
        world?.addItem(e.item);
        break;
      case 'itemDel':
        g.items.delete(e.id);
        world?.removeItem(e.id);
        break;
      case 'shot': {
        shielded.delete(e.id);
        shotDir.set(e.id, { dx: e.x1 - e.x0, dz: e.z1 - e.z0 });
        world?.addTracer(e.x0, e.y0, e.z0, e.x1, e.y1, e.z1, e.id, e.w, e.fx);
        if (e.id === g.you) {
          world?.kick(e.w);
          // 산탄은 알갱이가 여러 개 — 맞은 것 중 가장 좋은 부위(머리 > 몸통 > 팔·다리)를 남긴다
          const now = performance.now();
          const prevPart = lastMyShot && now - lastMyShot.at < 30 ? lastMyShot.part : -1;
          const better = (a: number, b: number) => (a < 0 ? b : b < 0 ? a : Math.min(a, b));
          lastMyShot = { y1: e.y1, at: now, part: better(prevPart, e.part ?? -1) };
          sound.play(e.fx === 'boing' ? 'boing' : shotSfx(e.w));
          if (e.fx === 'plead') sound.play('plead');
          if (e.fx !== 'boing') sound.play('shell');
        } else {
          // 병맛 장비 연출 (RC-064): 킹받는 = '뿅', 쏘지마요제발 = 애원 + 2배 멀리 들림
          const at = soundAt(e.x0, e.z0, e.y0);
          if (e.fx === 'loud' || e.fx === 'plead') at.dist /= 2;
          sound.play(e.fx === 'boing' ? 'boing' : shotSfx(e.w), at);
          if (e.fx === 'plead') sound.play('plead', at);
        }
        // 폭죽탄 (E 단계): 맞으면 '펑'
        if (e.fx === 'confetti' && e.hit) sound.play('firework', soundAt(e.x1, e.z1));
        break;
      }
      case 'gearFx': {
        const sp = g.snaps.at(-1)?.players.get(e.id);
        const at = e.id === g.you ? 0 : sp ? soundAt(sp.x, sp.z, sp.alt + 1.5) : 60;
        const sfx: Record<typeof e.fx, Sfx> = { dry: 'dry', jam: 'jam', break: 'clang', teleport: 'teleport', ding: 'ding', party: 'party', ouch: 'ouch', pop: 'pop', tear: 'tear' };
        sound.play(sfx[e.fx], at);
        const msg: Partial<Record<typeof e.fx, string>> = { jam: '탄 걸림! 고치는 중…', break: '고장! 장비가 망가졌어요', teleport: '자기장 안내견이 안전한 곳으로 모셔다 드렸어요', tear: '조끼가 찢어졌어요' };
        if (e.id === g.you && msg[e.fx]) showToast(msg[e.fx]!);
        break;
      }
      case 'melee': {
        shielded.delete(e.id);
        const local = e.id === g.you;
        const sp = g.snaps.at(-1)?.players.get(e.id);
        const dist = local ? 0 : sp ? soundAt(sp.x, sp.z, sp.alt + 1.5) : 50;
        // 내가 클릭해서 이미 화면에서 휘두른 것이면 동작·휘두르는 소리는 건너뛴다 (명중 소리만)
        if (!(local && takePredictedSwing())) {
          world?.attack(e.id, local);
          sound.play('swing', dist);
        }
        if (e.hit) sound.play(e.fx === 'boing' ? 'boing' : e.w === 'fists' ? 'punch' : e.w === 'machete' ? 'clang' : 'punch', dist);
        break;
      }
      case 'hit': {
        const victim = g.snaps.at(-1)?.players.get(e.id);
        if (e.by === g.you && e.id !== g.you) {
          // 온김에 맞고감 (RC-064): 맞힌 상대가 잠깐 내 미니맵에 보임 — 내 총 특성은 나만 안다
          const held = g.me && g.me.slot !== 2 ? g.me.weapons[g.me.slot] : null;
          const rev = effectsOf(DATA.gear, held?.trait).revealOnHitSec;
          if (rev > 0) revealed.set(e.id, performance.now() + rev * 1000);
          // 부위: 방금 내 총알이 맞은 부위(서버의 shot 사건, RC-056). 근접은 몸통
          const part = lastMyShot && performance.now() - lastMyShot.at < 400 ? lastMyShot.part : 1;
          const head = part === 0;
          hud.hitMarker(head ? 'head' : part === 2 || part === 3 ? 'limb' : 'body');
          sound.play(head ? 'hit-head' : 'hit');
          if (fxSettings.dmgNumbers && victim) hud.addDamage(victim.x, victim.alt + 2.05, victim.z, e.dmg, head);
        }
        if (e.id === g.you) {
          lastShotHurtAt = performance.now(); // 총·근접에 맞음 — 자기장 피해와 구분 (RC-123)
          // 맞은 방향: 공격한 사람 위치 → 화면 가장자리 붉은 호
          const atk = g.snaps.at(-1)?.players.get(e.by);
          const me = viewTarget();
          hud.damageFlash(atk && me && e.by !== e.id ? hitAngle(me.x, me.z, input.yaw, atk.x, atk.z) : undefined);
          sound.play('hurt');
        }
        break;
      }
      case 'kill': {
        // 같은 스냅숏에서 뒤이어 오는 helmet 벗기 사건이 지우기 전에 (G2c-2b)
        if (g.helmets.has(e.victim)) world?.popHelmet(e.victim, g.helmets.get(e.victim) ?? null);
        // 처치 때는 무기 전체 이름 (병맛 장비 특성, RC-064)
        const base = weaponName(e.weapon);
        const weapon = base && e.trait ? traitDisplayName(DATA.gear, e.trait, base) : base;
        const leave = e.weapon === LEAVE_WEAPON;
        hud.addKill({
          killer: e.killer && !leave ? feedName(e.killer) : null,
          victim: feedName(e.victim),
          weaponId: leave ? LEAVE_WEAPON : e.killer || e.weapon === 'barrel' || vehKindOf(e.weapon ?? undefined) ? e.weapon : null,
          weaponName: leave ? '나감' : e.killer || e.weapon === 'barrel' || vehKindOf(e.weapon ?? undefined) ? (weapon ?? '') : '자기장',
          head: e.head === true,
          mine: e.killer === g.you && e.victim !== g.you ? 'kill' : e.victim === g.you ? 'death' : null,
        });
        if (e.killer === g.you && e.victim !== g.you) {
          hud.hitMarker('kill');
          sound.play('kill');
          // 처치 알림 (연속 처치는 STREAK_WINDOW 초 안)
          const now = performance.now() / 1000;
          streak = { n: now - streak.at < STREAK_WINDOW ? streak.n + 1 : 1, at: now };
          hud.killBanner(weapon || '맨손', g.roster.get(e.victim)?.name ?? '?', streak.n);
        }
        // 꽝 무기로 처치하면 특별 문구 (§8.4)
        if (e.killer === g.you && e.victim !== g.you && e.trait && DATA.gear.traits[e.trait]?.rarity === 'dud') showToast(`꽝! ${weapon} 으로 처치했어요 — 이게 되네?!`);
        knockFor(g, e.victim, e.killer, e.weapon);
        if (e.victim === g.you) g.spectate = e.killer;
        break;
      }
      case 'jump':
        if (e.id === g.you) sound.play('jump');
        break;
      case 'land': {
        if (e.id === g.you) sound.play('land');
        const ps = DATA.match.player.landProtectSec ?? 0;
        if (ps > 0) shielded.set(e.id, performance.now() + ps * 1000);
        if (ps > 0 && e.id === g.you) hud.showNotice(`<i class="zone">착지 보호 ${ps}초 — 쏘거나 휘두르면 풀립니다</i>`);
        // 착지 먼지·자세 (RC-034): 땅 종류별 먼지 색
        const lp = e.id === g.you && g.body ? g.body : lastInterp.get(e.id);
        if (lp) getWorld().landed(e.id, DUST_COLOR[surfaceAt(g.map, lp.x, lp.z, lp.alt)], e.id === g.you);
        break;
      }
      case 'pickup':
        if (e.id === g.you) sound.play('pickup');
        break;
      case 'helmet':
        if (e.on) g.helmets.set(e.id, e.t ?? null);
        else g.helmets.delete(e.id);
        break;
      case 'drop':
        if (e.id === g.you) sound.play('drop');
        break;
      case 'reload':
        if (e.id === g.you) sound.play('reload');
        break;
      case 'heal':
        if (e.id === g.you) sound.play('heal');
        break;
      case 'vehEnter':
      case 'vehExit': {
        const sp = g.snaps.at(-1)?.players.get(e.id);
        sound.play('mount', e.id === g.you ? 0 : sp ? soundAt(sp.x, sp.z, sp.alt + 0.5) : 60);
        break;
      }
      case 'vehHit': {
        const v = ps.vehicles.get(e.veh);
        if (v) sound.play('clang', soundAt(v.x, v.z, v.y + 0.6), 0.5);
        if (e.by === g.you) hud.hitMarker('limb');
        break;
      }
      case 'barrelHit': {
        // 가스통에 총알이 맞음: 쇳소리 + 내가 맞혔으면 명중 표시
        const b = g.barrels[e.id];
        if (b) sound.play('clang', soundAt(b.x, b.z, b.y + 0.5), 0.5);
        if (e.by === g.you) hud.hitMarker('limb');
        break;
      }
      case 'barrelBoom': {
        // 가스통 폭발: 지도에서 빼서 몸 충돌 예측을 서버와 맞추고, 통을 숨기고 펑
        const b = g.barrels[e.id];
        if (b) removeBarrel(g.map, b);
        world?.barrels.hide(e.id);
        lastBoom = { x: e.x, z: e.z, at: performance.now() };
        world?.explode(e.x, e.y, e.z);
        sound.play('boom', soundAt(e.x, e.z, e.y));
        break;
      }
      case 'vehBoom':
        world?.explode(e.x, e.y, e.z);
        lastBoom = { x: e.x, z: e.z, at: performance.now() };
        world?.vehicles.wreck(e.veh, e.x, e.y, e.z);
        sound.play('boom', soundAt(e.x, e.z, e.y + 0.5));
        break;
      case 'ufo':
        // UFO 보급상자 (RC-072): 안내 + 지도 표시, 위치는 시각으로 계산
        g.ufos.push({ ...e.ufo });
        world?.ufos.add(e.ufo);
        hud.showNotice('<i class="ufo">🛸 외계인이 보급품을 보냅니다</i>');
        break;
      case 'zone':
        if (e.stage === 'shrink') {
          hud.showNotice('<i class="zone">자기장이 줄어듭니다!</i>');
          sound.play('warn');
        } else if (e.stage === 'wait') hud.showNotice('<i class="zone">새 안전 구역이 표시되었습니다</i>');
        break;
      case 'end':
        break;
    }
  }

  // 내 상태 보정
  if (g.you !== null && s.me) {
    g.me = s.me;
    const sp = ps.players.get(g.you);
    if (sp) {
      const life = LIFE_CODES[sp.life] ?? 'dead';
      const prev = g.body;
      const body: Body = { life, x: sp.x, z: sp.z, alt: sp.alt, vy: s.me.vy };
      // 신발 상태 (RC-065): 폭주 남은 시간·재충전·미끄러지는 속도도 서버 값에서 다시 예측
      if (s.me.burst) [body.burstLeft, body.burstCd] = s.me.burst;
      if (s.me.mv) [body.mvx, body.mvz] = s.me.mv;
      if (s.me.kv) [body.kvx, body.kvz] = s.me.kv; // 폭발에 날아가는 중 (S3)
      g.pending = g.pending.filter((p) => p.seq > s.me!.ack);
      // 스스로 쓰러지기 (RC-146): 서버 타이머에서 확인 안 된 입력을 같은 규칙으로 다시 돌림
      {
        const fs: FlopState = s.me.flop ? { left: s.me.flop[0], ready: s.me.flop[1] } : { left: 0, ready: 0 };
        for (const p of g.pending) flopTick(fs, p.flopKey === true, p.flopOk === true, DATA.match.player.flop, 1 / DATA.match.tickRate);
        myFlop.left = fs.left;
        myFlop.ready = fs.ready;
      }
      // 자세 보정 (RC-054): 확인 안 된 입력이 없으면 서버 자세, 있으면 그 마지막 예측 자세
      myPose = g.pending.at(-1)?.pose ?? s.me.pose ?? 0;
      // 차 (RC-085): 운전자는 서버의 차 상태에서 확인 안 된 입력을 다시 몰아 본다(stepVehicle), 동승자는 서버 자리 그대로
      const mv = s.me.veh;
      const vk = mv ? vehKindOf(ps.vehicles.get(mv[0])?.kind) : undefined;
      g.ride = mv && vk ? { id: mv[0], seat: mv[1] } : null;
      if (mv && vk) {
        myPose = vk.seatsAt[mv[1]]?.pose ?? 0;
        if (mv[1] === 0) {
          const drv: VehicleBody = { x: mv[2], z: mv[3], y: mv[4], yaw: mv[5], speed: mv[6], ...(vk.rocket ? { fuel: mv[7] } : {}) };
          for (const p of g.pending) stepVehicle(drv, p.mx, p.mz, g.map, vk, 1 / DATA.match.tickRate);
          // 직전 틱 상태도 같이 옮겨 틱 사이 보간이 튀지 않게
          if (g.drive && g.prevDrive) {
            g.prevDrive.x += drv.x - g.drive.x;
            g.prevDrive.z += drv.z - g.drive.z;
            g.prevDrive.y += drv.y - g.drive.y;
            g.prevDrive.yaw += wrapAngle(drv.yaw - g.drive.yaw);
          } else g.prevDrive = null;
          g.drive = drv;
          const q = seatPos(drv, vk, 0);
          body.x = q.x;
          body.z = q.z;
          body.alt = q.alt;
        } else {
          g.drive = null;
          g.prevDrive = null;
          // 동승자: 입력 틱(sendInput)과 같은 시점 — 보간된 차의 자리 (서버 최신 자리를 쓰면 두 시점을 오가며 흔들림)
          const v = lastVeh.get(mv[0]) ?? ps.vehicles.get(mv[0]);
          if (v) {
            const q = seatPos(v, vk, mv[1]);
            body.x = q.x;
            body.z = q.z;
            body.alt = q.alt;
          }
        }
        body.vy = 0;
      } else {
        g.drive = null;
        g.prevDrive = null;
        if (life === 'ground' || life === 'air') {
          for (const p of g.pending) stepBody(body, p, g.map, DATA.match.player, 1 / DATA.match.tickRate);
        }
      }
      // 작은 오차는 화면에서 부드럽게 흡수 (동승자는 보정할 예측이 없음 — 건너뜀)
      const passenger = !!mv && mv[1] !== 0;
      if (prev && prev.life === body.life && !passenger) {
        const ex = prev.x - body.x;
        const ez = prev.z - body.z;
        if (ex * ex + ez * ez < 4) {
          g.smoothX += ex;
          g.smoothZ += ez;
        }
      }
      // 보정으로 옮겨진 만큼 직전 위치도 옮겨 틱 사이 보간이 튀지 않게 (가로 오차는 위 smooth 가 흡수)
      if (passenger) {
        // 직전 위치는 그대로 (틱 사이 보간이 이어지게)
      } else if (prev && g.prevPos && prev.life === body.life) {
        g.prevPos.x += body.x - prev.x;
        g.prevPos.z += body.z - prev.z;
        g.prevPos.alt += body.alt - prev.alt;
      } else g.prevPos = null;
      g.body = body;
      if (life === 'dead' && !g.deathShown && !g.ended) {
        g.deathShown = true;
        showDeath();
      }
    }
  }
}

net.onMessage = (msg) => {
  if (screen === 'loading' && held.take(msg)) return;
  switch (msg.t) {
    case 'welcome':
      myClientId = msg.id;
      break;
    case 'ping':
      net.send({ t: 'pong', n: msg.n }); // 바로 답 (서버가 왕복 지연을 잼, RC-059)
      pingMs = msg.rtt;
      if (world) world.perf.ping = pingMs;
      break;
    case 'error':
      showTitle(msg.message);
      break;
    case 'lobby':
      lobby = msg;
      if (screen === 'game' && game?.ended && !msg.matchRunning) {
        game = null;
        showLobby();
      } else renderLobby();
      break;
    case 'start':
      queueStart(msg);
      break;
    case 'notice':
      showToast(msg.message);
      break;
    case 'roster':
      // 늦게 온 사람이 수송기의 봇 자리를 이어받음 (RC-066): 이름표·처치 알림 이름·스킨을 고친다
      if (game) {
        game.roster.set(msg.entry.id, msg.entry);
        world?.replacePlayer(msg.entry);
      }
      break;
    case 'snap':
      handleSnap(msg);
      break;
    case 'end':
      showResults(msg.winner, msg.results, msg.reason);
      break;
    case 'reward': {
      patchProfile({ coins: msg.total });
      const parts = [`참가 +${msg.participation}`, ...(msg.kills ? [`처치 +${msg.kills}`] : []), ...(msg.placement ? [`순위 보너스 +${msg.placement}`] : [])].join(' · ');
      const cur = DATA.economy.currency.name;
      const text =
        msg.coins > 0
          ? `${coinText(msg.coins)} ${cur} 획득! (${parts}) — 보유 ${coinText(msg.total)}`
          : `이번 판은 ${cur} 보상이 없습니다 — 경기 시작부터 ${DATA.economy.rewards.minSurviveSec}초 이상 버텨야 받아요`;
      const results = overlay.querySelector('.panel.results');
      if (results && overlay.hidden !== true) {
        const p = document.createElement('p');
        p.className = 'reward';
        p.textContent = text;
        results.querySelector('table')?.before(p);
      } else showToast(text);
      break;
    }
    case 'gear': {
      // 줍기 카드 (F 단계 §8.2): 화면 위 가운데 2초. 꽝은 '뿌우', 희귀는 반짝 소리
      const d = DATA;
      const base =
        msg.kind === 'weapon' ? d.items.weapons[msg.ref]?.name : msg.kind === 'melee' ? d.items.melee[msg.ref]?.name : msg.kind === 'armor' ? d.items.armor[msg.ref]?.name
          : msg.kind === 'helmet' ? d.gear.helmets[msg.ref]?.name : msg.kind === 'shoes' ? d.gear.shoes[msg.ref]?.name : msg.kind === 'heal' ? d.items.heals[msg.ref]?.name : d.items.ammo[msg.ref as 'light']?.name;
      const rar = pickupCard?.show(msg.trait, base ?? msg.ref);
      if (rar === 'dud') sound.play('dud');
      else if (rar === 'rare' || rar === 'alien') sound.play('rare');
      break;
    }
  }
};

/** 화면 위쪽에 잠깐 뜨는 알림 */
function showToast(text: string): void {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.body.appendChild(el);
  const life = screen === 'game' ? 2600 : 4000; // 경기 중엔 짧게 (RC-123 — 화면 위를 오래 가림)
  setTimeout(() => el.classList.add('out'), life);
  setTimeout(() => el.remove(), life + 600);
}
net.onClose = () => {
  game = null;
  showTitle('서버와 연결이 끊어졌습니다.');
};

input.onKey((code) => {
  if (screen !== 'game' || !game) return;
  // 가방 (F 단계): 살아서 땅에 있을 때만. 열려 있으면 Esc 는 가방만 닫는다
  if (bag && (code === cameraSettings.bagKey || code === BAG_TOGGLE)) {
    if (bag.open || game.body?.life === 'ground') bag.toggle();
    return;
  }
  if (code === 'Escape' && bag?.open) {
    bag.setOpen(false);
    return;
  }
  // 메뉴가 열려 있으면 Esc 는 '계속하기' (RC-122)
  if (code === 'Escape' && leaveConfirmOpen) {
    document.getElementById('leave-no')?.click();
    return;
  }
  if (code === 'Escape') openLeaveConfirm();
  if (code === 'KeyM') hud.toggleBigMap();
  if (world && (code === cameraSettings.shoulderKey || code === cameraSettings.shoulderRightKey || code === SHOULDER_TOGGLE)) {
    const changed = code === SHOULDER_TOGGLE ? (world.toggleShoulder(), true) : world.setShoulder(code === cameraSettings.shoulderKey);
    if (changed) hud.showNotice(`${world.shoulderIsLeft ? '왼쪽' : '오른쪽'} 어깨 시점`);
  }
  if (code === 'KeyV') {
    viewMode = viewMode === 'first' ? 'third' : 'first';
    localStorage.setItem(VIEW_KEY, viewMode);
    hud.showNotice(`${viewMode === 'first' ? '1인칭' : '3인칭'} 시점`);
  }
  const meDead = game.you === null || game.body?.life === 'dead';
  if (code === 'Space' && meDead) cycleSpectate();
});

// ---------- 나가기 ----------

let leaveConfirmOpen = false;

/** 서버에 나가기를 알리고 대기실로. 살아 있었다면 서버가 탈락 처리한다 */
function leaveGame(): void {
  sound.play('click');
  // 서버의 새 대기실 소식 전까지 캐시엔 내가 경기 중(alive)으로 남아 있다 — 바로 누른 준비가 즉시 풀리지 않게 (RC-121)
  const meL = lobby?.players.find((p) => p.id === myClientId);
  if (meL && (meL.state === 'alive' || meL.state === 'dead')) meL.state = 'waiting';
  leaveConfirmOpen = false;
  net.send({ t: 'leave' });
  game = null;
  hud.setLeaveButton(false);
  hud.setLockHint(false);
  if (document.pointerLockElement) document.exitPointerLock();
  showLobby();
}

/** 방에서 나가 메인 화면으로 (RC-102): 결과 화면·대기실의 '나가기'. 회원은 상점이 있는 메인, 게스트는 첫 화면.
 *  연결을 닫으면 서버는 접속 끊김으로 처리한다(경기 중이면 봇이 이어받음 — 결과 화면에선 이미 끝난 경기) */
function exitToMenu(): void {
  sound.play('click');
  hideLandingKeys();
  leaveConfirmOpen = false;
  net.close();
  game = null;
  lobby = null; // 다시 접속했을 때 예전 방 정보가 잠깐 보이지 않게
  bag?.setOpen(false); // 가방은 body 에 붙어 있어 첫 화면 위에 남는다
  hud.setLeaveButton(false);
  hud.setLockHint(false);
  if (document.pointerLockElement) document.exitPointerLock();
  showTitle();
}

function openLeaveConfirm(): void {
  const g = game;
  if (!g || g.ended || leaveConfirmOpen) return;
  // 메뉴 (RC-122): 살아 있든 관전 중(탈락·관전자)이든 같은 메뉴 — 예전엔 관전 중 Esc 가 바로 대기실로 나갔다.
  // 온라인 경기라 멈추지 않는다는 것을 알린다
  const alive = g.you !== null && g.body?.life !== 'dead';
  leaveConfirmOpen = true;
  if (document.pointerLockElement) document.exitPointerLock();
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="panel game-menu">
      <h2>${alive ? '메뉴' : '메뉴 · 관전 중'}</h2>
      <p class="sub">${alive ? '경기는 멈추지 않고 계속 진행됩니다 · 나가면 탈락 처리되고 대기실로 돌아갑니다' : '경기는 계속 진행됩니다 · 나가면 대기실로 돌아갑니다'}</p>
      <div class="row">
        <button id="leave-no" class="primary">${alive ? '계속하기' : '계속 관전'}</button>
        <button id="leave-yes" class="primary danger">${alive ? '나가기' : '대기실로 나가기'}</button>
      </div>
      <div class="settings-box">${settingsTabsHtml({ sensKind: isTouch ? 'touch' : 'mouse', cards: false })}</div>
    </div>`;
  bindSettingsTabs(overlay);
  $('leave-yes').onclick = () => leaveGame();
  $('leave-no').onclick = () => {
    leaveConfirmOpen = false;
    if (game && !game.ended && game.deathShown) showDeath(); // 탈락 화면으로 돌아감
    else if (game && !game.ended) {
      // 아직 준비 중(RC-119)이면 준비 화면으로 돌아감 — 그리지 않는 동안 멈춘 화면이 보이지 않게
      overlay.hidden = game.warming === false;
      overlay.innerHTML = game.warming === false ? '' : MATCH_LOADING_HTML;
    }
  };
}

$('leave-btn').onclick = () => openLeaveConfirm();

// 경기 화면 전체 화면 버튼 (RC-061): 전체 화면이 아닐 때만 '게임 나가기' 오른쪽에 (휴대폰은 위 버튼 줄의 '전체 화면')
const fsBtn = $('fs-btn') as HTMLButtonElement;
fsBtn.onclick = (e) => {
  e.stopPropagation();
  toggleFullscreen();
};
function syncFsBtn(): void {
  fsBtn.classList.toggle('on', isFullscreen());
  document.body.classList.toggle('is-fs', isFullscreen()); // 휴대폰 위 줄 '전체 화면' 버튼도 숨김
}
onFullscreenChange(syncFsBtn);

function cycleSpectate(): void {
  const g = game;
  const s = g?.snaps.at(-1);
  if (!g || !s) return;
  const alive = [...s.players.values()].filter((p) => p.life !== 3).map((p) => p.id);
  if (alive.length === 0) return;
  const i = g.spectate === null ? -1 : alive.indexOf(g.spectate);
  g.spectate = alive[(i + 1) % alive.length]!;
}

// ---------- 매 프레임 ----------

/**
 * 3인칭 조준: 화면 가운데(조준점)가 가리키는 지점을 찾아, 내 눈에서 그 지점으로 향하는 각을 서버에 보낸다.
 * 카메라가 어깨 너머라 카메라 방향을 그대로 쓰면 가까운 적을 빗맞힌다.
 */
const aimDir = new THREE.Vector3();
/**
 * 3인칭 조준 보정 (RC-016, RC-026 다듬음): 카메라 중앙 광선이 처음 맞는 지점(지형·장애물·다른 플레이어)을 구하고,
 * **눈 위치**(서버가 총을 쏘는 원점)에서 그 지점으로 가는 yaw·pitch 를 서버에 보낸다 → 어깨 오프셋이 있어도 조준점 = 탄착.
 * 메시지 형식(yaw·pitch 두 숫자)과 서버 판정은 그대로다.
 * 눈과 그 지점 사이가 막혀 있으면(카메라는 모서리 너머를 보지만 몸은 벽 뒤) 조준점을 빨갛게 → 실제로는 벽에 맞는다.
 */
function crosshairAim(g: GameState, w: World, view: { x: number; z: number; alt: number }): { yaw: number; pitch: number } {
  const cam = w.camera.position;
  w.camera.getWorldDirection(aimDir);
  const pl = DATA.match.player;
  let t = raycast(g.map, cam.x, cam.y, cam.z, aimDir.x, aimDir.y, aimDir.z, 400);
  // 사람은 서버와 같은 부위 캡슐로 (RC-056) — 팔·다리 사이 빈 곳을 겨누면 그 뒤의 벽이 조준점
  const hb = hitboxConfig(pl);
  for (const p of lastInterp.values()) {
    if (p.id === g.you || p.life !== 2) continue;
    const tc = rayBody(cam.x, cam.y, cam.z, aimDir.x, aimDir.y, aimDir.z, bodyCapsules(AIM_CAPS, p.x, p.z, p.alt, p.yaw, p.pitch, p.pose, HELD[p.weapon]?.kind === 'gun' ? gunShape(((p.fx ?? 0) & AIM_BIT) !== 0, p.pose) : 'other', hb)).t;
    if (tc < t) t = tc;
  }
  // 카메라 바로 앞이 막혀 있으면(벽에 붙음) 광선 위 몇 m 앞을 목표로
  if (t < CAMERA.nearAimFallback) t = CAMERA.nearAimPoint;
  // 총알은 서버처럼 내 자세 눈높이에서 나간다 (RC-054) — 서 있는 눈높이로 재면 앉거나 엎드렸을 때 조준점보다 아래에 맞음
  const eye = { x: view.x, y: view.alt + poseDims(pl, myPose).eye, z: view.z };
  const hit = { x: cam.x + aimDir.x * t, y: cam.y + aimDir.y * t, z: cam.z + aimDir.z * t };
  if (Math.hypot(hit.x - eye.x, hit.z - eye.z) < CAMERA.nearAimFallback) {
    setCrosshairBlocked(false);
    return { yaw: input.yaw, pitch: input.pitch };
  }
  // 막힘 검사: 맞은 면 바로 앞(카메라 쪽 10cm)까지 눈에서 보이는가
  const back = Math.min(0.1, t * 0.5);
  setCrosshairBlocked(!hasLineOfSight(g.map, eye.x, eye.y, eye.z, hit.x - aimDir.x * back, hit.y - aimDir.y * back, hit.z - aimDir.z * back));
  const a = aimAt(eye, hit);
  const lim = MAX_PITCH - 0.01;
  return { yaw: a.yaw, pitch: Math.max(-lim, Math.min(lim, a.pitch)) };
}

/**
 * 조준 보조 (RC-114): 총을 들고 땅 위에 살아 있을 때, 조준점 근처의 보이는 적(봇·사람) 몸통 쪽으로 input.yaw·pitch 를 끌고
 * 몸 위면 시점 회전 감속 값을 돌려준다(1 = 그대로). 적 위치는 화면에 그린 보간 위치(lastInterp) — 서버 지연 보정 판정과 같은 시점.
 * 보내는 각만 바뀌므로 서버 판정·봇은 그대로다.
 */
const aimCands: AimCandidate[] = [];
function applyAimAssist(g: GameState, w: World, dt: number): number {
  const cfg = aimAssistCfg;
  const personal = aimAssistSetting();
  const me = g.me;
  const b = g.body;
  // Esc 메뉴·가방이 열려 있으면 손대지 않았는데 시점이 끌리지 않게 (독립 검증 지적)
  if (!cfg?.enabled || personal <= 0 || !me || !b || b.life !== 'ground' || g.ended || leaveConfirmOpen || bag?.open) return 1;
  const gun = me.slot < 2 ? me.weapons[me.slot] : null;
  if (!gun) return 1;
  if (g.ride && (g.ride.seat === 0 || !DATA.match.vehicles?.passengerGuns.includes(gun.id))) return 1;
  const pl = DATA.match.player;
  aimCands.length = 0;
  for (const p of lastInterp.values()) {
    if (p.id === g.you || p.life !== 2) continue;
    aimCands.push({ id: p.id, x: p.x, y: p.alt + torsoAimY(p.pose, poseDims(pl, p.pose).height * 0.6), z: p.z });
  }
  if (aimCands.length === 0) return 1;
  const cam = w.camera.position;
  const eye = { x: b.x, y: b.alt + poseDims(pl, myPose).eye, z: b.z };
  const pick = pickAimTarget(cfg, cam, input.yaw, input.pitch, aimCands, (c) => hasLineOfSight(g.map, eye.x, eye.y, eye.z, c.x, c.y, c.z) && hasLineOfSight(g.map, cam.x, cam.y, cam.z, c.x, c.y, c.z));
  const strength = personal * (myAds ? cfg.adsMul : 1) * (isTouch ? cfg.mobileMul : 1);
  const r = aimAssistStep(cfg, pick, input.yaw, input.pitch, strength, Math.min(dt, 0.1));
  input.yaw = r.yaw;
  const lim = MAX_PITCH - 0.01;
  input.pitch = Math.max(-lim, Math.min(lim, r.pitch));
  return r.lookMul;
}

// 조준점 모양·색 (RC-060): 처음과 설정이 바뀔 때마다 다시 그림
applyCrosshair(document.getElementById('crosshair'));
onCrosshairChange(() => applyCrosshair(document.getElementById('crosshair')));
let crosshairBlocked = false;
/** 낙하 중 조준점 숨김 (RC-150) */
let crosshairHidden = false;
function setCrosshairBlocked(v: boolean): void {
  if (v === crosshairBlocked) return;
  crosshairBlocked = v;
  document.getElementById('crosshair')?.classList.toggle('blocked', v);
}

/** 지금 보낸 사격 방식 (RC-103): 0 그냥 · 1 견착 · 2 조준 — 카메라(조준 = 1인칭 가늠쇠)가 쓴다 */
let myAds = 0;

/** 지금 누르면 총알이 나가나 (빈 탄창·장전·회복 중이면 총을 내밀지 않게, RC-167) */
function canShoot(g: GameState): boolean {
  const me = g.me;
  const w = me && me.slot < 2 ? me.weapons[me.slot] : null;
  return !!w && w.mag > 0 && me!.reload <= 0 && (me!.heal ?? 0) <= 0;
}

function sendInput(g: GameState): void {
  const dt = 1 / DATA.match.tickRate;
  const { mx, mz } = input.move();
  const act = input.takeActions();
  const seq = ++g.seq;
  const aim = g.aim ?? { yaw: input.yaw, pitch: input.pitch };
  const b = g.body;
  // 스스로 쓰러지기 (RC-146): 서버 stepFlop 과 같은 flopTick — 누워 있으면 엎드림 자세·이동 0·점프 없음
  const flopKey = act.includes('flop');
  const flopOk = flopOn(DATA.match) && !g.ride && b?.life === 'ground';
  const wasFlop = myFlop.left > 0;
  const fr = flopTick(myFlop, flopKey, flopOk, DATA.match.player.flop, dt);
  if (fr.stood) myPose = 0;
  if (fr.started) sound.play('thud'); // 풀썩 (RC-148)
  // 차에 탔으면 (RC-085): 자세는 자리 자세, 걷기 예측 대신 차 예측(운전) 또는 보간된 차의 자리(동승)
  if (g.ride && b?.life === 'ground') {
    const ride = g.ride;
    const vk = vehKindOf(g.snaps.at(-1)?.vehicles.get(ride.id)?.kind);
    input.pose = 0;
    // 차에선 사격 방식 없음 (RC-103 — 서버도 0). 조준 중 타면 끈다
    input.cancelAds();
    myAds = 0;
    touch?.syncAim();
    const pose = vk?.seatsAt[ride.seat]?.pose ?? 0;
    myPose = pose;
    net.send({ t: 'input', seq, mx, mz, yaw: aim.yaw, pitch: aim.pitch, fire: input.fire, sprint: false, ...(act.length ? { act } : {}), ...(g.snaps.length ? { vt: Math.round(renderTime(g) * 1000) / 1000 } : {}) });
    g.prevPos = { x: b.x, z: b.z, alt: b.alt };
    if (vk && ride.seat === 0 && g.drive) {
      g.prevDrive = { ...g.drive };
      const r = stepVehicle(g.drive, mx, mz, g.map, vk, dt);
      g.thrusting = r.thrust;
      if (r.crash > vk.crashMinSpeed) {
        sound.play('crash');
        world?.kick();
      }
      const q = seatPos(g.drive, vk, 0);
      b.x = q.x;
      b.z = q.z;
      b.alt = q.alt;
    } else if (vk) {
      const v = lastVeh.get(ride.id);
      if (v) {
        const q = seatPos(v, vk, ride.seat);
        b.x = q.x;
        b.z = q.z;
        b.alt = q.alt;
      }
    }
    b.vy = 0;
    g.pending.push({ seq, mx, mz, sprint: false, healing: false, jump: false, pose, yaw: aim.yaw, picking: false, ...(flopKey ? { flopKey } : {}), ...(flopOk ? { flopOk } : {}) });
    if (g.pending.length > 120) g.pending.shift();
    return;
  }
  // 자세 (RC-054): 서버와 같은 규칙(resolvePose)으로 미리 정해 예측에 쓴다. 달리기 = 일어서기
  const postures = posturesOn(DATA.match);
  // 달리기·기능 꺼짐·땅이 아님(수송기·강하·사망) → 원하는 자세도 지운다 (다음 착지·다음 경기로 남지 않게)
  if (input.sprint || !postures || b?.life !== 'ground') input.pose = 0;
  // 사격 방식 (RC-103): 총을 들고 땅에서 걸을 때만. 조준은 달리기·장전·무기 바꾸기에서 꺼진다
  {
    const me0 = g.me;
    const gunHeld = !!me0 && me0.slot < 2 && !!me0.weapons[me0.slot];
    if (!gunHeld || b?.life !== 'ground' || input.sprint || act.some((a) => a === 'reload' || a === 'slot1' || a === 'slot2' || a === 'slot3')) input.cancelAds();
    myAds = gunHeld && b?.life === 'ground' ? input.aimMode : 0;
    touch?.syncAim();
  }
  const am = aimModeMods(DATA.match.player, myAds);
  const jumpKey = act.includes('jump');
  const onGround = b?.life === 'ground' && (b.vy ?? 0) === 0;
  const pose = fr.flopping ? 2 : resolvePose(myPose, input.pose, { enabled: postures, onGround, sprint: input.sprint, jump: jumpKey });
  const jump = jumpKey && pose === 0 && myPose === 0 && !fr.flopping && !wasFlop;
  myPose = pose;
  net.send({ t: 'input', seq, mx, mz, yaw: aim.yaw, pitch: aim.pitch, fire: input.fire, sprint: input.sprint, ...(act.length ? { act } : {}), ...(input.pose ? { pose: input.pose } : {}), ...(myAds ? { ads: myAds } : {}), ...(g.snaps.length ? { vt: Math.round(renderTime(g) * 1000) / 1000 } : {}) });
  if (act.includes('attack') && !g.ride && !fr.flopping) predictSwing(g); // 누워 있으면 서버도 안 휘두름 (RC-147)
  if (b && (b.life === 'ground' || b.life === 'air')) {
    // 들고 있는 총·헬멧·조끼·신발의 이동 효과 — 서버 playerMoveMods 와 같은 moveMods (RC-064·065)
    const me = g.me;
    const held = me && me.slot !== 2 ? me.weapons[me.slot] : null;
    // 카페인 버프·반동 (E 단계): 서버 healMoveMul 과 같은 규칙
    const buffMul = me?.buff ? (me.buff[1] > 0 ? me.buff[0] : me.buff[3] > 0 ? me.buff[2] : 1) : 1;
    const mods = moveMods(DATA.gear, { heldTrait: held?.trait, helmetTrait: me?.helmetTrait, armorTrait: me?.armorTrait, shoesTrait: me?.shoesTrait, shoeRoll: me?.shoeRoll, ...(buffMul !== 1 ? { buffMul } : {}) });
    const speedMul = mods.speedMul * am.speedMul; // 견착·조준 느림 (RC-103, 서버와 같은 aimModeMods)
    const p: Pending = {
      seq, mx: fr.flopping ? 0 : mx, mz: fr.flopping ? 0 : mz, sprint: input.sprint && am.canSprint && !fr.flopping, healing: (me?.heal ?? 0) > 0, jump, pose, yaw: aim.yaw, picking: (me?.pick ?? 0) > 0,
      ...(flopKey ? { flopKey } : {}),
      ...(flopOk ? { flopOk } : {}),
      ...(speedMul !== 1 ? { speedMul } : {}),
      ...(mods.jumpMul !== 1 ? { jumpMul: mods.jumpMul } : {}),
      ...(mods.burst ? { burst: mods.burst } : {}),
      ...(mods.slideRate > 0 ? { slideRate: mods.slideRate } : {}),
    };
    g.prevPos = { x: b.x, z: b.z, alt: b.alt };
    stepBody(b, p, g.map, DATA.match.player, dt);
    g.pending.push(p);
    if (g.pending.length > 120) g.pending.shift();
  }
}

/** 보간 시점의 다른 플레이어 상태 */
function interpolated(g: GameState): Map<number, Omit<RenderPlayer, 'color'> & { hp: number }> {
  const rt = renderTime(g);
  const snaps = g.snaps;
  let a = snaps[0];
  let b = snaps[0];
  for (let i = snaps.length - 1; i >= 0; i--) {
    if (snaps[i]!.time <= rt) {
      a = snaps[i];
      b = snaps[i + 1] ?? snaps[i];
      break;
    }
  }
  if (!a || !b) return new Map();
  const k = b.time > a.time ? Math.min(1, Math.max(0, (rt - a.time) / (b.time - a.time))) : 0;
  // 수송기도 보간 (RC-029: 15Hz 스냅숏 그대로 쓰면 비행기·카메라가 끊겨 보였다)
  lastPlane = { x: a.plane.x + (b.plane.x - a.plane.x) * k, z: a.plane.z + (b.plane.z - a.plane.z) * k, t: b.plane.t };
  const veh = new Map<number, VehSnap>();
  for (const [id, vb] of b.vehicles) {
    const va = a.vehicles.get(id) ?? vb;
    veh.set(id, { ...vb, x: va.x + (vb.x - va.x) * k, z: va.z + (vb.z - va.z) * k, y: va.y + (vb.y - va.y) * k, yaw: va.yaw + wrapAngle(vb.yaw - va.yaw) * k, speed: va.speed + (vb.speed - va.speed) * k });
  }
  lastVeh = veh;
  const out = new Map<number, Omit<RenderPlayer, 'color'> & { hp: number }>();
  for (const [id, pb] of b.players) {
    const pa = a.players.get(id) ?? pb;
    let dy = pb.yaw - pa.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    out.set(id, { ...pb, x: pa.x + (pb.x - pa.x) * k, z: pa.z + (pb.z - pa.z) * k, alt: pa.alt + (pb.alt - pa.alt) * k, yaw: pa.yaw + dy * k, pitch: pa.pitch + (pb.pitch - pa.pitch) * k });
  }
  return out;
}

let lastPlane: { x: number; z: number; t: number } | null = null;
let lastInterp: Map<number, Omit<RenderPlayer, 'color'> & { hp: number }> = new Map();

function viewTarget(): { x: number; z: number; alt: number; yaw: number; life: number } | null {
  const g = game;
  if (!g) return null;
  const meAlive = g.you !== null && g.body && g.body.life !== 'dead';
  if (meAlive) {
    const b = g.body!;
    if (b.life === 'plane') {
      const s = g.snaps.at(-1);
      return { x: lastPlane?.x ?? s?.plane.x ?? 0, z: lastPlane?.z ?? s?.plane.z ?? 0, alt: DATA.match.plane.altitude, yaw: input.yaw, life: 0 };
    }
    // 동승자 (RC-086): 매 프레임 보간된 차의 자리 그대로 (입력 틱에 맞춰 옮기면 프레임마다 걸음이 고르지 않음)
    if (g.ride && g.ride.seat !== 0 && b.life === 'ground') {
      const v = lastVeh.get(g.ride.id);
      const vk = vehKindOf(v?.kind);
      if (v && vk) {
        const q = seatPos(v, vk, g.ride.seat);
        return { x: q.x, z: q.z, alt: q.alt, yaw: input.yaw, life: LIFE_CODES.indexOf('ground') };
      }
    }
    // 틱 사이 비율만큼 직전 위치 → 지금 위치로 (한 틱 = 33ms 늦게 보이는 대신 매 프레임 부드럽게)
    const pp = g.prevPos;
    const k = Math.min(1, g.acc * DATA.match.tickRate);
    const lx = pp ? pp.x + (b.x - pp.x) * k : b.x;
    const lz = pp ? pp.z + (b.z - pp.z) * k : b.z;
    const la = pp ? pp.alt + (b.alt - pp.alt) * k : b.alt;
    return { x: lx + g.smoothX, z: lz + g.smoothZ, alt: la, yaw: input.yaw, life: LIFE_CODES.indexOf(b.life) };
  }
  let target = g.spectate !== null ? lastInterp.get(g.spectate) : undefined;
  if (!target || target.life === 3) {
    const alive = [...lastInterp.values()].find((p) => p.life !== 3);
    if (alive) {
      g.spectate = alive.id;
      target = alive;
    }
  }
  if (!target) return null;
  if (target.life === 0) {
    const s = g.snaps.at(-1);
    return { x: lastPlane?.x ?? s?.plane.x ?? 0, z: lastPlane?.z ?? s?.plane.z ?? 0, alt: DATA.match.plane.altitude, yaw: target.yaw, life: 0 };
  }
  return target;
}

/** 발소리 (RC-031): 땅 위 사람이 걸음 간격(stepLength)만큼 갈 때마다, 땅 종류별 소리. 30m 안 가까운 6명까지 */
function playFootsteps(g: GameState, list: RenderPlayer[], dt: number): void {
  const me = viewTarget();
  if (!me || dt <= 0) return;
  const near = list
    .filter((p) => p.life === 2 && (p.x - me.x) ** 2 + (p.z - me.z) ** 2 < 30 * 30)
    .sort((a, b) => (a.x - me.x) ** 2 + (a.z - me.z) ** 2 - ((b.x - me.x) ** 2 + (b.z - me.z) ** 2))
    .slice(0, 6);
  const seen = new Set<number>();
  for (const p of near) {
    seen.add(p.id);
    const st = stepAcc.get(p.id) ?? { x: p.x, z: p.z, acc: 0 };
    const d = Math.hypot(p.x - st.x, p.z - st.z);
    st.x = p.x;
    st.z = p.z;
    if (d > 2) st.acc = 0; // 순간 이동·보정은 무시
    else st.acc += d;
    const speed = p.id === g.you ? myMoveSpeed : d / dt;
    const len = stepLength(Math.max(1, speed));
    if (st.acc >= len) {
      st.acc = 0;
      // 앉으면 작게, 엎드리면 거의 안 들린다 (RC-054)
      // 병맛 신발 (RC-065): 층간소음 슬리퍼는 거의 안 들리고 퇴근 5분 전은 크게, 내 헤드셋이면 남의 발소리를 더 멀리서
      const gearGain = p.fx && p.fx & 4 ? 0.1 : p.fx && p.fx & 8 ? 3 : 1;
      const gain = poseDims(DATA.match.player, p.pose).footstepMul * gearGain;
      const at = p.id === g.you ? 0 : soundAt(p.x, p.z, p.alt + 0.3);
      if (typeof at !== 'number') at.dist /= effectsOf(DATA.gear, g.me?.helmetTrait).hearMul;
      sound.play(`step-${surfaceAt(g.map, p.x, p.z, p.alt)}` as Sfx, at, gain);
    }
    stepAcc.set(p.id, st);
  }
  for (const id of stepAcc.keys()) if (!seen.has(id)) stepAcc.delete(id);
}

let benchLabel: HTMLElement | null = null;
let benchShown = false;
let playersMs = 0;
let renderMs = 0;
function frame(now: number): void {
  requestAnimationFrame(frame);
  const tFrame = performance.now();
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  const g = game;
  const w = world;
  if (touch) touch.setVisible(screen === 'game' && !!g && overlay.hidden === true);
  document.body.classList.toggle('in-game', screen === 'game'); // PC 도 (RC-123 경기 중 토스트 작게)
  if (screen !== 'game' || !g || !w) {
    sound.setLoop('engine', 0);
    sound.setLoop('wind', 0);
    sound.setLoop('ufo', 0);
    sound.setLoop('cart', 0);
    sound.setLoop('rocket', 0);
    return;
  }

  const tick = 1 / DATA.match.tickRate;
  g.acc += dt;
  updateInterp(dt);
  const benchYaw = bench?.yaw(input.yaw);
  if (benchYaw != null) {
    input.yaw = benchYaw;
    input.pitch = 0;
  }
  while (g.acc >= tick) {
    g.acc -= tick;
    if (g.you !== null && !g.ended && g.body?.life !== 'dead') sendInput(g);
  }
  const decay = Math.exp(-dt * 12);
  g.smoothX *= decay;
  g.smoothZ *= decay;

  lastInterp = interpolated(g);
  const latest = g.snaps.at(-1);
  const list: RenderPlayer[] = [];
  for (const p of lastInterp.values()) list.push({ ...p, color: g.roster.get(p.id)?.color ?? 0xffffff });
  const view = viewTarget();
  // 내 캐릭터는 예측 위치로 그린다
  if (g.you !== null && g.body && g.body.life !== 'plane' && g.body.life !== 'dead' && view) {
    const mine = list.find((p) => p.id === g.you);
    // 몸·머리·총은 실제로 총알이 나가는 방향(3인칭은 조준점 기준으로 다시 잰 각)을 바라본다
    const aim = g.aim ?? { yaw: input.yaw, pitch: input.pitch };
    if (mine) Object.assign(mine, { x: view.x, z: view.z, alt: view.alt, yaw: aim.yaw, pitch: aim.pitch, life: view.life, pose: myPose, fx: ((mine.fx ?? 0) & ~FLOP_BIT) | (myFlop.left > 0 ? FLOP_BIT : 0) | (myAds || (input.fire && canShoot(g)) ? AIM_BIT : 0) }); // 내 쓰러짐(RC-148)·총 내밀기(RC-167)는 누르는 즉시
  }
  // 착지 보호 표시 (RC-125): 연출 비트 16 → world 가 푸른 빛 알갱이
  if (shielded.size) {
    const nowMs = performance.now();
    for (const p of list) {
      const until = shielded.get(p.id);
      if (until === undefined) continue;
      if (until < nowMs || p.life === LIFE_CODES.indexOf('dead')) shielded.delete(p.id);
      else {
        p.fx = (p.fx ?? 0) | 16;
        p.shield = (until - nowMs) / ((DATA.match.player.landProtectSec || 5) * 1000);
      }
    }
  }
  // 차 (RC-085): 내가 모는 차는 예측 위치(틱 사이 보간 + 보정 흡수), 나머지는 보간. 탄 사람은 자리 표시
  const vlist: VehSnap[] = [];
  let myCart: VehSnap | null = null;
  for (const v of lastVeh.values()) {
    if (g.drive && g.ride?.seat === 0 && g.ride.id === v.id) {
      const pd = g.prevDrive ?? g.drive;
      const k = Math.min(1, g.acc * DATA.match.tickRate);
      myCart = { ...v, x: pd.x + (g.drive.x - pd.x) * k + g.smoothX, z: pd.z + (g.drive.z - pd.z) * k + g.smoothZ, y: pd.y + (g.drive.y - pd.y) * k, yaw: pd.yaw + wrapAngle(g.drive.yaw - pd.yaw) * k, speed: g.drive.speed, fuel: g.drive.fuel ?? 0, thrust: g.thrusting };
      vlist.push(myCart);
    } else vlist.push(v);
  }
  for (const v of vlist) {
    v.seats.forEach((pid, seat) => {
      if (!pid) return;
      const rp = list.find((p) => p.id === pid);
      if (!rp) return;
      const vk = vehKindOf(v.kind);
      rp.ride = seat !== 0 ? 2 : vk?.rocket ? 3 : 1;
      if (seat === 0) rp.yaw = v.yaw; // 운전자 몸은 차 방향
      if (v === myCart) {
        const q = seatPos(v, vehKindOf(v.kind)!, seat);
        Object.assign(rp, { x: q.x, z: q.z, alt: q.alt });
      }
    });
  }
  w.rideDist = g.ride ? RIDE_CAM_DIST : 0;
  playFootsteps(g, list.filter((p) => p.ride !== 2), dt);
  const meAliveNow = g.you !== null && !!g.body && g.body.life !== 'dead';
  // 조준(RC-103)은 3인칭에서도 1인칭 가늠쇠 화면으로
  const firstPerson = (viewMode === 'first' || myAds === AIM_ADS) && meAliveNow && g.body!.life === 'ground';
  if (view && meAliveNow) {
    const d = lastMyPos ? Math.hypot(view.x - lastMyPos.x, view.z - lastMyPos.z) : 0;
    myMoveSpeed += (Math.min(12, dt > 0 ? d / dt : 0) - myMoveSpeed) * Math.min(1, dt * 10);
    lastMyPos = { x: view.x, z: view.z };
    // 낙하산 펴는 소리 (한 번), 빈 탄창 '딸깍' (방아쇠를 새로 당길 때)
    const b = g.body!;
    if (b.life === 'air' && b.alt - terrainAt(g.map, b.x, b.z) < DATA.match.player.parachuteAltitude && !chuteSounded) {
      chuteSounded = true;
      sound.play('chute');
      world?.chuteJolt();
    }
    if (b.life !== 'air') chuteSounded = b.life === 'ground';
    const me = g.me;
    const w = me && me.slot < 2 ? me.weapons[me.slot] : null;
    if (input.fire && !prevFire && b.life === 'ground' && w && w.mag === 0) sound.play('dry');
    // 차에서 못 쏘는 경우 안내 (서버 규칙과 같음)
    if (input.fire && !prevFire && g.ride && w) {
      if (g.ride.seat === 0) showToast('운전 중엔 쏠 수 없어요 — F 로 내리기');
      else if (!DATA.match.vehicles?.passengerGuns.includes(w.id)) showToast('카트에서는 권총·기관단총만 쏠 수 있어요');
    }
    prevFire = input.fire;
  }
  // 내 카메라 높이: 자세 눈높이로 부드럽게 (바꾸는 시간 동안, RC-054)
  const pcfg = DATA.match.player;
  const onFoot = meAliveNow && g.body!.life === 'ground';
  const wantDrop = onFoot ? pcfg.eyeHeight - poseDims(pcfg, myPose).eye : 0;
  w.viewDrop += (wantDrop - w.viewDrop) * Math.min(1, dt * 7);
  updatePoseHud(onFoot ? myPose : 0);
  const tp = performance.now();
  w.vehicles.sync(vlist, dt, w.camera.position.x, w.camera.position.z);
  w.updatePlayers(dt, list, g.you, HELD, firstPerson, g.helmets);
  playersMs = performance.now() - tp;
  const myHeldIdx = g.you !== null ? latest?.players.get(g.you)?.weapon : undefined;
  w.setViewModel(firstPerson, myHeldIdx !== undefined && myHeldIdx >= 0 ? (HELD[myHeldIdx] ?? null) : null);

  const [x0, z0, x1, z1] = g.planePath;
  const zone = latest?.zone ?? { x: 0, z: 0, r: DATA.match.zone.startRadius, toX: 0, toZ: 0, toR: DATA.match.zone.startRadius, stage: 0, timer: 0, phase: 0 };
  w.updateWorld(dt, { x: lastPlane?.x ?? latest?.plane.x ?? x0, z: lastPlane?.z ?? latest?.plane.z ?? z0, t: lastPlane?.t ?? latest?.plane.t ?? 0, yaw: Math.atan2(x1 - x0, z1 - z0) }, zone);
  if (view) {
    const mode = view.life === 0 ? 'plane' : view.life === 1 ? 'air' : 'ground';
    const meAlive = g.you !== null && g.body?.life !== 'dead';
    const assistLook = mode === 'ground' && meAlive ? applyAimAssist(g, w, dt) : 1;
    const camYaw = meAlive ? input.yaw : view.yaw;
    const sprinting = meAlive && input.sprint && myMoveSpeed > 5;
    if (firstPerson) {
      w.updateFirstPerson(view.x, view.z, view.alt, camYaw, input.pitch, dt, myMoveSpeed, sprinting, myAds === AIM_ADS);
    } else {
      w.updateCamera(g.map, view.x, view.z, view.alt, camYaw, input.pitch, mode, dt, sprinting, meAlive && input.aiming);
    }
    const thirdGround = !firstPerson && mode === 'ground' && meAlive;
    if (!thirdGround) setCrosshairBlocked(false);
    g.aim = thirdGround ? crosshairAim(g, w, view) : { yaw: input.yaw, pitch: input.pitch };
    // 조준 중 감도: 시야각이 좁아진 만큼 덜 돌게 (설정에서 끌 수 있음)
    input.lookScale = (cameraSettings.aimSensMatch && (!firstPerson || myAds === AIM_ADS) ? Math.min(1, w.zoomRatio) : 1) * assistLook; // 조준(RC-103)도 확대만큼 덜 돌게 · 조준 보조 감속(RC-114)
  }
  updateDropFx(g, view, latest, dt);
  hud.updateWorldText(dt, (x, y, z) => w.project(x, y, z));
  const tr = performance.now();
  // 준비 화면 (RC-119): 셰이더 컴파일 중엔 그리지 않고, 끝나면 첫 몇 프레임(GPU 업로드·그림자 셰이더로 가장 오래 걸림)을
  // 준비 화면 뒤에서 그린 다음 걷는다
  if (g.warming !== 'compile') w.render();
  if (typeof g.warming === 'number' && --g.warming <= 0) endWarm(g);
  renderMs = performance.now() - tr;

  // HUD
  const me = g.me;
  const myLife = g.body?.life;
  let prompt = '';
  let tagItem: Item | null = null; // 이름표·금색 고리를 붙일 줍기 대상 (RC-099)
  let progress: { label: string; k: number } | null = null;
  if (me && myLife === 'ground' && view) {
    let best: Item | null = null;
    let bestD = DATA.match.player.pickupRange ** 2;
    for (const it of g.items.values()) {
      const d = (it.x - view.x) ** 2 + (it.z - view.z) ** 2;
      if (d < bestD && Math.abs(it.y - view.alt) <= DATA.match.player.pickupHeight) {
        best = it;
        bestD = d;
      }
    }
    // 장비 스위치를 켜면 총은 맞는 탄약도 같이 줍는다 (§1.8) — 안내에 표시
    const autoAmmo = gearUi && best?.kind === 'weapon' ? ' (+탄약 자동)' : '';
    if (best) prompt = isTouch ? `${itemName(best)}${autoAmmo} — 줍기 버튼` : `[F] ${itemName(best)} 줍기${autoAmmo}`;
    tagItem = best;
    // 차 (RC-085): 타고 있으면 내리기·차 체력, 걷는 중엔 아이템보다 가까운 빈 차 타기 (서버 tryEnterVehicle 과 같은 조건 — 벽 확인 포함)
    const vc = DATA.match.vehicles;
    if (g.ride && vc) {
      const v = lastVeh.get(g.ride.id);
      const vk = vehKindOf(v?.kind);
      // 로켓 의자는 연료 % (내가 몰면 예측 값)
      const fuel = vk?.rocket ? Math.round(((g.drive?.fuel ?? v?.fuel ?? 0) / vk.rocket.fuelSec) * 100) : -1;
      if (v && vk) tagItem = null;
      if (v && vk) prompt = `${isTouch ? '줍기 버튼' : '[F]'} 내리기 · ${vk.name} 체력 ${Math.ceil(v.hp)}/${vk.hp}${fuel >= 0 ? ` · 🚀 연료 ${fuel}%${fuel === 0 ? ' (굴러가기만 — 내려 두면 다시 참)' : ''}` : ''}${g.ride.seat === 0 ? ' · 운전 중엔 사격 불가' : ''}`;
    } else if (vc) {
      let near: VehSnap | null = null;
      let nearD = vc.enterRange;
      for (const v of lastVeh.values()) {
        // 꽉 찬 차는 빼기 — 자리 수는 차종마다(의자 1, 카트 2)
        const nSeats = vehKindOf(v.kind)?.seats ?? 2;
        if (Math.abs(view.alt - v.y) > 1.5 || v.seats.slice(0, nSeats).every((s) => s)) continue;
        const d = Math.hypot(v.x - view.x, v.z - view.z);
        if (d < nearD && hasLineOfSight(g.map, view.x, view.alt + 0.6, view.z, v.x, v.y + 0.5, v.z)) {
          near = v;
          nearD = d;
        }
      }
      const vk = vehKindOf(near?.kind);
      if (near && vk && (!best || Math.sqrt(bestD) >= nearD)) tagItem = null;
      if (near && vk && (!best || Math.sqrt(bestD) >= nearD)) prompt = `${isTouch ? '줍기 버튼' : '[F]'} ${vk.name} 타기 (${near.seats[0] ? '동승석 — 권총·기관단총만' : vk.rocket ? `앞으로 = 로켓, 연료 ${Math.round((near.fuel / vk.rocket.fuelSec) * 100)}%` : '운전'})`;
    }
    const wpn = me.slot < 2 ? me.weapons[me.slot] : null;
    if (me.reload > 0 && wpn) progress = { label: '장전 중', k: 1 - me.reload / (DATA.items.weapons[wpn.id]!.reload * effectsOf(DATA.gear, wpn.trait).reloadMul) };
    if (me.heal > 0) {
      // 병맛 회복(E 단계)은 이름과 실제 쓰는 시간으로
      const key = me.healRef;
      const total = key ? (DATA.items.heals[key]?.time ?? effectsOf(DATA.gear, key).useSec) : 0;
      const label = key && !DATA.items.heals[key] ? `${traitDisplayName(DATA.gear, key, '회복')} 먹는 중` : '회복 중';
      progress = { label, k: total > 0 ? Math.max(0, 1 - me.heal / total) : 0.5 };
    }
    if ((me.pick ?? 0) > 0) progress = { label: '줍는 중', k: Math.max(0, 1 - me.pick / (DATA.match.player.pickupSec ?? 1)) };
  }
  // 가방 (F 단계): 죽거나 땅을 떠나면 닫고, 열려 있으면 내 상태·주변 6m 아이템으로 다시 그린다
  if (bag?.open) {
    if (myLife !== 'ground') bag.setOpen(false);
    else if (view) {
      const near = [...g.items.values()].filter((it) => (it.x - view.x) ** 2 + (it.z - view.z) ** 2 < 36 && Math.abs(it.y - view.alt) < 3).slice(0, 12);
      bag.update(me, near, g.you !== null ? (lastInterp.get(g.you)?.hp ?? 100) : 100);
    }
  }
  // 디톡스 주스 (E 단계): 마시는 동안 화면이 초록색
  document.body.classList.toggle('heal-tint', !!me?.healRef && me.heal > 0 && effectsOf(DATA.gear, me.healRef).tintScreen);
  const myHp = g.you !== null ? (lastInterp.get(g.you)?.hp ?? latest?.players.get(g.you)?.hp ?? 0) : 0;
  const outside = !!view && myLife !== 'dead' && myLife !== 'plane' && g.you !== null && (view.x - zone.x) ** 2 + (view.z - zone.z) ** 2 > zone.r * zone.r;
  // 자기장 피해 (RC-123): 밖에 있고 체력이 줄었는데 최근 총·근접에 맞지 않았으면 자기장 탓 — 서버가 따로 알려 주지 않음
  if (outside && prevHpSeen !== null && myHp < prevHpSeen - 0.01 && performance.now() - lastShotHurtAt > 700) hud.zoneHurt();
  prevHpSeen = g.you !== null ? myHp : null;
  // 안전 구역 방향 (RC-123): 자기장 밖이면 화살표 — 현재 원의 중심 쪽
  const zoneDir = outside && view ? { angle: hitAngle(view.x, view.z, input.yaw, zone.x, zone.z), dist: Math.hypot(view.x - zone.x, view.z - zone.z) - zone.r } : null;
  let centerMsg = '';
  if (myLife === 'plane') centerMsg = isTouch ? '점프 버튼을 눌러 뛰어내리기' : 'Space 를 눌러 뛰어내리기';
  else if (g.you === null || myLife === 'dead') centerMsg = '';
  let aliveHumans = 0;
  if (latest) for (const p of latest.players.values()) if (p.life !== 3 && !g.roster.get(p.id)?.bot) aliveHumans++;
  hud.update(
    { hp: myHp, me, alive: latest?.alive ?? 0, aliveHumans, zoneStage: zone.stage, zoneTimer: zone.timer, outside, zoneDir, centerMsg, prompt, progress },
    dt,
  );
  // 이름표는 안내 줄을 그린 뒤에 (겹침 판단이 이번 프레임 안내 줄 기준)
  w.highlightItem(tagItem?.id ?? null);
  // 차에 탄 동안은 이름표 없음 (줍기도 못 함)
  hud.setItemTags(me && myLife === 'ground' && view && !g.ride ? nearTags(g, view, tagItem) : []);
  const nowMs = performance.now();
  const marks: { x: number; z: number }[] = [];
  for (const [id, until] of revealed) {
    const rp = lastInterp.get(id);
    if (until < nowMs) revealed.delete(id);
    else if (rp) marks.push({ x: rp.x, z: rp.z });
  }
  // 카트 바퀴 소리 (RC-085): 가장 가까운 움직이는 차 하나, 빠를수록·가까울수록 크게
  if (view) {
    let cart: VehSnap | null = null;
    let cd = 45;
    for (const v of vlist) {
      if (Math.abs(v.speed) < 0.4) continue;
      const d = Math.hypot(v.x - view.x, v.z - view.z);
      if (d < cd) {
        cart = v;
        cd = d;
      }
    }
    if (cart) sound.setLoop('cart', Math.min(1, Math.abs(cart.speed) / 8) * (1 - cd / 45), soundAt(cart.x, cart.z).pan);
    else sound.setLoop('cart', 0);
    // 로켓 분사 (RC-088): 가장 가까운 뿜는 의자 하나 (멀리까지 들림)
    let rocket: VehSnap | null = null;
    let rd = 90;
    for (const v of vlist) {
      if (!v.thrust) continue;
      const d = Math.hypot(v.x - view.x, v.z - view.z);
      if (d < rd) {
        rocket = v;
        rd = d;
      }
    }
    if (rocket) sound.setLoop('rocket', 1 - rd / 90, soundAt(rocket.x, rocket.z).pan);
    else sound.setLoop('rocket', 0);
  }
  // UFO 보급상자 (RC-072): 날고 있는 UFO 의 웅웅(가까울수록 크게) · 빛줄기·착지 소리 한 번씩 · 착지 30초 뒤까지 지도 표시
  const ut = renderTime(g);
  const ufoNear = view ? w.ufos.update(ut, view.x, view.z) : null;
  if (ufoNear && view) {
    const d = Math.hypot(ufoNear.x - view.x, ufoNear.z - view.z, ufoNear.y - view.alt);
    sound.setLoop('ufo', Math.max(0, 1 - d / 700), soundAt(ufoNear.x, ufoNear.z).pan);
  } else sound.setLoop('ufo', 0);
  for (const u of g.ufos) {
    if (!u.beamPlayed && ut >= u.t1) {
      u.beamPlayed = true;
      sound.play('beam', soundAt(u.x, u.z));
    }
    if (!u.landPlayed && ut >= u.t2) {
      u.landPlayed = true;
      sound.play('thud', soundAt(u.x, u.z));
      sound.play('hiss', soundAt(u.x, u.z));
    }
  }
  const ufoMarks = g.ufos.filter((u) => ut < u.t2 + 30).map((u) => ({ x: u.x, z: u.z }));
  if (view) hud.drawMaps({ px: view.x, pz: view.z, yaw: view.yaw, zone, plane: { x0, z0, x1, z1, t: latest?.plane.t ?? 0 }, marks, ufos: ufoMarks }, g.items.values());
  hud.setLockHint(!isTouch && !input.locked && !g.ended && g.you !== null && myLife !== 'dead' && !leaveConfirmOpen, input.lockFailed);
  hud.setLeaveButton(!input.locked && !g.ended && !leaveConfirmOpen, fsOffered);
  if (bench) benchFrame(dt, performance.now() - tFrame, w);
}

/** 성능 측정 모드 (RC-077): 프레임 기록 · 진행 표시 · 끝나면 결과 표 */
function benchFrame(dt: number, jsMs: number, w: World): void {
  if (!bench) return;
  bench.frame(dt, { jsMs, renderMs, playersMs }, w.renderer.info);
  if (!benchLabel) {
    benchLabel = document.createElement('div');
    benchLabel.className = 'bench-label';
    document.body.appendChild(benchLabel);
  }
  benchLabel.textContent = bench.label();
  if (bench.done && !benchShown) {
    benchShown = true;
    benchLabel.remove();
    overlay.innerHTML = '';
    overlay.appendChild(bench.report(gfxSettings().preset, canvas));
    overlay.hidden = false;
  }
}

let dropSpeed = 0;

/**
 * 수송기·낙하 화면과 소리 (RC-034): 탑승 인원·남은 시간, 고도 막대·속도, 속도선, 엔진·바람 소리.
 * 서버가 이미 보내는 것(수송기 진행도, 생존 상태, 내 고도)만 쓴다.
 */
function updateDropFx(g: GameState, view: ReturnType<typeof viewTarget>, latest: GameState['snaps'][number] | undefined, dt: number): void {
  const myLife = g.body?.life;
  // 뛰어내리면 '수송기 탑승 · Space 로 뛰어내리세요' 안내를 바로 지운다 (RC-119 — 시작 때 멈춤 동안 안내 시간이 안 흘러 남아 있었음)
  if (prevMyLife === 'plane' && myLife !== undefined && myLife !== 'plane') hud.hideNotice();
  // 첫 착지 키 줄 (RC-120, PC): 이 판에서 처음 땅에 내렸을 때 — 처음 몇 판만 (controls_help.ts)
  if (prevMyLife === 'air' && myLife === 'ground' && !g.landed) {
    g.landed = true;
    if (!isTouch) showLandingKeys();
  }
  prevMyLife = myLife;
  const top = DATA.match.plane.altitude;
  const planeT = lastPlane?.t ?? latest?.plane.t ?? 1;
  // 탑승 중 안내
  hud.setBoarding(myLife === 'plane' && latest ? { aboard: countAboard(latest.players.values()), sec: planeRemainingSec(g.planePath, planeT, DATA.match.plane.speed) } : null);
  // 낙하 속도: 서버 규칙상 고정(자유낙하·낙하산 — D-002). 펴질 때 줄어드는 모습만 부드럽게
  const pl = DATA.match.player;
  const chuteAlt = pl.parachuteAltitude;
  const falling = myLife === 'air' && !!view;
  // 고도 = 발밑 땅 기준 (지형 — RC-082)
  const groundY = falling && game ? terrainAt(game.map, view!.x, view!.z) : 0;
  const freefall = falling && view!.alt - groundY > chuteAlt;
  if (falling) dropSpeed += ((freefall ? pl.freeFallSpeed : pl.parachuteSpeed) - dropSpeed) * Math.min(1, dt * (dropSpeed === 0 ? 99 : 4));
  else dropSpeed = 0;
  // 조준점: 수송기에서 뛰어내려 떨어지는 동안(자유낙하·낙하산)은 숨기고 땅에 내리면 다시 (RC-150, 사용자 요청)
  if (falling !== crosshairHidden) {
    crosshairHidden = falling;
    document.getElementById('crosshair')?.classList.toggle('drop-hide', falling);
  }
  hud.setDrop(falling ? { alt: view!.alt - groundY, top, chuteAlt, kmh: kmh(dropSpeed), lines: freefall ? windGain(dropSpeed) * 0.9 : 0 } : null);
  // 엔진: 수송기까지 거리(높이 포함), 탑승 중이면 바로 옆
  if (planeT < 1 && view && lastPlane) {
    const d = myLife === 'plane' ? 0 : Math.hypot(lastPlane.x - view.x, lastPlane.z - view.z, top - view.alt);
    const at = soundAt(lastPlane.x, lastPlane.z);
    sound.setLoop('engine', engineGain(d) * (myLife === 'plane' ? 0.85 : 1), myLife === 'plane' ? 0 : at.pan);
  } else sound.setLoop('engine', 0);
  sound.setLoop('wind', falling ? windGain(dropSpeed) : 0);
}

/** 바닥 이름표 (RC-104): 이 거리 안·보이는 것만, 줍기 대상 포함 최대 개수 (휴대폰은 화면이 작아 적게) */
const TAG_RANGE_M = 10;
const TAG_MAX = isTouch ? 6 : 8;
/** 시야 검사는 프레임마다 이만큼만 (아이템이 몰린 곳에서도 가볍게) */
const TAG_LOS_CHECKS = 16;

function nearTags(g: GameState, view: { x: number; z: number; alt: number }, pick: Item | null): Parameters<Hud['setItemTags']>[0] {
  const tagOf = (it: Item, isPick: boolean) => ({ id: it.id, name: itemName(it), color: itemColor(it), kind: it.kind, pick: isPick, p: world!.project(it.x, it.y + 0.75, it.z) });
  const out = pick ? [tagOf(pick, true)] : [];
  const cand: { it: Item; d: number }[] = [];
  const r2 = TAG_RANGE_M * TAG_RANGE_M;
  for (const it of g.items.values()) {
    if (it === pick) continue;
    const d = (it.x - view.x) ** 2 + (it.z - view.z) ** 2;
    if (d < r2 && Math.abs(it.y - view.alt) < 4) cand.push({ it, d });
  }
  cand.sort((a, b) => a.d - b.d);
  // 벽 너머 아이템은 이름을 띄우지 않는다 (건물 안 아이템이 밖에서 보이면 안 됨)
  const eyeY = view.alt + poseDims(DATA.match.player, myPose).eye;
  let checks = 0;
  for (const { it } of cand) {
    if (out.length >= TAG_MAX || checks >= TAG_LOS_CHECKS) break;
    checks++;
    if (hasLineOfSight(g.map, view.x, eyeY, view.z, it.x, it.y + 0.3, it.z)) out.push(tagOf(it, false));
  }
  return out;
}

/** 특성 등급 색 (정상·특성 없음은 null = 기본색) */
function itemColor(it: Item): string | null {
  const t = it.trait ? DATA.gear.traits[it.trait] : undefined;
  return t && t.rarity !== 'normal' ? DATA.gear.rarities[t.rarity].color : null;
}

function itemName(it: Item): string {
  const d = DATA.items;
  // RC-104: 바닥 특성 공개 — 접두사·완성형 이름 그대로 (특성이 없으면 원래 이름)
  const named = (base: string) => (it.trait ? traitDisplayName(DATA.gear, it.trait, base) : base);
  const supply = it.supply ? '📦 ' : '';
  if (it.kind === 'weapon') return supply + named(d.weapons[it.ref]?.name ?? it.ref);
  if (it.kind === 'ammo') {
    const base = d.ammo[it.ref as 'light']?.name ?? it.ref;
    const nm = named(base);
    return `${supply}${nm === base ? base : `${nm}(${base})`} ${it.amount}발`;
  }
  if (it.kind === 'armor') return supply + named(d.armor[it.ref]?.name ?? '조끼');
  if (it.kind === 'melee') return supply + named(d.melee[it.ref]?.name ?? it.ref);
  if (it.kind === 'helmet') return supply + named(DATA.gear.helmets[it.ref]?.name ?? it.ref);
  if (it.kind === 'shoes') return supply + named(DATA.gear.shoes[it.ref]?.name ?? it.ref);
  const healName = named(d.heals[it.ref]?.name ?? it.ref);
  return `${supply}${healName}${it.amount > 1 ? ` ${it.amount}개` : ''}`;
}

// 개발 서버에서만: 자동화 테스트용 핸들
if (import.meta.env.DEV) (window as unknown as { __game: unknown }).__game = { get state() { return game; }, get world() { return world; }, input, fmtTime, localNet };

void boot();
requestAnimationFrame(frame);
