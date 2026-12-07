/**
 * three.js 3D 장면. 판정은 core 가 하고, 여기서는 보여 주기만 한다.
 * 모든 모델은 기본 도형으로 직접 만든 오리지널 로우폴리 스타일이다.
 */
import * as THREE from 'three';
import type { Item } from '../core/match.ts';
import { raycast, type MapData } from '../core/map.ts';
import { buildBuildingMeshes } from './buildings.ts';
import { createRng } from '../core/rng.ts';
import { DATA, type GameData, type SkinDef } from '../core/data.ts';
import { isTouch } from './platform.ts';
import { Humanoid, makeGun, makeMeleeModels, type HeldKind, type Pose, DEATH_KNEEL, DEATH_TIME } from './humanoid.ts';
import { applyQuality, qualityProfile, refreshMaterials, setupRenderer, skyEnvironment, SUN_DIR, tuneShadow, type QualityProfile } from './lighting.ts';
import { cameraSettings, canvasMsaa, fxSettings, gfxSettings, onGfxChange } from './settings.ts';
import type { GfxSettings } from './gfx_presets.ts';
import { HORIZON, Sky } from './sky.ts';
import { PerfOverlay } from './perf_overlay.ts';
import { FirstPersonRig } from './first_person.ts';
import type { PostFx } from './post.ts';
import { CAMERA } from './camera_config.ts';
import { Fx } from './fx.ts';
import { decayShake, SHAKE_BY_WEAPON } from './feedback.ts';
import { blend, cameraPosition, clampVerticalFov, forward, solveShoulder, type RayFn } from './camera_rig.ts';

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
  color: number;
}

const ITEM_HEIGHT = 0.35;
const FILL_UP = new THREE.Vector3(0, 6, 0);
const ITEM_DRAW_DIST2 = 120 * 120;

interface PlayerMesh {
  group: THREE.Group;
  human: Humanoid;
  chute: THREE.Mesh;
  label: THREE.Sprite;
  lastX: number;
  lastZ: number;
  seen: boolean;
  /** 지난 프레임 상태(0 수송기 · 1 낙하 · 2 땅 · 3 쓰러짐) — 쓰러지는 순간을 알아챈다 */
  prevLife?: number;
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
  private readonly items = new Map<number, THREE.Object3D>();
  private readonly tracers: Tracer[] = [];
  private plane: THREE.Group | null = null;
  private zoneWall: THREE.Mesh | null = null;
  private mapHalf = Infinity;
  private nextRing: THREE.Mesh | null = null;
  private readonly itemGeo = {
    weapon: new THREE.BoxGeometry(0.9, 0.18, 0.25),
    ammo: new THREE.BoxGeometry(0.35, 0.3, 0.25),
    armor: new THREE.BoxGeometry(0.55, 0.6, 0.2),
    heal: new THREE.BoxGeometry(0.4, 0.3, 0.4),
    melee: new THREE.BoxGeometry(0.08, 0.08, 0.9),
  };
  private readonly ringGeo = new THREE.RingGeometry(0.45, 0.6, 20);
  private readonly ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
  private readonly tracerMat = new THREE.LineBasicMaterial({ color: 0xffe28a, transparent: true, opacity: 0.9 });
  private time = 0;

  private readonly data: GameData;

  constructor(canvas: HTMLCanvasElement, data: GameData) {
    this.data = data;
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
    this.scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x6f7f4a, 0.9));
    this.sun = new THREE.DirectionalLight(0xfff1d6, 3.0);
    this.sun.castShadow = true;
    tuneShadow(this.sun);
    this.fill = new THREE.DirectionalLight(0xc4d6ff, 0.35);
    this.scene.add(this.fill, this.fill.target);
    const sc = this.sun.shadow.camera;
    sc.near = 1;
    sc.far = 260;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.root);
    this.scene.add(this.fx.root);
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
    fog.near = p.viewDistance * 0.28;
    this.sky.setCloudCount(p.clouds);
    this.scene.environment = p.environment ? skyEnvironment(this.renderer) : null;
    if (changed) refreshMaterials(this.scene);
    this.perf.setVisible(s.fps);
    this.setPostFx(p.ao);
    this.resize();
  }

  /** 주변광 차폐 후처리 켜고 끄기. 낮음·중간에서는 post.ts 를 아예 불러오지 않는다(따로 쪼갠 파일) */
  private setPostFx(on: boolean): void {
    this.wantPost = on;
    if (!on) {
      this.post?.dispose();
      this.post = null;
      return;
    }
    if (this.post || this.postLoading) return;
    this.postLoading = true;
    void import('./post.ts').then(({ PostFx }) => {
      this.postLoading = false;
      if (!this.wantPost || this.post) return;
      this.post = new PostFx(this.renderer, this.scene, this.camera);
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
  build(map: MapData, roster: { id: number; name: string; color: number; bot: boolean; skin?: string }[], items: Item[]): void {
    this.root.clear();
    this.players.clear();
    this.items.clear();
    this.tracers.length = 0;
    this.mapHalf = map.half;
    this.buildTerrain(map);
    this.buildObstacles(map);
    for (const r of roster) this.addPlayer(r.id, r.name, r.color, r.bot, r.skin ? DATA.economy.skins[r.skin] : undefined);
    for (const it of items) this.addItem(it);
    this.plane = this.makePlane();
    this.root.add(this.plane);
    const wallMat = new THREE.MeshBasicMaterial({ color: 0x3a8dff, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
    this.zoneWall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 160, 128, 1, true), wallMat);
    this.zoneWall.position.y = 70;
    this.root.add(this.zoneWall);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
    this.nextRing = new THREE.Mesh(new THREE.RingGeometry(0.992, 1, 160), ringMat);
    this.nextRing.rotation.x = -Math.PI / 2;
    this.nextRing.position.y = 0.08;
    this.root.add(this.nextRing);
  }

  private buildTerrain(map: MapData): void {
    // 바다 → 모래 → 풀밭. 풀밭 텍스처에 마을 흙길을 그린다.
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshLambertMaterial({ color: 0x2f7fb8 }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = -0.6;
    this.root.add(sea);
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(map.size + 24, map.size + 24), new THREE.MeshLambertMaterial({ color: 0xe6d29a }));
    sand.rotation.x = -Math.PI / 2;
    sand.position.y = -0.25;
    this.root.add(sand);

    const res = 2048;
    const cv = document.createElement('canvas');
    cv.width = cv.height = res;
    const g = cv.getContext('2d')!;
    g.fillStyle = '#6da84a';
    g.fillRect(0, 0, res, res);
    const rng = createRng(map.seed);
    for (let i = 0; i < 9000; i++) {
      const shade = rng.range(-18, 18);
      g.fillStyle = `rgb(${109 + shade},${168 + shade},${74 + shade * 0.6})`;
      g.fillRect(rng.range(0, res), rng.range(0, res), rng.range(2, 8), rng.range(2, 8));
    }
    const toPx = (v: number) => ((v + map.half) / map.size) * res;
    g.strokeStyle = '#b39a6b';
    g.lineWidth = 7;
    g.lineCap = 'round';
    // 마을끼리 잇는 흙길
    const towns = map.towns;
    for (let i = 0; i < towns.length; i++) {
      const a = towns[i]!;
      const b = towns[(i + 1) % towns.length]!;
      g.beginPath();
      g.moveTo(toPx(a.x), toPx(a.z));
      g.quadraticCurveTo(toPx((a.x + b.x) / 2 + rng.range(-30, 30)), toPx((a.z + b.z) / 2 + rng.range(-30, 30)), toPx(b.x), toPx(b.z));
      g.stroke();
    }
    for (const t of towns) {
      // 도시·공단은 아스팔트, 마을은 흙바닥
      g.fillStyle = t.kind === 'village' ? '#a99268' : t.kind === 'city' ? '#7d8084' : '#8c8a80';
      g.beginPath();
      g.arc(toPx(t.x), toPx(t.z), (t.r / map.size) * res, 0, Math.PI * 2);
      g.fill();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(map.size, map.size), new THREE.MeshLambertMaterial({ map: tex }));
    // 눕히면 텍스처 위쪽(캔버스 y=0)이 월드 -z 쪽이 되어 toPx 와 방향이 맞는다
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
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

    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.35, 1, 6), new THREE.MeshLambertMaterial({ color: 0x6b4a2f }), trees.length);
    const leaves = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 7), new THREE.MeshLambertMaterial({ color: 0xffffff }), trees.length);
    const leafColors = [0x3f7d3a, 0x4d8f3f, 0x356b34, 0x5a9a48];
    this.leaves = leaves;
    this.leafTrees = trees.map((t) => ({ x: t.x, z: t.z, h: t.h }));
    this.leafMatrices = [];
    this.fadedLeaves = new Set();
    this.leafGhosts = [];
    trees.forEach((t, i) => {
      const h = t.h;
      m.compose(p.set(t.x, h * 0.2, t.z), q.identity(), s.set(1, h * 0.4, 1));
      trunk.setMatrixAt(i, m);
      m.compose(p.set(t.x, h * 0.62, t.z), q.setFromAxisAngle(up, t.style), s.set(h * 0.28, h * 0.75, h * 0.28));
      leaves.setMatrixAt(i, m);
      this.leafMatrices.push(m.clone());
      leaves.setColorAt(i, new THREE.Color(leafColors[t.style % leafColors.length]!));
    });
    trunk.castShadow = leaves.castShadow = true;

    const rock = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0x8d8d86 }), rocks.length);
    rocks.forEach((r, i) => {
      if (r.shape !== 'circle') return;
      m.compose(p.set(r.x, r.h * 0.35, r.z), q.setFromAxisAngle(up, r.style * 1.3), s.set(r.r, r.h * 0.7, r.r));
      rock.setMatrixAt(i, m);
    });
    rock.castShadow = rock.receiveShadow = true;

    const crate = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xa0743f }), crates.length);
    crates.forEach((c, i) => {
      if (c.shape !== 'box') return;
      m.compose(p.set(c.x, c.h / 2, c.z), q.identity(), s.set(c.hw * 2, c.h, c.hd * 2));
      crate.setMatrixAt(i, m);
    });
    crate.castShadow = crate.receiveShadow = true;
    this.root.add(trunk, leaves, rock, crate);

    this.root.add(...buildBuildingMeshes(map));
  }

  private makePlane(): THREE.Group {
    const g = new THREE.Group();
    const mat = new THREE.MeshLambertMaterial({ color: 0xd8dde3 });
    const accent = new THREE.MeshLambertMaterial({ color: 0xe0a458 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.2, 18, 10), mat);
    body.rotation.x = Math.PI / 2;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(26, 0.4, 3.5), mat);
    wing.position.set(0, 0.4, 1);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(8, 0.3, 2), mat);
    tail.position.set(0, 0.8, -8);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.3, 3.5, 2.4), accent);
    fin.position.set(0, 2.4, -8);
    for (const x of [-6, 6]) {
      const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 3, 8), accent);
      engine.rotation.x = Math.PI / 2;
      engine.position.set(x, -0.4, 1.8);
      g.add(engine);
    }
    g.add(body, wing, tail, fin);
    return g;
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
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: true, transparent: true }));
    sp.scale.set(3, 0.6, 1);
    sp.position.y = 2.3;
    return sp;
  }

  private addPlayer(id: number, name: string, color: number, bot: boolean, outfit?: SkinDef): void {
    const group = new THREE.Group();
    // 봇이 기본 캐릭터면 티셔츠 색을 판마다 다르게 (100명이 모두 흰 티가 되지 않게, RC-029)
    const basic = DATA.economy.skins[DATA.economy.defaultSkin]!;
    const look = bot && (!outfit || outfit === basic) ? { ...basic, topColor: null } : outfit;
    const human = new Humanoid(id, color, look);
    const chute = new THREE.Mesh(
      new THREE.SphereGeometry(2.4, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2.6),
      new THREE.MeshLambertMaterial({ color: 0xf2f2f2, side: THREE.DoubleSide, emissive: color, emissiveIntensity: 0.3 }),
    );
    chute.position.y = 4.6;
    chute.visible = false;
    const label = this.makeLabel(name, color, bot);
    group.add(human.root, chute, label);
    group.visible = false;
    this.root.add(group);
    this.players.set(id, { group, human, chute, label, lastX: 0, lastZ: 0, seen: false });
  }

  addItem(it: Item): void {
    const def = this.data.items;
    const color =
      it.kind === 'weapon'
        ? def.weapons[it.ref]?.color
        : it.kind === 'ammo'
          ? def.ammo[it.ref as 'light']?.color
          : it.kind === 'armor'
            ? def.armor[it.ref]?.color
            : it.kind === 'melee'
              ? def.melee[it.ref]?.color
              : def.heals[it.ref]?.color;
    const g = new THREE.Group();
    const mesh = new THREE.Mesh(this.itemGeo[it.kind], new THREE.MeshLambertMaterial({ color: color ?? '#ffffff', emissive: color ?? '#ffffff', emissiveIntensity: 0.25 }));
    mesh.position.y = ITEM_HEIGHT;
    const ring = new THREE.Mesh(this.ringGeo, this.ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    g.add(mesh, ring);
    g.position.set(it.x, it.y, it.z);
    g.userData.phase = it.id * 0.7;
    this.root.add(g);
    this.items.set(it.id, g);
  }

  removeItem(id: number): void {
    const g = this.items.get(id);
    if (!g) return;
    this.root.remove(g);
    ((g.children[0] as THREE.Mesh).material as THREE.Material).dispose();
    this.items.delete(id);
  }

  /** 총알 궤적. 판정 광선은 눈에서 나가지만, 쏜 사람의 총이 보이면 총구에서 그린다(보이기만) */
  addTracer(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, shooter?: number, weapon?: string): void {
    const start = new THREE.Vector3(x0, y0 - 0.3, z0);
    const pm = shooter !== undefined ? this.players.get(shooter) : undefined;
    const big = weapon === 'shotgun' || weapon === 'sniper';
    // 총구 화염 (RC-031): 보이는 사람은 총구, 1인칭 내 총은 화면의 총 끝
    if (pm?.group.visible) {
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
    const line = new THREE.Line(geo, this.tracerMat.clone());
    this.root.add(line);
    this.tracers.push({ line, life: 0.09 });
  }

  updatePlayers(dt: number, list: RenderPlayer[], localId: number | null, held: HeldInfo[], firstPerson: boolean): void {
    if (localId !== this.localId && this.localId !== null) this.players.get(this.localId)?.human.setOpacity(1);
    this.localId = localId;
    const chuteAlt = this.data.match.player.parachuteAltitude;
    const near: { pm: PlayerMesh; d2: number }[] = [];
    for (const rp of list) {
      const pm = this.players.get(rp.id);
      if (!pm) continue;
      const g = pm.group;
      const life = rp.life;
      const hideSelf = firstPerson && rp.id === localId && life === 2;
      // 수송기 안에서는 숨김. 땅 위 사람은 멀면(안개 너머) 그리지 않는다, 쓰러진 몸은 더 가까이서만
      const d2 = (rp.x - this.camera.position.x) ** 2 + (rp.z - this.camera.position.z) ** 2;
      const viewFar = Math.min(400, this.profile.viewDistance);
      const far = life === 3 ? d2 > 150 * 150 : life === 2 && d2 > viewFar * viewFar;
      g.visible = life !== 0 && !hideSelf && !far;
      // 쓰러진 시간: 살아 있다가 쓰러지면 0 부터, 처음 볼 때 이미 쓰러져 있으면 다 끝난 것으로 (RC-029)
      if (life === 3) pm.human.deathT = pm.prevLife === 3 ? pm.human.deathT + dt : pm.prevLife === undefined ? 99 : 0;
      pm.prevLife = life;
      const moved = pm.seen ? Math.hypot(rp.x - pm.lastX, rp.z - pm.lastZ) : 0;
      pm.lastX = rp.x;
      pm.lastZ = rp.z;
      pm.seen = true;
      if (!g.visible) continue;
      // 거리별 상세도: 멀면 가벼운 판, 가까우면 고해상 후보 (경계에 여유를 둬 깜빡이지 않게)
      const hu = pm.human;
      const far2 = hu.lod === 2 ? LOD_FAR_IN : LOD_FAR_OUT;
      const near2 = hu.lod === 0 ? LOD_NEAR_OUT : LOD_NEAR_IN;
      if (d2 > far2 * far2) hu.setLod(2);
      else if (d2 < near2 * near2) near.push({ pm, d2 });
      else hu.setLod(1);
      g.position.set(rp.x, rp.alt, rp.z);
      g.rotation.set(0, rp.yaw, 0);
      const pose: Pose = life === 3 ? 'dead' : life === 1 ? (rp.alt < chuteAlt ? 'chute' : 'fall') : 'ground';
      pm.chute.visible = pose === 'chute';
      pm.label.visible = rp.id !== localId && life === 2;
      pm.human.setArmor(rp.armor > 0 && life !== 3);
      const h = life === 2 ? held[rp.weapon] : undefined;
      pm.human.setHeld((h?.kind ?? null) as HeldKind, h?.id ?? null, h?.color ?? null);
      if (life === 3) {
        // 주저앉은 뒤(DEATH_KNEEL) 옆으로 기울며 눕는다 — 가속하듯 (DEATH_TIME 에 끝)
        const t = Math.max(0, Math.min(1, (pm.human.deathT - DEATH_KNEEL) / (DEATH_TIME - DEATH_KNEEL)));
        const e = t * t;
        g.rotation.set(-Math.PI / 2 * e, rp.yaw, 0.5 * e * (1 - e) * 4 * 0.25, 'YXZ');
        g.position.y = rp.alt + 0.15 * e;
        pm.human.body.color.lerp(new THREE.Color(0x777777), 0.02);
      } else if (pose === 'fall') {
        g.rotation.set(Math.PI / 2.3, rp.yaw, 0, 'YXZ');
      }
      pm.human.animate(dt, life === 2 ? moved : 0, pose, rp.pitch);
    }
    // 가까운 후보 중 가장 가까운 LOD_NEAR_MAX 명만 고해상
    near.sort((a, b) => a.d2 - b.d2);
    near.forEach((n, i) => n.pm.human.setLod(i < LOD_NEAR_MAX ? 0 : 1));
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

  /** 카메라 흔들림: 위치는 그대로, 방향만 아주 살짝 (감쇠) */
  private applyShake(dt: number): void {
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
      this.nextRing.position.x = zone.toX;
      this.nextRing.position.z = zone.toZ;
      this.nextRing.scale.set(Math.max(zone.toR, 0.01), Math.max(zone.toR, 0.01), 1);
    }
    // 아이템은 수가 많아 가까운 것만 그린다 (멀리 있는 건 어차피 안 보임)
    const cx = this.camera.position.x;
    const cz = this.camera.position.z;
    for (const g of this.items.values()) {
      g.visible = (g.position.x - cx) ** 2 + (g.position.z - cz) ** 2 < ITEM_DRAW_DIST2;
      if (!g.visible) continue;
      const mesh = g.children[0]!;
      mesh.rotation.y = this.time * 1.5 + (g.userData.phase as number);
      mesh.position.y = ITEM_HEIGHT + Math.sin(this.time * 2 + (g.userData.phase as number)) * 0.08;
    }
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
  private readonly perf = new PerfOverlay();
  private post: PostFx | null = null;
  private postLoading = false;
  private wantPost = false;
  private profile!: QualityProfile;
  private lastFrame = performance.now();
  /** 해 방향에 수직인 두 축 (그림자 카메라 1칸 맞춤용) */
  private readonly sunRight = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), SUN_DIR).normalize();
  private readonly sunUp = new THREE.Vector3().crossVectors(SUN_DIR, this.sunRight).normalize();
  private readonly sunTmp = new THREE.Vector3();
  private leaves: THREE.InstancedMesh | null = null;
  private leafTrees: { x: number; z: number; h: number }[] = [];
  private leafMatrices: THREE.Matrix4[] = [];
  private leafGhosts: THREE.Mesh[] = [];
  /** 1인칭 손 (first_person.ts) */
  private readonly fp = new FirstPersonRig();
  private bobPhase = 0;
  private fov = 70;

  /** 1인칭: 눈높이에서 pitch 각도(라디안)로 본다. moving 이면 화면이 살짝 흔들린다 */
  updateFirstPerson(x: number, z: number, alt: number, yaw: number, pitch: number, dt: number, moveSpeed: number, sprinting: boolean): void {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    this.bobPhase += dt * moveSpeed * 1.7;
    const bob = moveSpeed > 0.3 ? Math.sin(this.bobPhase * 2) * 0.03 * Math.min(1, moveSpeed / 4.5) : 0;
    const eye = alt + this.data.match.player.eyeHeight + bob;
    this.camera.position.set(x + fx * 0.15, eye, z + fz * 0.15);
    const cp = Math.cos(pitch);
    this.camera.lookAt(x + fx * 0.15 + fx * cp * 10, eye + Math.sin(pitch) * 10, z + fz * 0.15 + fz * cp * 10);
    this.setNear(CAMERA.firstPersonNear);
    this.fp.setSkin(this.localId !== null ? this.players.get(this.localId)?.human : undefined);
    this.fp.update(dt, yaw, pitch, moveSpeed, sprinting);
    this.setFov(sprinting && moveSpeed > 5 ? CAMERA.firstPersonSprintFov : CAMERA.firstPersonFov, dt);
    this.applyShake(dt);
    this.placeSun(x, alt, z);
  }

  /** 카메라 near: 1인칭은 아주 가깝게(벽에 붙어도 손이 안 잘리게), 3인칭은 기본 */
  private setNear(near: number): void {
    if (this.camera.near === near) return;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
  }

  private setFov(target: number, dt: number): void {
    target = clampVerticalFov(target, this.camera.aspect, CAMERA.maxHorizontalFov);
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
  private fadedLeaves = new Set<number>();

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
    this.setFov(fov, dt);
    this.setNear(C.thirdPersonNear);
    if (ground) {
      const ray: RayFn = (ox, oy, oz, dx, dy, dz, max) => raycast(map, ox, oy, oz, dx, dy, dz, max);
      // 카메라를 조금 더 올린다(천장이 낮으면 그만큼만) — 방향은 그대로라 조준점은 맞고 캐릭터만 화면 아래로
      const head = alt + C.height;
      const lift = Math.max(0, Math.min(cameraSettings.lift, ray(x, head, z, 0, 1, 0, cameraSettings.lift + 0.3) - 0.3));
      const pivot = { x, y: head + lift, z };
      const wantDist = cameraSettings.distance + (C.aimDistance - cameraSettings.distance) * k;
      // 벽에 많이 당겨졌을수록 어깨를 더 벌린다 (지난 프레임 거리 기준)
      const pulled = Math.max(0, Math.min(1, 1 - this.camDist / wantDist));
      const wantSide = (cameraSettings.shoulder + (C.aimShoulder - cameraSettings.shoulder) * k + C.closeShoulderAdd * pulled) * this.shoulderBlend;
      const s = solveShoulder({ pivot, yaw, pitch, distance: wantDist, shoulder: wantSide, ray, margin: C.wallMargin, probe: C.probeRadius, minDistance: C.minDistance, groundClearance: C.groundClearance });
      // 막히면 아주 빠르게(약 0.06초) 부드럽게 당기되 벽 앞 여유보다 뒤로는 절대 안 간다, 풀리면 천천히 (조준 전환 중에는 전환 속도로)
      const back = Math.max(C.returnRate, C.blendRate * (k > 0.01 && k < 0.99 ? 1 : 0));
      if (s.distance < this.camDist) this.camDist = Math.min(this.camDist + (s.distance - this.camDist) * blend(C.pullRate, dt), s.distance + C.wallMargin * 0.9);
      else this.camDist += (s.distance - this.camDist) * blend(back, dt);
      this.camSide = Math.abs(s.side) < Math.abs(this.camSide) ? s.side : this.camSide + (s.side - this.camSide) * blend(C.returnRate * 2, dt);
      const p = cameraPosition(pivot, yaw, pitch, this.camSide, this.camDist, alt + C.groundClearance);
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
      cy = Math.max(cy, floor + 1);
      this.camDist = Math.min(dist, cameraSettings.distance);
      this.camera.position.set(target.x - f.x * dist, cy, target.z - f.z * dist);
      this.camera.lookAt(target.x, target.y, target.z);
      this.setSelfFade(1);
      this.fadeLeavesNear(null, null);
    }
    if (ground) this.applyShake(dt);
    this.placeSun(x, alt, z);
  }

  /** 카메라가 아주 가까우면 내 캐릭터를 반투명하게 (앞이 가려지지 않게) */
  private setSelfFade(opacity: number): void {
    if (this.localId === null) return;
    this.players.get(this.localId)?.human.setOpacity(opacity);
  }

  /**
   * 카메라가 잎 속에 있거나 카메라~캐릭터 사이를 잎이 가리면 그 나무 잎을 반투명하게.
   * 잎은 인스턴스라 그 칸만 숨기고, 같은 자리에 반투명 원뿔을 따로 그린다(최대 4그루).
   */
  private fadeLeavesNear(cam: { x: number; y: number; z: number } | null, pivot: { x: number; y: number; z: number } | null): void {
    const want = new Set<number>();
    if (cam && pivot && this.leafTrees.length > 0) {
      const pts = [0, 0.25, 0.5, 0.75].map((t) => ({ x: cam.x + (pivot.x - cam.x) * t, y: cam.y + (pivot.y - cam.y) * t, z: cam.z + (pivot.z - cam.z) * t }));
      for (let i = 0; i < this.leafTrees.length && want.size < 4; i++) {
        const t = this.leafTrees[i]!;
        const dx = t.x - cam.x;
        const dz = t.z - cam.z;
        if (dx * dx + dz * dz > (t.h * 0.3 + 4) ** 2) continue;
        for (const q of pts) {
          // 잎 원뿔: 바닥 h·0.245 (반지름 h·0.28) ~ 꼭대기 h·0.995
          const top = t.h * 0.995;
          const bottom = t.h * 0.245;
          if (q.y < bottom - 0.2 || q.y > top) continue;
          const r = t.h * 0.28 * ((top - q.y) / (top - bottom)) + 0.25;
          if ((q.x - t.x) ** 2 + (q.z - t.z) ** 2 < r * r) {
            want.add(i);
            break;
          }
        }
      }
    }
    if (want.size === this.fadedLeaves.size && [...want].every((i) => this.fadedLeaves.has(i))) return;
    const leaves = this.leaves;
    if (!leaves) return;
    const m = new THREE.Matrix4();
    for (const i of this.fadedLeaves) if (!want.has(i)) leaves.setMatrixAt(i, this.leafMatrices[i]!);
    for (const i of want) if (!this.fadedLeaves.has(i)) leaves.setMatrixAt(i, m.makeScale(0, 0, 0));
    leaves.instanceMatrix.needsUpdate = true;
    this.fadedLeaves = want;
    // 반투명 대체 원뿔
    for (const g of this.leafGhosts) g.visible = false;
    let n = 0;
    for (const i of want) {
      let g = this.leafGhosts[n];
      if (!g) {
        g = new THREE.Mesh(leaves.geometry, new THREE.MeshLambertMaterial({ color: 0x4d8f3f, transparent: true, opacity: 0.28, depthWrite: false }));
        this.leafGhosts.push(g);
        this.root.add(g);
      }
      g.matrixAutoUpdate = false;
      g.matrix.copy(this.leafMatrices[i]!);
      g.visible = true;
      n++;
    }
  }

  render(): void {
    // 보조 조명: 카메라 뒤 위쪽에서 카메라가 보는 쪽으로
    this.camera.getWorldDirection(this.fillDir);
    this.fill.position.copy(this.camera.position).addScaledVector(this.fillDir, -4).add(FILL_UP);
    this.fill.target.position.copy(this.camera.position).addScaledVector(this.fillDir, 10);
    const now = performance.now();
    const dt = Math.min(0.25, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.sky.update(dt, this.camera.position);
    this.renderer.info.reset();
    if (this.post) this.post.render();
    else this.renderer.render(this.scene, this.camera);
    this.perf.frame(dt, this.renderer.info);
  }
}
