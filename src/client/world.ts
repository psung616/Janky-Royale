/**
 * three.js 3D 장면. 판정은 core 가 하고, 여기서는 보여 주기만 한다.
 * 모든 모델은 기본 도형으로 직접 만든 오리지널 로우폴리 스타일이다.
 */
import { HitboxDebug } from './hitbox_debug.ts';
import { gunShape, hitboxConfig, type HeldShape } from '../core/hitbox.ts';
import * as THREE from 'three';
import { AIM_BIT, FLOP_BIT, type RosterInfo } from '../core/protocol.ts';
import type { Item } from '../core/match.ts';
import { groundHeight, raycast, terrainAt, type MapData } from '../core/map.ts';
import { buildBuildingMeshes } from './buildings.ts';
import { GroundMask, planProps, roadPaths } from './environment.ts';
import { groundTexture } from './terrain.ts';
import { Trees } from './trees.ts';
import { Foliage } from './foliage.ts';
import { buildProps } from './props.ts';
import { createRng } from '../core/rng.ts';
import { DATA, type GameData } from '../core/data.ts';
import { isTouch } from './platform.ts';
import { BarrelView } from './barrel_view.ts';
import { HelmetPops } from './helmet_pop.ts';
import { startRagdoll, stepRagdoll, RAGDOLL, type Ragdoll } from './ragdoll.ts';
import { Humanoid, makeGun, makeMeleeModels, type HeldKind, type Pose, DEATH_KNEEL, DEATH_TIME } from './humanoid.ts';
import { applyQuality, fogStart, lightRig, qualityProfile, refreshMaterials, setupRenderer, skyEnvironment, SUN_DIR, tuneShadow, type QualityProfile } from './lighting.ts';
import { cameraSettings, canvasMsaa, fxSettings, gfxSettings, onGfxChange, toonStyle } from './settings.ts';
import type { GfxSettings } from './gfx_presets.ts';
import { HORIZON, Sky } from './sky.ts';
import { PerfOverlay } from './perf_overlay.ts';
import { FirstPersonRig } from './first_person.ts';
import type { PostFx } from './post.ts';
import { CAMERA } from './camera_config.ts';
import { Fx } from './fx.ts';
import { UfoView } from './ufo.ts';
import { HANDLE_HW, HANDLE_Y, HANDLE_Z, VehicleView } from './vehicles.ts';
import { Aircraft } from './aircraft.ts';
import { chuteGeometry, chuteMaterial } from './chute.ts';
import { chuteOpen, landCrouch } from './drop.ts';
import { ItemView } from './item_view.ts';
import { decayShake, SHAKE_BY_WEAPON } from './feedback.ts';
import { blend, cameraPosition, clampVerticalFov, forward, solveShoulder, type RayFn } from './camera_rig.ts';
import { lambert } from './toon.ts';
import { playerLook } from './player_look.ts';
import { newBodyOn } from './skinned_body.ts';
import { allFaceTextures } from './faces.ts';
import { keepPostKind, outlineMode, setPostKind, setPostTag, type OutlineMode } from './outline.ts';

export interface RenderPlayer {
  id: number;
  x: number;
  z: number;
  alt: number;
  yaw: number;
  /** 조준 상하 각 (위 +). 머리·상체·총이 따라간다 */
  pitch: number;
  life: number; // LIFE_CODES 인덱스
  weapon: number;
  armor: number;
  /** 자세 (RC-054): 0 서기 · 1 앉기 · 2 엎드리기 */
  pose: number;
  color: number;
  /** 연출 비트: 병맛 장비(RC-065) 1 무지개 꼬리 · 2 반짝임(멀리서도 보임) · 4 조용한 발 · 8 큰 발소리 / 16 착지 보호(RC-125, 화면이 붙임) */
  fx?: number;
  /** 차에 탐 (RC-085): 1 운전(카트를 밀며 걷는 모습) · 2 동승(바구니 안에 앉아 걸음 없음) · 3 의자에 앉음(RC-088 — 걸음 없음, 든 것 숨김) */
  ride?: number;
  /** 착지 보호 남은 비율 1 → 0 (RC-128 — 바닥 링 크기). fx 비트 16 과 같이 */
  shield?: number;
}

/** 착지 보호 바닥 링 모양 (RC-128) — 사람마다 재질만 따로 */
const SHIELD_RING_GEO = new THREE.RingGeometry(0.62, 0.8, 40);

/** 엎드린 몸: 뒤로 미는 거리·땅에서 띄우는 높이 (몸 두께) */
const PRONE_BACK = 0.85;
/** 이 속도(m/s)를 넘으면 달리는 중으로 보고 몸을 움직이는 방향으로 돌린다 (걷기 4.5 · 달리기 8.5), 최대 각 */
const SPRINT_TURN_SPEED = 6;
const SPRINT_TURN_MAX = Math.PI / 4;
const PRONE_LIFT = 0.13;
/** 스스로 쓰러지기 연출 (RC-148, 사용자 선택 '평 쓰러졌다 팔다리 허우적'): 넘어가는 초 · 바닥에 닿고 튀는 높이·초 · 일어나는 초 · 허우적 세기(처음·누운 동안) */
const FLOP_FALL_SEC = 0.3;
const FLOP_BOUNCE_M = 0.09;
const FLOP_BOUNCE_SEC = 0.25;
const FLOP_STAND_SEC = 0.25;
const FLOP_FLAIL = [1, 0.45] as const;
/** 스냅숏 연출 비트 (protocol.ts 에서 — 값을 두 곳에 두지 않게) */
const FLOP_FX = FLOP_BIT;
/** 쏜 것을 보고 나서 서버의 내밀기 비트가 도착할 때까지 버티는 시간 (보간 지연보다 길게) */
const SHOT_UP_SEC = 0.4;
const FILL_UP = new THREE.Vector3(0, 6, 0);

interface PlayerMesh {
  group: THREE.Group;
  human: Humanoid;
  chute: THREE.Mesh;
  /** 착지 보호 알갱이 시계 (RC-125) */
  shieldT?: number;
  /** 착지 보호 바닥 링 (RC-128, 처음 쓸 때 만듦) */
  shieldRing?: THREE.Mesh;
  /** 낙하산을 편 뒤 지난 시간(초), 안 폈으면 −1 (RC-034) */
  chuteT: number;
  /** 쏘는 것을 본 뒤 이때까지는 총을 내민 채로 그린다 */
  shotUntil?: number;
  /** 스스로 쓰러진 뒤 지난 초(−1 = 서 있음) · 눕힌 정도 0~1 (RC-148 2a F3) */
  flopT?: number;
  flopE?: number;
  label: THREE.Sprite;
  lastX: number;
  lastZ: number;
  /** 한 프레임 전 위치 (달리는 방향 계산, RC-058) */
  prevX: number;
  prevZ: number;
  /** 달릴 때 몸을 움직이는 방향 쪽으로 더 돌리는 각(라디안, 부드럽게) */
  sprintOff?: number;
  seen: boolean;
  /** 지난 프레임에 몸을 그렸나 */
  shown?: boolean;
  /** 지난 프레임 상태(0 수송기 · 1 낙하 · 2 땅 · 3 쓰러짐) — 쓰러지는 순간을 알아챈다 */
  prevLife?: number;
  /** 죽을 때 날아가기 (래그돌 S1): 처치 사건이 정한 밀기(쓰러지는 순간 시작) · 진행 중인 몸 */
  knock?: { dx: number; dz: number; kind: 'gun' | 'melee' | 'boom'; power: number; at: number };
  rag?: Ragdoll;
  /** 헬멧을 쓴 채 처치됨 (G2c-2b): 사건은 바로 오지만 쓰러짐은 보간만큼 늦게 그려지므로, 그때까지 씌워 뒀다가 튕겨 나가게 */
  pop?: { trait: string | null; at: number };
}

export type ViewMode = 'first' | 'third';

/** 스냅숏 '든 것' 번호 → 모델 정보 */
export interface HeldInfo {
  kind: 'gun' | 'melee' | 'fists';
  id: string;
  color: string;
}

interface Tracer {
  line: THREE.Line;
  life: number;
}

/** 캐릭터 거리별 상세도 (RC-029): 이 거리(m) 안 가장 가까운 LOD_NEAR_MAX 명은 고해상, LOD_FAR 너머는 가벼운 판. IN/OUT 은 들어갈 때·나갈 때 경계 */
const LOD_NEAR_IN = 20;
const LOD_NEAR_OUT = 23;
const LOD_NEAR_MAX = 16;
const LOD_FAR_OUT = 60;
const LOD_FAR_IN = 55;

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.1, 1200);
  /** 메인 조명(해, 그림자) */
  private readonly sun: THREE.DirectionalLight;
  /** 보조 조명: 카메라 쪽 위에서 옅은 하늘색 → 해를 등진 캐릭터도 새까맣지 않게 (매 프레임 카메라를 따라감) */
  private readonly fill: THREE.DirectionalLight;
  private readonly fillDir = new THREE.Vector3();
  private readonly root = new THREE.Group();
  private readonly players = new Map<number, PlayerMesh>();
  /** 바닥 아이템 (RC-107 — 종류별 묶음 그리기, item_view.ts) */
  private readonly items: ItemView;
  private readonly tracers: Tracer[] = [];
  private plane: THREE.Group | null = null;
  private aircraft: Aircraft | null = null;
  private zoneWall: THREE.Mesh | null = null;
  private mapHalf = Infinity;
  /** 지금 섬 (지형 높이 — 낙하산 고도를 땅 기준으로) */
  private mapRef: MapData | null = null;
  private nextRing: THREE.Mesh | null = null;
  private nextRingKey = '';
  /** 장비 연출 시계 (무지개 색·반짝임 간격) */
  private fxClock = 0;
  /** UFO 보급상자 연출 (RC-072) */
  readonly ufos = new UfoView();
  /** 병맛 차량 (RC-085 V1b) */
  readonly vehicles = new VehicleView();
  /** 터지는 가스통 (S4) */
  readonly barrels = new BarrelView();
  /** 차에 탔을 때 3인칭 카메라를 이만큼 더 뒤로 (m, main 이 정함) */
  rideDist = 0;
  private rideDistNow = 0;
  private readonly tracerMat = keepPostKind(new THREE.LineBasicMaterial({ color: 0xffe28a, transparent: true, opacity: 0.9 }));
  private time = 0;

  private readonly data: GameData;

  constructor(canvas: HTMLCanvasElement, data: GameData) {
    this.data = data;
    this.items = new ItemView(data);
    // 안티앨리어싱은 렌더러를 만들 때만 정할 수 있다 → 품질을 바꾸면 다음 접속(새로고침)부터
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: canvasMsaa() });
    // 후처리가 여러 번 그려도 FPS 표시의 드로우콜이 한 프레임 전체를 세게
    this.renderer.info.autoReset = false;
    setupRenderer(this.renderer); // sRGB + ACES 톤매핑 (RC-025)
    // 하늘 = 그라데이션 돔 + 구름(sky.ts). 안개 색 = 지평선 색 → 먼 곳이 하늘로 사라진다
    this.scene.background = HORIZON.clone();
    this.scene.fog = new THREE.Fog(HORIZON.clone(), 160, 620);
    this.scene.add(this.sky.group);
    // 환경맵은 Standard 재질(캐릭터·총)만 받는다. 땅·건물(Lambert)은 반구광이 밝기를 맡는다
    this.scene.environmentIntensity = 1.0;
    // 그늘이 살아나게: 반구광·보조광은 낮추고 해를 올린다. 반구광 땅 색 = 풀빛 → 그늘에도 초록이 비친다
    const rig = lightRig();
    this.scene.add(new THREE.HemisphereLight(rig.hemi.sky, rig.hemi.ground, rig.hemi.power));
    this.sun = new THREE.DirectionalLight(rig.sun.color, rig.sun.power);
    this.sun.castShadow = true;
    tuneShadow(this.sun);
    // 팔뚝처럼 둥글고 가는 곳이 제 그림자에 닿아 빗금이 생기지 않게 조금 더 띄운다 (RC-178)
    if (toonStyle()) this.sun.shadow.normalBias = 0.06;
    this.fill = new THREE.DirectionalLight(rig.fill.color, rig.fill.power);
    this.scene.add(this.fill, this.fill.target);
    const sc = this.sun.shadow.camera;
    sc.near = 1;
    sc.far = 260;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.root);
    this.scene.add(this.fx.root);
    this.scene.add(this.ufos.root);
    this.scene.add(this.vehicles.root);
    // 1인칭 손·총 (카메라에 붙인다)
    this.scene.add(this.camera);
    this.camera.add(this.fp.root);
    this.applyGfx(gfxSettings());
    onGfxChange((s) => this.applyGfx(s));
    window.addEventListener('resize', () => this.resize());
  }

  /** 화질 적용: 해상도·그림자(끔/켬/부드럽게, 범위)·시야 거리(안개)·환경맵·구름·노출·후처리·FPS 표시 (경기 중에도 바로 바뀐다) */
  private applyGfx(s: GfxSettings): void {
    const p = qualityProfile(s, isTouch, window.devicePixelRatio);
    this.profile = p;
    const changed = applyQuality(this.renderer, p);
    this.renderer.toneMappingExposure = p.exposure;
    this.sun.castShadow = p.shadows;
    // 그림자 경계 (RC-096): PCF 는 radius 로 가장자리를 넓게 흐린다 — 표본 수(5)는 같아 비용 그대로, 너무 키우면 점박이가 돼 1.5. three r187 은 PCFSoft 를 없애 '중간'·'높음' 모두 PCF
    // 툰은 흐린 폭의 가운데만 남기므로(toon.ts) 더 넓게 흐려도 경계가 또렷하고, 벽에 비스듬히 지는 그림자의 톱니가 준다 (RC-178)
    this.sun.shadow.radius = toonStyle() ? 2 : 1.5;
    if (this.sun.shadow.mapSize.x !== p.shadowSize) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.sun.shadow.mapSize.set(p.shadowSize, p.shadowSize);
    }
    // 그림자 카메라: 플레이어 주변 반경만 → 좁을수록 선명 (2048px 에 ±35m ≈ 3.4cm/px, 전엔 ±70m)
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -p.shadowRange;
    sc.right = sc.top = p.shadowRange;
    sc.updateProjectionMatrix();
    // 시야 거리: 안개가 다 덮는 거리. 사람도 그 너머는 그리지 않는다
    const fog = this.scene.fog as THREE.Fog;
    fog.far = p.viewDistance;
    // 안개 시작 0.28 → 0.4 (RC-096): 중간 거리 땅·건물이 하얗게 번져 보였음. 끝(far)은 그대로라 먼 곳은 여전히 하늘로 사라진다
    // 툰은 0.28·최소 140m (RC-179): 멀수록 층이 지게. 값은 lighting.ts TOON_LIGHT
    fog.near = fogStart(lightRig(), p.viewDistance);
    this.sky.setCloudCount(p.clouds);
    this.foliage?.setDensity(p.foliage);
    // 툰 재질은 환경맵을 받지 않는다 (RC-139) → 굽지 않음
    this.scene.environment = p.environment && !toonStyle() ? skyEnvironment(this.renderer) : null;
    if (changed) refreshMaterials(this.scene);
    this.perf.setVisible(s.fps);
    // 외곽선 (RC-140·141): 높음 = 화면 후처리(모든 물체), 중간 = 캐릭터·차·통·바닥 아이템 껍데기, 낮음 = 가까운 캐릭터만
    this.olMode = outlineMode(s, toonStyle());
    const objs = this.olMode === 'objects';
    this.barrels.setOutline(objs);
    this.vehicles.setOutline(objs);
    this.items.setOutline(objs);
    this.setPostFx(p.ao, this.olMode === 'post');
    this.resize();
  }

  /** 후처리(주변광 차폐·외곽선 RC-141) 켜고 끄기. 둘 다 꺼지면 post.ts 를 아예 불러오지 않는다(따로 쪼갠 파일) */
  private setPostFx(ao: boolean, outline: boolean): void {
    const on = ao || outline;
    this.wantPost = on ? { ao, outline } : null;
    if (this.post && (!on || this.post.opts.ao !== ao || this.post.opts.outline !== outline)) {
      this.post.dispose();
      this.post = null;
    }
    if (!on || this.post || this.postLoading) return;
    this.postLoading = true;
    void import('./post.ts').then(({ PostFx }) => {
      this.postLoading = false;
      const want = this.wantPost;
      if (!want || this.post) return;
      this.post = new PostFx(this.renderer, this.scene, this.camera, want);
      this.resize();
    });
  }

  /** 해·그림자 카메라를 플레이어 위에 둔다. 그림자 지도 1칸 단위로 맞춰 움직여 걸을 때 그림자 테두리가 떨리지 않게 */
  private placeSun(x: number, alt: number, z: number): void {
    const texel = (2 * this.profile.shadowRange) / this.sun.shadow.mapSize.x;
    const p = this.sunTmp.set(x, alt, z);
    const a = Math.round(p.dot(this.sunRight) / texel) * texel;
    const b = Math.round(p.dot(this.sunUp) / texel) * texel;
    const c = p.dot(SUN_DIR);
    p.copy(this.sunRight).multiplyScalar(a).addScaledVector(this.sunUp, b).addScaledVector(SUN_DIR, c);
    this.sun.target.position.copy(p);
    this.sun.position.copy(p).addScaledVector(SUN_DIR, 120);
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.post?.setSize(w, h, this.renderer.getPixelRatio());
  }

  /** 새 매치: 지도·플레이어·아이템을 다시 만든다 */
  build(map: MapData, roster: RosterInfo[], items: Item[]): void {
    this.root.clear();
    this.ufos.clear();
    this.vehicles.clear();
    this.players.clear();
    this.pops?.clear();
    this.items.clear();
    this.tracers.length = 0;
    this.mapHalf = map.half;
    this.mapRef = map;
    this.buildTerrain(map);
    this.buildObstacles(map);
    this.barrels.clear();
    this.root.add(this.barrels.group);
    this.root.add(this.items.group);
    for (const r of roster) this.addPlayer(r);
    for (const it of items) this.addItem(it);
    this.aircraft = new Aircraft();
    this.plane = this.aircraft.root;
    this.root.add(this.plane);
    const wallMat = keepPostKind(new THREE.MeshBasicMaterial({ color: 0x3a8dff, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
    this.zoneWall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 160, 128, 1, true), wallMat);
    this.zoneWall.position.y = 70;
    this.root.add(this.zoneWall);
    const ringMat = keepPostKind(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
    // 다음 구역 고리: 땅을 따라가는 띠 (지형 — RC-083). 구역이 바뀔 때만 다시 만든다
    this.nextRing = new THREE.Mesh(new THREE.BufferGeometry(), ringMat);
    this.nextRingKey = '';
    this.root.add(this.nextRing);
  }

  private buildTerrain(map: MapData): void {
    // 바다 → 모래 → 풀밭
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), lambert({ color: 0x2f7fb8 }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = -0.6;
    setPostKind(sea.material, 'ground');
    this.root.add(sea);
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(map.size + 24, map.size + 24), lambert({ color: 0xe6d29a }));
    sand.rotation.x = -Math.PI / 2;
    sand.position.y = -0.25;
    setPostKind(sand.material, 'ground');
    this.root.add(sand);

    // 땅 텍스처·길·풀숲 자리 (RC-032: terrain.ts·environment.ts)
    const roads = roadPaths(map);
    const tex = groundTexture(map, roads, this.profile.groundRes);
    this.groundMask = new GroundMask(map, roads);
    this.roads = roads;
    const ground = new THREE.Mesh(groundGeometry(map), lambert({ map: tex }));
    // 눕히면 텍스처 위쪽(캔버스 y=0)이 월드 -z 쪽이 되어 toPx 와 방향이 맞는다
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    setPostKind(ground.material, 'ground'); // 능선마다 검은 선이 그어지지 않게 (RC-177)
    this.root.add(ground);
  }

  private buildObstacles(map: MapData): void {
    const obstacles = map.obstacles;
    const trees = obstacles.filter((o) => o.type === 'tree');
    const rocks = obstacles.filter((o) => o.type === 'rock');
    const crates = obstacles.filter((o) => o.type === 'crate');
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    // 나무 4종·칸별 묶음·잎 반투명 (RC-032: trees.ts)
    this.trees = new Trees(trees as Extract<(typeof trees)[number], { shape: 'circle' }>[], map.half);
    this.root.add(this.trees.root);

    const rock = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), lambert({ color: 0x8d8d86 }), rocks.length);
    rocks.forEach((r, i) => {
      if (r.shape !== 'circle') return;
      const rh = r.h - r.y0;
      m.compose(p.set(r.x, r.y0 + rh * 0.35, r.z), q.setFromAxisAngle(up, r.style * 1.3), s.set(r.r, rh * 0.7, r.r));
      rock.setMatrixAt(i, m);
    });
    rock.castShadow = rock.receiveShadow = true;

    const crate = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), lambert({ color: 0xa0743f }), crates.length);
    crates.forEach((c, i) => {
      if (c.shape !== 'box') return;
      m.compose(p.set(c.x, (c.y0 + c.h) / 2, c.z), q.identity(), s.set(c.hw * 2, c.h - c.y0, c.hd * 2));
      crate.setMatrixAt(i, m);
    });
    crate.castShadow = crate.receiveShadow = true;
    this.root.add(rock, crate);

    this.root.add(...buildBuildingMeshes(map));
    // 판정 없는 장식: 소품(섬 전체 한 번)·풀숲·덤불(카메라 주변) — RC-032
    this.root.add(...buildProps(planProps(map, this.roads, this.profile.props), (x, z) => terrainAt(map, x, z)));
    this.foliage = new Foliage(map.seed, this.groundMask!, this.profile.foliage);
    this.root.add(this.foliage.root);
  }

  /** 이름표: 사람은 ▲ + 자기 색, 봇은 이름([BOT]n) 회색 */
  private makeLabel(name: string, color: number, bot: boolean): THREE.Sprite {
    const cv = document.createElement('canvas');
    cv.width = 320;
    cv.height = 64;
    const g = cv.getContext('2d')!;
    const text = bot ? name : `▲ ${name}`;
    g.font = `bold ${bot ? 28 : 34}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 6;
    g.strokeStyle = 'rgba(0,0,0,0.65)';
    g.strokeText(text, 160, 32);
    g.fillStyle = bot ? '#a9b4bf' : `#${color.toString(16).padStart(6, '0')}`;
    g.fillText(text, 160, 32);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(keepPostKind(new THREE.SpriteMaterial({ map: tex, depthTest: true, transparent: true, depthWrite: false /* 높음 깊이 외곽선이 이름표 사각형을 그리지 않게 (RC-141) */ })));
    sp.scale.set(3, 0.6, 1);
    sp.position.y = 2.3;
    return sp;
  }

  /** 경기 중 참가자가 바뀜 (RC-066: 봇 자리를 사람이 이어받음) — 캐릭터·이름표를 새로 만든다 */
  replacePlayer(r: RosterInfo): void {
    const old = this.players.get(r.id);
    if (old) {
      this.root.remove(old.group);
      if (old.shieldRing) this.root.remove(old.shieldRing);
      this.players.delete(r.id);
    }
    this.addPlayer(r);
  }

  private addPlayer(r: RosterInfo): void {
    const { id, name, color, bot } = r;
    const group = new THREE.Group();
    const look = playerLook(r, newBodyOn());
    const human = new Humanoid(id, color, look.outfit, look.face);
    // 낙하산: 사람 색 칸 + 줄 (펼 때 커지는 동작은 updatePlayers)
    const chute = new THREE.Mesh(chuteGeometry(color), chuteMaterial());
    chute.visible = false;
    const label = this.makeLabel(name, color, bot);
    group.add(human.root, chute, label);
    group.visible = false;
    this.root.add(group);
    this.players.set(id, { group, human, chute, chuteT: -1, label, lastX: 0, lastZ: 0, prevX: 0, prevZ: 0, seen: false });
  }

  addItem(it: Item): void {
    this.items.add(it);
  }

  /** 줍기 대상 강조 (RC-099): 그 아이템 고리만 금색·조금 크게, 나머지는 원래대로. null 이면 모두 원래대로 */
  highlightItem(id: number | null): void {
    this.items.highlight(id);
  }

  removeItem(id: number): void {
    this.items.remove(id);
  }

  /** 총알 궤적. 판정 광선은 눈에서 나가지만, 쏜 사람의 총이 보이면 총구에서 그린다(보이기만) */
  addTracer(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, shooter?: number, weapon?: string, style?: string): void {
    const start = new THREE.Vector3(x0, y0 - 0.3, z0);
    const pm = shooter !== undefined ? this.players.get(shooter) : undefined;
    const big = weapon === 'shotgun' || weapon === 'sniper';
    // 총구 화염 (RC-031): 보이는 사람은 총구, 1인칭 내 총은 화면의 총 끝
    if (pm?.group.visible) {
      pm.shotUntil = this.time + SHOT_UP_SEC;
      pm.human.muzzleWorld(start);
      this.fx.flash(start, big);
    } else if (shooter !== undefined && shooter === this.localId && this.fp.root.visible) {
      this.fx.flash(this.camera.localToWorld(new THREE.Vector3(0.12, -0.11, -0.78)), big);
    }
    // 맞은 곳 조각: 사람 몸 근처면 붉게
    let onPlayer = false;
    for (const p of this.players.values()) {
      if (!p.group.visible) continue;
      const gp = p.group.position;
      if ((gp.x - x1) ** 2 + (gp.z - z1) ** 2 < 0.5 && y1 > gp.y - 0.1 && y1 < gp.y + 2) {
        onPlayer = true;
        break;
      }
    }
    if ((x1 - this.camera.position.x) ** 2 + (z1 - this.camera.position.z) ** 2 < 120 * 120) this.fx.impact(x1, y1, z1, onPlayer);
    const geo = new THREE.BufferGeometry().setFromPoints([start, new THREE.Vector3(x1, y1, z1)]);
    const mat = this.tracerMat.clone();
    // 병맛 탄약 (E 단계): 예광탄 = 밝고 오래 남는 궤적, 폭죽탄 = 맞은 곳에 색종이
    if (style === 'tracer') mat.color.setHex(0xff5a3c);
    if (style === 'confetti' && onPlayer) for (let i = 0; i < 8; i++) this.fx.trail(x1 + (Math.random() - 0.5) * 0.8, y1 + Math.random() * 0.6, z1 + (Math.random() - 0.5) * 0.8, new THREE.Color().setHSL(Math.random(), 0.9, 0.6).getHex(), 0.2);
    const line = new THREE.Line(geo, mat);
    this.root.add(line);
    this.tracers.push({ line, life: style === 'tracer' ? 0.4 : 0.09 });
  }

  /** 처치당한 사람을 날린다 (화면 연출만 — 서버 시체 자리는 그대로, 거리 상한 RAGDOLL.maxGun/maxBoom) */
  knock(id: number, dx: number, dz: number, kind: 'gun' | 'melee' | 'boom', power: number): void {
    const pm = this.players.get(id);
    if (pm) pm.knock = { dx, dz, kind, power, at: this.time };
  }

  /**
   * 준비 화면 뒤에서 그려 볼 사람 모형 (G3a): 이때는 모두 수송기 안이라 사람이 안 보여, 몸·외곽선·그림자 셰이더가
   * 첫 사람이 보이는 순간 만들어지며 멈칫했다. 카메라 앞에 세워 몇 프레임 진짜로 그려 두고, 준비가 끝나면 치운다
   */
  private warm: THREE.Group | null = null;
  warmUp(on: boolean): void {
    const canvas = this.renderer.domElement;
    if (this.warm) this.scene.remove(this.warm);
    const had = this.warm !== null;
    this.warm = null;
    if (!on) {
      // 모형이 없는 장면을 한 번 그린 뒤에 보인다 (안 그러면 모형이 번쩍 보임)
      if (had) this.render();
      canvas.style.opacity = '';
      return;
    }
    canvas.style.opacity = '0'; // 준비 화면 배경이 반투명이라 모형이 비침 — 그리기는 그대로 됨
    if (newBodyOn()) for (const t of allFaceTextures()) this.renderer.initTexture(t);
    const g = new THREE.Group();
    const basic = DATA.economy.skins[DATA.economy.defaultSkin]!;
    // 남·여 × 불투명·반투명(카메라가 가까울 때 — 셰이더가 따로다)
    const girl = { ...basic, body: 'female' as const };
    [basic, girl, basic, girl].forEach((s, i) => {
      const h = new Humanoid(i, 0x888888, s);
      h.setLod(0);
      h.setHeld('gun', null, '#888888');
      h.setArmor(true);
      h.setHelmet(null);
      h.setOutline(this.olMode !== 'off');
      if (i >= 2) h.setOpacity(0.5);
      h.root.position.set(i - 1.5, -1, 0);
      h.animate(0.016, 0, 'ground');
      g.add(h.root);
    });
    const chute = new THREE.Mesh(chuteGeometry(0x888888), chuteMaterial());
    g.add(chute);
    // 양면 인스턴스(소품·풀)의 그림자 — 수송기가 그 위를 지날 때 처음 만들어지던 것
    const leaf = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.05, 0.1, 5), lambert({ color: 0x888888, side: THREE.DoubleSide }), 1);
    leaf.setMatrixAt(0, new THREE.Matrix4());
    leaf.castShadow = true;
    g.add(leaf);
    // 수송기 높이는 그림자 범위 밖이라, 걸러지지 않게 해야 그림자 셰이더까지 만들어진다
    g.traverse((o) => (o.frustumCulled = false));
    this.warm = g;
    this.scene.add(g);
  }

  /** 헬멧을 쓴 사람이 처치됨 — 쓰러지는 순간 헬멧이 튕겨 나간다 (G2c-2b) */
  popHelmet(id: number, trait: string | null): void {
    const pm = this.players.get(id);
    if (pm) pm.pop = { trait, at: this.time };
  }
  private pops: HelmetPops | null = null;

  /** helmets: 지금 헬멧을 쓴 사람 → 특성 (GameState.helmets) */
  updatePlayers(dt: number, list: RenderPlayer[], localId: number | null, held: HeldInfo[], firstPerson: boolean, helmets?: ReadonlyMap<number, string | null>): void {
    this.pops?.update(dt, this.mapRef);
    if (localId !== this.localId && this.localId !== null) this.players.get(this.localId)?.human.setOpacity(1);
    this.localId = localId;
    const chuteAlt = this.data.match.player.parachuteAltitude;
    const near: { pm: PlayerMesh; d2: number }[] = [];
    for (const rp of list) {
      const pm = this.players.get(rp.id);
      if (!pm) continue;
      const g = pm.group;
      const life = rp.life;
      if (pm.shieldRing) pm.shieldRing.visible = false; // 아래에서 다시 켬 (몸을 안 그리는 프레임에 남지 않게 — 링은 root 에 따로)
      const hideSelf = firstPerson && rp.id === localId && life === 2;
      // 수송기 안에서는 숨김. 땅 위 사람은 멀면(안개 너머) 그리지 않는다, 쓰러진 몸은 더 가까이서만
      const d2 = (rp.x - this.camera.position.x) ** 2 + (rp.z - this.camera.position.z) ** 2;
      const viewFar = Math.min(400, this.profile.viewDistance);
      const far = life === 3 ? d2 > 150 * 150 : life === 2 && d2 > viewFar * viewFar;
      g.visible = life !== 0 && !hideSelf && !far;
      // 쓰러진 시간: 살아 있다가 쓰러지면 0 부터, 처음 볼 때 이미 쓰러져 있으면 다 끝난 것으로 (RC-029)
      if (life === 3) pm.human.deathT = pm.prevLife === 3 ? pm.human.deathT + dt : pm.prevLife === undefined ? 99 : 0;
      // 쓰러지는 순간 처치 사건의 밀기가 있으면 날아가기 시작 (멀리 있거나 오래된 밀기는 그냥 쓰러짐)
      if (life === 3 && pm.prevLife === 2 && pm.knock && this.time - pm.knock.at < 1.5 && d2 < 150 * 150) {
        const k = pm.knock;
        const sp = k.kind === 'boom' ? RAGDOLL.boomSpeed : k.kind === 'melee' ? RAGDOLL.meleeSpeed : RAGDOLL.gunSpeed[0] + (RAGDOLL.gunSpeed[1] - RAGDOLL.gunSpeed[0]) * k.power;
        pm.rag = startRagdoll(rp.x, rp.alt + RAGDOLL.centerY, rp.z, k.dx, k.dz, sp, k.kind === 'boom' ? RAGDOLL.boomUp : RAGDOLL.gunUp, k.kind === 'boom' ? RAGDOLL.maxBoom : RAGDOLL.maxGun, rp.pose === 2 ? Math.PI / 2 : 0); // 엎드린 몸은 엎드린 채(+π/2) 시작
      }
      if (pm.pop && this.time - pm.pop.at > 1.5) pm.pop = undefined;
      if (life === 3 && pm.prevLife === 2 && pm.pop) {
        // 직전 프레임에 머리 위에 보이던 자리에서 (안 보였으면 — 1인칭 내 몸·멀리 — 튕기지 않음)
        const from = d2 < 80 * 80 && pm.shown ? pm.human.helmetWorld() : null;
        if (from) (this.pops ??= new HelmetPops(this.root)).add(pm.pop.trait, from, pm.knock?.dx ?? 0, pm.knock?.dz ?? 0, pm.human.outlined);
      }
      if (life === 3) pm.pop = undefined;
      pm.shown = g.visible;
      if (life !== 3) {
        pm.rag = undefined;
        if (life !== 2) pm.knock = undefined;
      } else pm.knock = undefined;
      pm.prevLife = life;
      const moved = pm.seen ? Math.hypot(rp.x - pm.lastX, rp.z - pm.lastZ) : 0;
      pm.prevX = pm.lastX;
      pm.prevZ = pm.lastZ;
      pm.lastX = rp.x;
      pm.lastZ = rp.z;
      pm.seen = true;
      pm.human.landT = life === 2 ? pm.human.landT + dt : 99;
      if (!g.visible) continue;
      // 거리별 상세도: 멀면 가벼운 판, 가까우면 고해상 후보 (경계에 여유를 둬 깜빡이지 않게)
      const hu = pm.human;
      const far2 = hu.lod === 2 ? LOD_FAR_IN : LOD_FAR_OUT;
      const near2 = hu.lod === 0 ? LOD_NEAR_OUT : LOD_NEAR_IN;
      if (d2 > far2 * far2) hu.setLod(2);
      else if (d2 < near2 * near2) near.push({ pm, d2 });
      else hu.setLod(1);
      g.position.set(rp.x, rp.alt, rp.z);
      // 병맛 장비 연출 (RC-065): 효과가 발동 중이면 무지개 꼬리, 반짝 신발·형광 안전모는 반짝임
      if (rp.fx && life === 2) {
        this.fxClock += dt;
        if (rp.fx & 1 && moved > 0.01) this.fx.trail(rp.x, rp.alt + 0.5, rp.z, new THREE.Color().setHSL((this.fxClock * 1.5) % 1, 0.9, 0.6).getHex());
        if (rp.fx & 2 && Math.floor(this.fxClock * 6) !== Math.floor((this.fxClock - dt) * 6)) this.fx.trail(rp.x, rp.alt + (rp.pose === 2 ? 0.4 : 1.9), rp.z, 0xfff27a, 0.25);
        // 착지 보호: 몸 둘레를 도는 푸른 빛 알갱이 (초당 16개). 알갱이 칸(48)을 같이 쓰므로 가까운(40m) 사람만 — 봇 수십 명이 같이 내리면 넘침
        if (rp.fx & 16 && d2 < 40 * 40) {
          const t0 = pm.shieldT ?? 0;
          const t1 = (pm.shieldT = t0 + dt);
          if (Math.floor(t1 * 16) !== Math.floor(t0 * 16)) {
            const a = t1 * 7 + rp.id;
            this.fx.trail(rp.x + Math.sin(a) * 0.55, rp.alt + 0.3 + ((t1 * 1.7) % 1.5), rp.z + Math.cos(a) * 0.55, 0x1e9bff, 0.5);
          }
        }
      }
      // 착지 보호 바닥 링 (RC-128, 리뷰 "낮 배경에서 알갱이가 연함"): 진한 파랑, 남은 시간만큼 줄어듦.
      // 몸(group)이 아니라 root 에 따로 둔다 — 엎드리면 group 이 돌아 링이 세로로 서는 것을 막음. 60m 안·차에 안 탔을 때만
      const shieldOn = !!(rp.fx && rp.fx & 16) && life === 2 && !rp.ride && d2 < 60 * 60;
      if (shieldOn && !pm.shieldRing) {
        pm.shieldRing = new THREE.Mesh(SHIELD_RING_GEO, keepPostKind(new THREE.MeshBasicMaterial({ color: 0x1e9bff, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide })));
        pm.shieldRing.rotation.x = -Math.PI / 2;
        pm.shieldRing.renderOrder = 2;
        this.root.add(pm.shieldRing);
      }
      if (pm.shieldRing) {
        pm.shieldRing.visible = shieldOn;
        if (shieldOn) {
          pm.shieldRing.position.set(rp.x, rp.alt + 0.06, rp.z);
          const k = Math.max(0, Math.min(1, rp.shield ?? 1));
          pm.shieldRing.scale.setScalar(0.55 + 0.45 * k);
          (pm.shieldRing.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.35 * (0.5 + 0.5 * Math.sin(this.time * 8));
        }
      }
      // 달릴 때는 몸이 달리는 방향을 본다 (RC-058 — 조준 방향과 최대 45° 차이, 서버 판정은 그대로 조준 방향)
      const v = dt > 0 ? moved / dt : 0;
      // 조준 방향은 그대로 바로 따르고, 달릴 때 더하는 각도(움직이는 방향 − 조준 방향)만 부드럽게 — 몸이 판정 캡슐보다 늦게 돌지 않게
      let wantOff = 0;
      if (life === 2 && v > SPRINT_TURN_SPEED && rp.pose === 0 && !rp.ride) {
        const mvYaw = Math.atan2(rp.x - pm.prevX, rp.z - pm.prevZ);
        const diff = Math.atan2(Math.sin(mvYaw - rp.yaw), Math.cos(mvYaw - rp.yaw));
        wantOff = Math.max(-SPRINT_TURN_MAX, Math.min(SPRINT_TURN_MAX, diff));
      }
      pm.sprintOff = (pm.sprintOff ?? 0) + (wantOff - (pm.sprintOff ?? 0)) * Math.min(1, dt * 10);
      g.rotation.set(0, rp.yaw + pm.sprintOff, 0);
      // 낙하산 고도는 발밑 땅 기준 (서버 movement.ts 와 같음 — RC-082)
      const relAlt = life === 1 && this.mapRef ? rp.alt - terrainAt(this.mapRef, rp.x, rp.z) : rp.alt;
      // 폭발에 날아가는 중 (S3·S4): 발밑 바닥보다 1.5m 넘게 떠 있으면 팔다리를 허우적 (점프는 약 1m 라 안 걸림)
      const flying = life === 2 && !rp.ride && this.mapRef !== null && rp.alt - groundHeight(this.mapRef, rp.x, rp.z, 0.3, rp.alt + 0.05, 0) > 1.5;
      if (flying) pm.human.flail = 1;
      // 스스로 쓰러짐 (RC-148): 앞으로 풀썩(가속하며 넘어감) → 바닥에서 살짝 튀고 → 누운 채 허우적, 일어날 땐 벌떡
      const flop = life === 2 && !rp.ride && ((rp.fx ?? 0) & FLOP_FX) !== 0;
      pm.flopT = flop ? ((pm.flopT ?? -1) < 0 ? 0 : pm.flopT! + dt) : -1;
      pm.flopE = flop ? Math.min(1, (pm.flopT / FLOP_FALL_SEC) ** 2) : Math.max(0, (pm.flopE ?? 0) - dt / FLOP_STAND_SEC);
      if (flop && !flying) pm.human.flail = pm.flopT < FLOP_FALL_SEC + FLOP_BOUNCE_SEC ? FLOP_FLAIL[0] : FLOP_FLAIL[1];
      const pose: Pose = flying || flop ? 'ragdoll' : life === 3 ? (pm.rag ? 'ragdoll' : 'dead') : life === 1 ? (relAlt < chuteAlt ? 'chute' : 'fall') : 'ground';
      pm.chute.visible = pose === 'chute';
      if (pose === 'chute') {
        // 펴짐: 접힌 천이 0.6초 동안 '펑' 퍼진다. 처음 볼 때 이미 낮게 내려와 있으면 다 편 채로
        pm.chuteT = pm.chuteT < 0 ? (relAlt < chuteAlt - 6 ? 9 : 0) : pm.chuteT + dt;
        const o = chuteOpen(pm.chuteT);
        pm.chute.scale.set(o, 0.35 + 0.65 * o, 0.6 + 0.4 * o);
        pm.chute.position.y = (1 - o) * 1.2;
        pm.chute.rotation.z = Math.sin(this.time * 1.3 + rp.id) * 0.07;
        pm.chute.rotation.x = Math.sin(this.time * 0.9 + rp.id * 2) * 0.05;
      } else pm.chuteT = -1;
      pm.label.visible = rp.id !== localId && life === 2;
      pm.human.setArmor(rp.armor > 0 && life !== 3);
      if (life === 3) pm.human.loseHelmet();
      else pm.human.setHelmet(pm.pop ? pm.pop.trait : helmets?.get(rp.id));
      // 운전자는 두 손으로 손잡이를 잡는다 — 든 것을 숨김
      const h = life === 2 && !flying && !flop && rp.ride !== 1 && rp.ride !== 3 ? held[rp.weapon] : undefined;
      pm.human.setHeld((h?.kind ?? null) as HeldKind, h?.id ?? null, h?.color ?? null);
      pm.human.stance = life === 2 && rp.ride !== 3 ? rp.pose : 0;
      pm.human.seated = life === 2 && rp.ride === 3;
      if (life === 3 && pm.rag) {
        // 날아가는 몸: 몸 가운데(rag)를 중심으로 구르게 — 발 위치 = 가운데 − 회전한 (0, centerY, 0)
        const r = pm.rag;
        stepRagdoll(r, dt, this.mapRef);
        pm.human.flail = r.rest ? 0 : Math.min(1, Math.hypot(r.vx, r.vy, r.vz) / 4);
        g.rotation.set(r.rx, r.yaw, 0, 'YXZ');
        const c = RAGDOLL.centerY;
        g.position.set(r.x - Math.sin(r.yaw) * Math.sin(r.rx) * c, r.y - Math.cos(r.rx) * c, r.z - Math.cos(r.yaw) * Math.sin(r.rx) * c);
        pm.human.fadeDead(0.02);
      } else if (life === 3) {
        // 주저앉은 뒤(DEATH_KNEEL) 옆으로 기울며 눕는다 — 가속하듯 (DEATH_TIME 에 끝)
        const t = Math.max(0, Math.min(1, (pm.human.deathT - DEATH_KNEEL) / (DEATH_TIME - DEATH_KNEEL)));
        const e = t * t;
        g.rotation.set(-Math.PI / 2 * e, rp.yaw, 0.5 * e * (1 - e) * 4 * 0.25, 'YXZ');
        g.position.y = rp.alt + 0.15 * e;
        pm.human.fadeDead(0.02);
      } else if (life === 2 && !rp.ride && (pm.flopE ?? 0) > 0) {
        // 스스로 쓰러짐: 엎드림과 같은 자리(판정 캡슐과 맞게)에 눕힌다 — 엎드려 있었으면 더 많이 누운 쪽
        const pw = pm.human.proneW;
        const e = Math.max(pm.flopE!, pw * pw * (3 - 2 * pw));
        const bt = (pm.flopT ?? -1) - FLOP_FALL_SEC;
        const bounce = bt > 0 && bt < FLOP_BOUNCE_SEC ? FLOP_BOUNCE_M * Math.sin((Math.PI * bt) / FLOP_BOUNCE_SEC) : 0;
        g.rotation.set((Math.PI / 2) * e, rp.yaw, 0, 'YXZ');
        const back = PRONE_BACK * e;
        g.position.set(rp.x - Math.sin(rp.yaw) * back, rp.alt + PRONE_LIFT * e + bounce, rp.z - Math.cos(rp.yaw) * back);
      } else if (pose === 'fall') {
        g.rotation.set(Math.PI / 2.3, rp.yaw, 0, 'YXZ');
      } else if (pose === 'ground' && pm.human.proneW > 0) {
        // 엎드리기 (RC-054): 몸 전체를 앞으로 눕히고, 발 대신 몸 가운데가 서 있던 자리에 오게 뒤로 민다
        const pw = pm.human.proneW;
        const e = pw * pw * (3 - 2 * pw);
        g.rotation.set((Math.PI / 2) * e, rp.yaw, 0, 'YXZ');
        const back = PRONE_BACK * e;
        g.position.set(rp.x - Math.sin(rp.yaw) * back, rp.alt + PRONE_LIFT * e, rp.z - Math.cos(rp.yaw) * back);
      }
      // 총 내밀기 (RC-167): 서버가 알려 준 비트, 또는 방금 쏜 것을 봄(비트는 보간만큼 늦게 옴)
      pm.human.gunUp = ((rp.fx ?? 0) & AIM_BIT) !== 0 || rp.pose === 2 || this.time < (pm.shotUntil ?? 0);
      pm.human.grip = life === 2 && rp.ride === 1 ? this.cartGrip() : null;
      pm.human.animate(dt, life === 2 && rp.ride !== 2 && rp.ride !== 3 ? moved : 0, pose, rp.pitch);
    }
    // 피격 부위 디버그 (개발 서버 ?hitbox, RC-056)
    if (this.hitboxDebug) {
      const people = list.filter((rp) => rp.life === 2).map((rp) => ({ x: rp.x, z: rp.z, alt: rp.alt, yaw: rp.yaw, pitch: rp.pitch, pose: rp.pose, held: (held[rp.weapon]?.kind === 'gun' ? gunShape(((rp.fx ?? 0) & AIM_BIT) !== 0, rp.pose) : 'other') as HeldShape }));
      this.hitboxDebug.update(people, this.camera.position, hitboxConfig(this.data.match.player));
    }
    // 가까운 후보 중 가장 가까운 LOD_NEAR_MAX 명만 고해상
    near.sort((a, b) => a.d2 - b.d2);
    near.forEach((n, i) => n.pm.human.setLod(i < LOD_NEAR_MAX ? 0 : 1));
    this.fp.tick(dt);
    // 외곽선: 중간은 먼 판(LOD 2) 빼고 모두, 낮음은 가까운 고해상(LOD 0)만, 높음도 캐릭터는 껍데기(중간과 같은 굵기 — 사용자 요청 RC-142, 껍데기는 깊이 외곽선에서 빠져 겹치지 않음)
    const ol = this.olMode;
    for (const pm of this.players.values()) pm.human.setOutline(ol === 'near' ? pm.human.lod === 0 : ol !== 'off' && pm.human.lod < 2);
  }

  /** 1인칭 손에 든 것 */
  setViewModel(visible: boolean, held: HeldInfo | null): void {
    this.fp.setHeld(visible, held?.kind === 'gun' ? { kind: 'gun', color: held.color } : held?.kind === 'melee' ? { kind: 'melee', id: held.id } : held?.kind === 'fists' ? { kind: 'fists' } : null);
  }

  /** 누군가 주먹·근접 공격을 했다 */
  attack(playerId: number, local: boolean): void {
    this.players.get(playerId)?.human.attack();
    if (local) this.fp.attack();
  }

  /** 3D 위치 → 화면 좌표(px). on: 카메라 앞이고 화면 안 */
  project(x: number, y: number, z: number): { x: number; y: number; on: boolean } {
    const v = this._proj.set(x, y, z).project(this.camera);
    const W = window.innerWidth;
    const H = window.innerHeight;
    return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H, on: v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 };
  }
  private readonly _proj = new THREE.Vector3();

  /** 내 사격: 1인칭 반동 + 카메라 흔들림(무기별 세기 × 설정, RC-031) */
  kick(weapon?: string): void {
    this.fp.kick();
    this.shake = Math.min(1.2, this.shake + (SHAKE_BY_WEAPON[weapon ?? ''] ?? 0.3) * fxSettings.shake);
  }

  /** 착지 뒤 지난 시간(초): 내 카메라가 살짝 내려갔다 올라온다 */
  private landDip = 99;

  /**
   * 누군가 땅에 닿았다 (RC-034): 착지 자세 + 가까우면 먼지(dustColor = 땅 색). 나면 카메라도 살짝 내려앉는다
   */
  landed(id: number, dustColor: number, local: boolean): void {
    const pm = this.players.get(id);
    if (!pm) return;
    pm.human.landT = 0;
    const p = pm.group.position;
    if ((p.x - this.camera.position.x) ** 2 + (p.z - this.camera.position.z) ** 2 < 150 * 150) this.fx.dust(p.x, p.y, p.z, dustColor);
    if (local) this.landDip = 0;
  }

  /** 카트 손잡이 (운전자 발 기준, 앞 +z): 운전석은 카트 가운데에서 seatsAt[0].forward 만큼 (데이터), 손잡이는 모델 위치 */
  private grip: [THREE.Vector3, THREE.Vector3] | null = null;
  private cartGrip(): [THREE.Vector3, THREE.Vector3] {
    if (!this.grip) {
      const f = HANDLE_Z - (this.data.match.vehicles?.kinds.cart?.seatsAt[0]?.forward ?? -0.85);
      this.grip = [new THREE.Vector3(HANDLE_HW * 0.7, HANDLE_Y, f), new THREE.Vector3(-HANDLE_HW * 0.7, HANDLE_Y, f)];
    }
    return this.grip;
  }

  /** 차 폭발 (RC-085): 섬광·연기·파편, 가까우면 카메라 흔들림 */
  explode(x: number, y: number, z: number): void {
    const d2 = (x - this.camera.position.x) ** 2 + (z - this.camera.position.z) ** 2;
    if (d2 > 250 * 250) return;
    this.fx.flash(new THREE.Vector3(x, y + 0.6, z), true);
    for (let i = 0; i < 4; i++) this.fx.dust(x + Math.sin(i * 1.7) * 0.8, y + 0.2 + i * 0.3, z + Math.cos(i * 1.7) * 0.8, i % 2 ? 0x3a3632 : 0x6b625a);
    this.fx.impact(x, y + 0.5, z, false, 18);
    if (d2 < 30 * 30) this.shake = Math.min(1.5, this.shake + (1 - Math.sqrt(d2) / 30) * 1.2 * fxSettings.shake);
  }

  /** 내 낙하산이 펴지는 순간: 덜컹 */
  chuteJolt(): void {
    this.shake = Math.min(1.2, this.shake + 0.45 * fxSettings.shake);
  }

  /** 카메라 흔들림: 위치는 그대로, 방향만 아주 살짝 (감쇠) + 착지 내려앉기 */
  private applyShake(dt: number): void {
    const dip = landCrouch(this.landDip);
    this.landDip += dt;
    if (dip > 0) this.camera.position.y -= 0.16 * dip * fxSettings.shake;
    if (this.shake < 0.002) return;
    const k = this.shake;
    this.camera.rotateX((Math.random() - 0.3) * 0.022 * k);
    this.camera.rotateY((Math.random() - 0.5) * 0.014 * k);
    this.camera.rotateZ((Math.random() - 0.5) * 0.01 * k);
    this.shake = decayShake(this.shake, dt);
  }

  updateWorld(dt: number, plane: { x: number; z: number; t: number; yaw: number }, zone: { x: number; z: number; r: number; toX: number; toZ: number; toR: number }): void {
    this.time += dt;
    this.fx.update(dt);
    if (this.plane) {
      this.plane.visible = plane.t < 1;
      this.plane.position.set(plane.x, this.data.match.plane.altitude + 4, plane.z);
      this.plane.rotation.y = plane.yaw;
      if (this.plane.visible) this.aircraft?.update(dt);
    }
    if (this.zoneWall) {
      // 섬을 다 덮는 동안은(바다 위에 서 있음) 그리지 않는다
      this.zoneWall.visible = zone.r < this.mapHalf * Math.SQRT2;
      this.zoneWall.position.x = zone.x;
      this.zoneWall.position.z = zone.z;
      this.zoneWall.scale.set(Math.max(zone.r, 0.01), 1, Math.max(zone.r, 0.01));
    }
    if (this.nextRing) {
      this.nextRing.visible = zone.toR < zone.r - 0.5;
      const key = `${zone.toX},${zone.toZ},${zone.toR}`;
      if (this.nextRing.visible && key !== this.nextRingKey && this.mapRef) {
        this.nextRingKey = key;
        this.nextRing.geometry.dispose();
        this.nextRing.geometry = ringRibbon(this.mapRef, zone.toX, zone.toZ, Math.max(zone.toR, 0.01));
      }
    }
    // 아이템은 수가 많아 가까운 것만 묶음으로 그린다 (RC-107)
    this.items.update(this.time, this.camera.position.x, this.camera.position.z);
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i]!;
      t.life -= dt;
      (t.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, t.life / 0.09);
      if (t.life <= 0) {
        this.root.remove(t.line);
        t.line.geometry.dispose();
        (t.line.material as THREE.Material).dispose();
        this.tracers.splice(i, 1);
      }
    }
  }

  /** 3인칭 카메라: 대상 뒤 위쪽에서 앞을 본다 */
  private camDist: number = CAMERA.distance;
  private readonly sky = new Sky();
  readonly perf = new PerfOverlay();
  private post: PostFx | null = null;
  private postLoading = false;
  private wantPost: { ao: boolean; outline: boolean } | null = null;
  private olMode: OutlineMode = 'off';
  private profile!: QualityProfile;
  private lastFrame = performance.now();
  /** 해 방향에 수직인 두 축 (그림자 카메라 1칸 맞춤용) */
  private readonly sunRight = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), SUN_DIR).normalize();
  private readonly sunUp = new THREE.Vector3().crossVectors(SUN_DIR, this.sunRight).normalize();
  private readonly sunTmp = new THREE.Vector3();
  private trees: Trees | null = null;
  private foliage: Foliage | null = null;
  private groundMask: GroundMask | null = null;
  private roads: { x: number; z: number }[][] = [];
  /** 1인칭 손 (first_person.ts) */
  private readonly fp = new FirstPersonRig();
  private bobPhase = 0;
  private fov = 70;
  /** 피격 부위 캡슐 표시 — 개발 서버에서 주소에 ?hitbox (RC-056) */
  private readonly hitboxDebug = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('hitbox') ? new HitboxDebug(this.scene) : null;
  /** 내 자세만큼 카메라를 낮춘다 (서 있을 때 눈높이 − 자세 눈높이, 부드럽게 — main 이 정한다, RC-054) */
  viewDrop = 0;

  /** 1인칭: 눈높이에서 pitch 각도(라디안)로 본다. moving 이면 화면이 살짝 흔들린다 */
  updateFirstPerson(x: number, z: number, alt: number, yaw: number, pitch: number, dt: number, moveSpeed: number, sprinting: boolean, ads = false): void {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    this.bobPhase += dt * moveSpeed * 1.7;
    const bob = moveSpeed > 0.3 ? Math.sin(this.bobPhase * 2) * 0.03 * Math.min(1, moveSpeed / 4.5) : 0;
    const eye = alt + this.data.match.player.eyeHeight - this.viewDrop + bob;
    this.camera.position.set(x + fx * 0.15, eye, z + fz * 0.15);
    const cp = Math.cos(pitch);
    this.camera.lookAt(x + fx * 0.15 + fx * cp * 10, eye + Math.sin(pitch) * 10, z + fz * 0.15 + fz * cp * 10);
    this.setNear(CAMERA.firstPersonNear);
    this.fp.setSkin(this.localId !== null ? this.players.get(this.localId)?.human : undefined);
    this.fp.update(dt, yaw, pitch, moveSpeed, sprinting, ads);
    // 1인칭은 설정을 **가로** 시야각으로 (RC-102): 55 → 가로 100°(예전 1인칭이 상한에 걸려 보이던 값), 1 올릴 때마다 +1.2° (45 → 88°, 70 → 118°).
    // 세로로 바꿔 넣으므로 화면 비율(휴대폰 가로·넓은 창)과 상관없이 전 구간이 달라진다. 달리기는 가로 +8°(상한 120°)
    // 조준(RC-103): 가로 시야각 adsHFov 로 확대 (설정과 무관)
    const hDeg = ads ? CAMERA.adsHFov : Math.min(CAMERA.maxHorizontalFov, CAMERA.firstPersonHFov + (cameraSettings.fov - CAMERA.fov) * CAMERA.firstPersonHFovPerDeg + (sprinting && moveSpeed > 5 ? CAMERA.firstPersonSprintHAdd : 0));
    const vDeg = Math.min(CAMERA.maxVerticalFov, (2 * Math.atan(Math.tan((hDeg * Math.PI) / 360) / this.camera.aspect) * 180) / Math.PI);
    this.setFov(vDeg, dt);
    this.applyShake(dt);
    this.placeSun(x, alt, z);
  }

  /** 카메라 near: 1인칭은 아주 가깝게(벽에 붙어도 손이 안 잘리게), 3인칭은 기본 */
  private setNear(near: number): void {
    if (this.camera.near === near) return;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
  }

  /**
   * base = 이 시점의 평소 시야각. 세로 화면에서 넓히는 배율을 평소 시야각으로 정하고 target 에 곱한다 —
   * 그래야 조준(target 이 작아짐)할 때 세로 화면에서도 확대된다 (RC-057, 예전엔 넓히기가 조준 확대를 지웠음)
   */
  private setFov(target: number, dt: number, base = target): void {
    const widen = clampVerticalFov(base, this.camera.aspect, CAMERA.maxHorizontalFov, CAMERA.minHorizontalFov, CAMERA.maxVerticalFov) / base;
    target = clampVerticalFov(target * widen, this.camera.aspect, CAMERA.maxHorizontalFov);
    if (widen > 1) target = Math.min(target, CAMERA.maxVerticalFov);
    this.fov += (target - this.fov) * blend(CAMERA.blendRate, dt);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** 숄더뷰 상태: 조준 전환(0~1), 어깨 좌우(−1~1), 실제 뒤 거리·어깨 오프셋 */
  private aimBlend = 0;
  private shoulderBlend = 1;
  private shoulderSide = 1;
  /** 카메라 흔들림 세기 (RC-031) */
  private shake = 0;
  private readonly fx = new Fx();
  private camSide: number = CAMERA.shoulder;
  private localId: number | null = null;
  /** 카메라에 가까워 반투명하게 만든 나무 잎 (인스턴스 번호) */

  /** 어깨 좌우 전환 (터치 버튼) */
  toggleShoulder(): void {
    this.shoulderSide = -this.shoulderSide;
  }

  /** 왼쪽(Q)·오른쪽(E) 어깨 시점으로 (RC-029). 이미 그쪽이면 false */
  setShoulder(left: boolean): boolean {
    const side = left ? -1 : 1;
    if (this.shoulderSide === side) return false;
    this.shoulderSide = side;
    return true;
  }

  get shoulderIsLeft(): boolean {
    return this.shoulderSide < 0;
  }

  /** 지금 화면 시야각 비율 (조준 감도 맞춤용): 평소 시야각 대비 현재 시야각의 tan 비 */
  get zoomRatio(): number {
    const rad = Math.PI / 360;
    return Math.tan(this.camera.fov * rad) / Math.tan(cameraSettings.fov * rad);
  }

  /**
   * 3인칭 (RC-026 숄더뷰). 땅: 머리 높이를 중심으로 오른쪽(또는 왼쪽) 어깨 너머에서 조준 방향과 나란히 본다
   * → 화면 중앙(조준점)이 어깨 너머, 캐릭터는 화면 왼쪽 아래. 우클릭 조준이면 더 가깝고 좁게.
   * 벽·장애물에 막히면 앞으로 당기고(즉시), 풀리면 천천히 돌아간다. 수치는 camera_config.ts + 설정.
   * 공중·수송기: 멀리 뒤에서 내려다본다(기존과 같음).
   */
  updateCamera(map: MapData, x: number, z: number, alt: number, yaw: number, pitch: number, mode: 'ground' | 'air' | 'plane', dt = 0, sprinting = false, aiming = false): void {
    const C = CAMERA;
    const ground = mode === 'ground';
    this.aimBlend += ((ground && aiming ? 1 : 0) - this.aimBlend) * blend(C.blendRate, dt);
    this.shoulderBlend += (this.shoulderSide - this.shoulderBlend) * blend(C.shoulderRate, dt);
    const k = this.aimBlend;
    const fov = cameraSettings.fov + (C.aimFov - cameraSettings.fov) * k + (sprinting && k < 0.5 ? C.sprintFovAdd : 0);
    this.setFov(fov, dt, cameraSettings.fov);
    this.setNear(C.thirdPersonNear);
    if (ground) {
      const ray: RayFn = (ox, oy, oz, dx, dy, dz, max) => raycast(map, ox, oy, oz, dx, dy, dz, max);
      // 카메라를 조금 더 올린다(천장이 낮으면 그만큼만) — 방향은 그대로라 조준점은 맞고 캐릭터만 화면 아래로
      const head = alt + C.height - this.viewDrop;
      const lift = Math.max(0, Math.min(cameraSettings.lift, ray(x, head, z, 0, 1, 0, cameraSettings.lift + 0.3) - 0.3));
      const pivot = { x, y: head + lift, z };
      // 세로 화면(RC-057): 조금 멀리·덜 옆으로 — 캐릭터가 아래 버튼·무기 줄을 덜 가림
      const portrait = this.camera.aspect < 1;
      this.rideDistNow += (this.rideDist - this.rideDistNow) * blend(C.blendRate, dt);
      const baseDist = cameraSettings.distance * (portrait ? C.portraitDistanceMul : 1) + this.rideDistNow;
      const aimDist = portrait ? Math.max(C.aimDistance, C.portraitAimDistance) : C.aimDistance;
      const wantDist = baseDist + (aimDist - baseDist) * k;
      const sideMul = portrait ? C.portraitShoulderMul : 1;
      // 벽에 많이 당겨졌을수록 어깨를 더 벌린다 (지난 프레임 거리 기준)
      const pulled = Math.max(0, Math.min(1, 1 - this.camDist / wantDist));
      const wantSide = ((cameraSettings.shoulder + (C.aimShoulder - cameraSettings.shoulder) * k) * sideMul + C.closeShoulderAdd * pulled) * this.shoulderBlend;
      const s = solveShoulder({ pivot, yaw, pitch, distance: wantDist, shoulder: wantSide, ray, margin: C.wallMargin, probe: C.probeRadius, minDistance: C.minDistance, groundClearance: C.groundClearance });
      // 막히면 아주 빠르게(약 0.06초) 부드럽게 당기되 벽 앞 여유보다 뒤로는 절대 안 간다, 풀리면 천천히 (조준 전환 중에는 전환 속도로)
      const back = Math.max(C.returnRate, C.blendRate * (k > 0.01 && k < 0.99 ? 1 : 0));
      if (s.distance < this.camDist) this.camDist = Math.min(this.camDist + (s.distance - this.camDist) * blend(C.pullRate, dt), s.distance + C.wallMargin * 0.9);
      else this.camDist += (s.distance - this.camDist) * blend(back, dt);
      this.camSide = Math.abs(s.side) < Math.abs(this.camSide) ? s.side : this.camSide + (s.side - this.camSide) * blend(C.returnRate * 2, dt);
      const p = cameraPosition(pivot, yaw, pitch, this.camSide, this.camDist, alt + C.groundClearance);
      // 비탈 뒤로 카메라가 땅에 묻히지 않게 (지형 — RC-082. RC-083 부터 광선도 지형을 보지만 어깨 옆 이동은 광선 밖이라 그대로 둠)
      if (map.heights) p.y = Math.max(p.y, terrainAt(map, p.x, p.z) + C.groundClearance);
      const f = forward(yaw, pitch);
      this.camera.position.set(p.x, p.y, p.z);
      this.camera.lookAt(p.x + f.x * 10, p.y + f.y * 10, p.z + f.z * 10);
      const f01 = Math.max(0, Math.min(1, (this.camDist - C.fadeEnd) / (C.fadeStart - C.fadeEnd)));
      this.setSelfFade(C.fadeOpacity + (1 - C.fadeOpacity) * f01);
      this.fadeLeavesNear(p, pivot);
    } else {
      // 수송기·낙하: 비행기(또는 내 캐릭터)를 화면 가운데에 두고 마우스로 그 둘레를 돈다 (RC-029).
      // 전에는 바라보는 점이 비행기보다 아래·앞에 고정이고 카메라 높이만 위아래 조준으로 바뀌어서, 마우스를 움직이면 비행기가 화면 밖으로 나갔다
      const plane = mode === 'plane';
      const target = { x, y: alt + (plane ? 4 : 1), z };
      const dist = plane ? C.planeOrbitDistance : C.airOrbitDistance;
      // 낙하 중에는 너무 내려다보지 않게 (펼친 낙하산이 캐릭터를 가린다)
      const op = Math.max(plane ? C.orbitPitch[0] : C.airOrbitMinPitch, Math.min(C.orbitPitch[1], pitch + C.orbitPitchOffset));
      const f = forward(yaw, op);
      let cy = target.y - f.y * dist;
      // 낙하산으로 땅 가까이 오면 카메라가 땅 밑으로 가지 않게
      const floor = target.y - raycast(map, x, target.y, z, 0, -1, 0, 300);
      cy = Math.max(cy, floor + 1, terrainAt(map, target.x - f.x * dist, target.z - f.z * dist) + 1);
      this.camDist = Math.min(dist, cameraSettings.distance);
      this.camera.position.set(target.x - f.x * dist, cy, target.z - f.z * dist);
      this.camera.lookAt(target.x, target.y, target.z);
      this.setSelfFade(1);
      this.fadeLeavesNear(null, null);
    }
    this.applyShake(dt);
    this.placeSun(x, alt, z);
  }

  /** 카메라가 아주 가까우면 내 캐릭터를 반투명하게 (앞이 가려지지 않게) */
  private setSelfFade(opacity: number): void {
    if (this.localId === null) return;
    this.players.get(this.localId)?.human.setOpacity(opacity);
  }

  /** 잎 반투명 (trees.ts) */
  private fadeLeavesNear(cam: { x: number; y: number; z: number } | null, pivot: { x: number; y: number; z: number } | null): void {
    this.trees?.fade(cam, pivot);
  }

  render(): void {
    if (this.warm) {
      this.warm.quaternion.copy(this.camera.quaternion);
      this.warm.position.set(0, 0, -4).applyQuaternion(this.camera.quaternion).add(this.camera.position);
    }
    // 보조 조명: 카메라 뒤 위쪽에서 카메라가 보는 쪽으로
    this.camera.getWorldDirection(this.fillDir);
    this.fill.position.copy(this.camera.position).addScaledVector(this.fillDir, -4).add(FILL_UP);
    this.fill.target.position.copy(this.camera.position).addScaledVector(this.fillDir, 10);
    const now = performance.now();
    const dt = Math.min(0.25, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.sky.update(dt, this.camera.position);
    this.foliage?.update(this.camera.position.x, this.camera.position.z);
    setPostTag(!!this.post?.opts.outline);
    this.renderer.info.reset();
    if (this.post) this.post.render();
    else this.renderer.render(this.scene, this.camera);
    this.perf.frame(dt, this.renderer.info);
  }
}

/** 땅 메시: 지형이 있으면 높이맵 격자 그대로 꼭짓점 높이를 준다 (판정과 같은 면 — RC-082). 없으면 평면 하나 */
function groundGeometry(map: MapData): THREE.BufferGeometry {
  const g = map.heights;
  if (!g) return new THREE.PlaneGeometry(map.size, map.size);
  const seg = g.n - 1;
  const geo = new THREE.PlaneGeometry(map.size, map.size, seg, seg);
  // 눕히기 전 로컬 (x, y) → 월드 (x, -y), 로컬 z → 월드 높이
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, terrainAt(map, pos.getX(i), -pos.getY(i)));
  geo.computeVertexNormals();
  return geo;
}

/** 땅을 따라가는 고리 띠 (안쪽 0.992r ~ r, 땅 위 0.3m — 평지면 예전처럼 0.08m) */
function ringRibbon(map: MapData, cx: number, cz: number, r: number): THREE.BufferGeometry {
  // 큰 고리는 더 잘게 (현 사이로 땅이 띠 위로 올라오지 않게 — 약 6m 마다 한 점)
  const SEG = Math.max(160, Math.min(1024, Math.ceil((Math.PI * 2 * r) / 6)));
  const lift = map.heights ? 0.3 : 0.08;
  const pos = new Float32Array((SEG + 1) * 2 * 3);
  for (let i = 0; i <= SEG; i++) {
    const a = (i / SEG) * Math.PI * 2;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    for (const [k, rr] of [[0, r * 0.992], [1, r]] as const) {
      const x = cx + c * rr;
      const z = cz + sn * rr;
      pos.set([x, terrainAt(map, x, z) + lift, z], (i * 2 + k) * 3);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < SEG; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  return geo;
}
