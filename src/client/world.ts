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
import { Humanoid, makeGun, makeMeleeModels, type HeldKind, type Pose } from './humanoid.ts';
import { applyQuality, qualityProfile, refreshMaterials, setupRenderer, skyEnvironment, tuneShadow } from './lighting.ts';
import { gfxQuality, onGfxChange, type GfxQuality } from './settings.ts';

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
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !isTouch && gfxQuality() === 'high' });
    setupRenderer(this.renderer); // sRGB + ACES 톤매핑 (RC-025)
    this.scene.background = new THREE.Color(0x9fd3f0);
    this.scene.fog = new THREE.Fog(0x9fd3f0, 160, 620);
    // 환경맵은 Standard 재질(캐릭터·총)만 받는다. 땅·건물(Lambert)은 반구광이 밝기를 맡는다
    this.scene.environmentIntensity = 1.0;
    this.scene.add(new THREE.HemisphereLight(0xdff2ff, 0x5a7a3a, 1.5));
    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
    this.sun.castShadow = true;
    tuneShadow(this.sun);
    this.fill = new THREE.DirectionalLight(0xc4d6ff, 0.9);
    this.scene.add(this.fill, this.fill.target);
    const sc = this.sun.shadow.camera;
    sc.left = -70;
    sc.right = 70;
    sc.top = 70;
    sc.bottom = -70;
    sc.near = 1;
    sc.far = 300;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.root);
    // 1인칭 손·총 (카메라에 붙인다)
    this.scene.add(this.camera);
    const vm = makeGun(0x888888);
    this.viewGun = vm.group;
    this.viewGunAccent = vm.accent;
    this.viewModel.add(this.viewGun);
    const skin = new THREE.MeshLambertMaterial({ color: 0xe0ac83 });
    for (const [x, z, rx] of [[0.06, 0.05, 0], [0.02, 0.32, 0.15]] as const) {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.28, 3, 8), skin);
      arm.rotation.x = Math.PI / 2 + rx;
      arm.position.set(x, -0.08, z - 0.18);
      this.viewModel.add(arm);
    }
    this.viewModel.position.set(0.2, -0.2, -0.55);
    this.viewModel.scale.setScalar(0.65);
    this.viewModel.rotation.y = Math.PI; // 총구가 카메라 앞(-z)을 향하게
    this.viewModel.visible = false;
    this.camera.add(this.viewModel);
    // 1인칭 주먹: 아래쪽 양옆의 팔뚝 + 주먹
    for (const [fist, x] of [[this.fpFistL, -0.22], [this.fpFistR, 0.22]] as const) {
      const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.3, 3, 8), skin);
      fore.rotation.x = Math.PI / 2;
      fore.position.z = 0.18;
      const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.09, 0.1), skin);
      fist.add(fore, knuckle);
      fist.position.set(x, -0.22, -0.42);
      this.fpFists.add(fist);
    }
    this.fpFists.visible = false;
    this.camera.add(this.fpFists);
    for (const g of this.fpMeleeModels.values()) {
      g.rotation.x = Math.PI; // 날이 앞(-z)을 향하게
      g.visible = false;
      this.fpMelee.add(g);
    }
    const fpHand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), skin);
    fpHand.scale.set(1, 0.9, 1.3);
    this.fpMelee.add(fpHand);
    this.fpMelee.position.set(0.25, -0.25, -0.4);
    this.fpMelee.visible = false;
    this.camera.add(this.fpMelee);
    this.applyGfx(gfxQuality());
    onGfxChange((q) => this.applyGfx(q));
    window.addEventListener('resize', () => this.resize());
  }

  /** 그래픽 품질 적용: 해상도 배율·그림자(끔/부드럽게, 크기)·환경맵 (경기 중에도 바로 바뀐다) */
  private applyGfx(q: GfxQuality): void {
    const p = qualityProfile(q, isTouch);
    const changed = applyQuality(this.renderer, p);
    this.sun.castShadow = p.shadows;
    if (this.sun.shadow.mapSize.x !== p.shadowSize) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.sun.shadow.mapSize.set(p.shadowSize, p.shadowSize);
    }
    this.scene.environment = p.environment ? skyEnvironment(this.renderer) : null;
    if (changed) refreshMaterials(this.scene);
    this.resize();
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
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
    trees.forEach((t, i) => {
      const h = t.h;
      m.compose(p.set(t.x, h * 0.2, t.z), q.identity(), s.set(1, h * 0.4, 1));
      trunk.setMatrixAt(i, m);
      m.compose(p.set(t.x, h * 0.62, t.z), q.setFromAxisAngle(up, t.style), s.set(h * 0.28, h * 0.75, h * 0.28));
      leaves.setMatrixAt(i, m);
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
    const human = new Humanoid(id, color, outfit);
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

  addTracer(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
    // 눈높이에서 나가지만 총구 쪽처럼 보이게 살짝 아래에서 그린다
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x0, y0 - 0.3, z0), new THREE.Vector3(x1, y1, z1)]);
    const line = new THREE.Line(geo, this.tracerMat.clone());
    this.root.add(line);
    this.tracers.push({ line, life: 0.09 });
  }

  updatePlayers(dt: number, list: RenderPlayer[], localId: number | null, held: HeldInfo[], firstPerson: boolean): void {
    const chuteAlt = this.data.match.player.parachuteAltitude;
    for (const rp of list) {
      const pm = this.players.get(rp.id);
      if (!pm) continue;
      const g = pm.group;
      const life = rp.life;
      const hideSelf = firstPerson && rp.id === localId && life === 2;
      // 수송기 안에서는 숨김. 땅 위 사람은 멀면(안개 너머) 그리지 않는다, 쓰러진 몸은 더 가까이서만
      const d2 = (rp.x - this.camera.position.x) ** 2 + (rp.z - this.camera.position.z) ** 2;
      const far = life === 3 ? d2 > 150 * 150 : life === 2 && d2 > 400 * 400;
      g.visible = life !== 0 && !hideSelf && !far;
      const moved = pm.seen ? Math.hypot(rp.x - pm.lastX, rp.z - pm.lastZ) : 0;
      pm.lastX = rp.x;
      pm.lastZ = rp.z;
      pm.seen = true;
      if (!g.visible) continue;
      g.position.set(rp.x, rp.alt, rp.z);
      g.rotation.set(0, rp.yaw, 0);
      const pose: Pose = life === 3 ? 'dead' : life === 1 ? (rp.alt < chuteAlt ? 'chute' : 'fall') : 'ground';
      pm.chute.visible = pose === 'chute';
      pm.label.visible = rp.id !== localId && life === 2;
      pm.human.setArmor(rp.armor > 0 && life !== 3);
      const h = life === 2 ? held[rp.weapon] : undefined;
      pm.human.setHeld((h?.kind ?? null) as HeldKind, h?.id ?? null, h?.color ?? null);
      if (life === 3) {
        g.rotation.set(-Math.PI / 2, rp.yaw, 0, 'YXZ');
        g.position.y = rp.alt + 0.15;
        pm.human.body.color.lerp(new THREE.Color(0x777777), 0.02);
      } else if (pose === 'fall') {
        g.rotation.set(Math.PI / 2.3, rp.yaw, 0, 'YXZ');
      }
      pm.human.animate(dt, life === 2 ? moved : 0, pose, rp.pitch);
    }
  }

  /** 1인칭 손에 든 것 */
  setViewModel(visible: boolean, held: HeldInfo | null): void {
    this.viewModel.visible = visible && held?.kind === 'gun';
    if (held?.kind === 'gun') this.viewGunAccent.color.set(held.color);
    this.fpFists.visible = visible && held?.kind === 'fists';
    this.fpMelee.visible = visible && held?.kind === 'melee';
    for (const [id, g] of this.fpMeleeModels) g.visible = held?.kind === 'melee' && held.id === id;
  }

  /** 누군가 주먹·근접 공격을 했다 */
  attack(playerId: number, local: boolean): void {
    this.players.get(playerId)?.human.attack();
    if (local) {
      this.fpSwing = 1;
      this.fpPunchRight = !this.fpPunchRight;
    }
  }

  kick(): void {
    this.recoil = Math.min(1, this.recoil + 0.6);
  }

  updateWorld(dt: number, plane: { x: number; z: number; t: number; yaw: number }, zone: { x: number; z: number; r: number; toX: number; toZ: number; toR: number }): void {
    this.time += dt;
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
  private camDist = 6;
  private readonly viewModel = new THREE.Group();
  private readonly viewGun: THREE.Group;
  private readonly viewGunAccent: THREE.MeshStandardMaterial;
  private recoil = 0;
  private readonly fpFists = new THREE.Group();
  private readonly fpMelee = new THREE.Group();
  private readonly fpMeleeModels = makeMeleeModels();
  private readonly fpFistL = new THREE.Group();
  private readonly fpFistR = new THREE.Group();
  private fpSwing = 0;
  private fpPunchRight = true;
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
    this.recoil = Math.max(0, this.recoil - dt * 6);
    this.viewModel.position.set(0.2 + Math.sin(this.bobPhase) * 0.01, -0.2 + bob * 0.5 - (sprinting ? 0.06 : 0), -0.55 + this.recoil * 0.05);
    this.viewModel.rotation.set(this.recoil * 0.12 + (sprinting ? -0.35 : 0), Math.PI + (sprinting ? 0.5 : 0), 0);
    this.setFov(sprinting && moveSpeed > 5 ? 80 : 72, dt);
    // 주먹·근접 휘두르기
    this.fpSwing = Math.max(0, this.fpSwing - dt / 0.32);
    const atk = this.fpSwing > 0 ? Math.sin((1 - this.fpSwing) * Math.PI) : 0;
    const guardY = -0.22 + bob * 0.5 - (sprinting ? 0.08 : 0);
    this.fpFistL.position.set(-0.22, guardY, -0.42 - (!this.fpPunchRight ? atk * 0.35 : 0));
    this.fpFistR.position.set(0.22, guardY, -0.42 - (this.fpPunchRight ? atk * 0.35 : 0));
    this.fpFistL.position.x += !this.fpPunchRight ? atk * 0.15 : 0;
    this.fpFistR.position.x -= this.fpPunchRight ? atk * 0.15 : 0;
    this.fpMelee.position.set(0.25 - atk * 0.15, -0.25 + bob * 0.5 + 0.1 - atk * 0.15, -0.4 - atk * 0.1);
    // 평소엔 비스듬히 세워 들고, 휘두르면 앞으로 내리친다
    this.fpMelee.rotation.set(0.9 - atk * 1.4, 0.3, 0.4 - atk * 0.3);
    this.sun.position.set(x + 40, alt + 90, z + 25);
    this.sun.target.position.set(x, alt, z);
  }

  private setFov(target: number, dt: number): void {
    this.fov += (target - this.fov) * Math.min(1, dt * 8);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * 3인칭. 땅: 오른쪽 어깨 너머에서 조준 방향(yaw·pitch)을 따라 본다. 벽·천장에 막히면 그 앞으로 당긴다.
   * 공중·수송기: 멀리 뒤에서 내려다본다.
   */
  updateCamera(map: MapData, x: number, z: number, alt: number, yaw: number, pitch: number, mode: 'ground' | 'air' | 'plane', dt = 0, sprinting = false): void {
    this.setFov(sprinting ? 78 : 70, dt);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    if (mode === 'ground') {
      const cp = Math.cos(pitch);
      const dx = fx * cp;
      const dy = Math.sin(pitch);
      const dz = fz * cp;
      // 어깨: 머리에서 오른쪽으로 (벽이 있으면 덜)
      const hx = x;
      const hy = alt + 1.65;
      const hz = z;
      const rx = -fz;
      const rz = fx;
      const side = Math.min(0.65, raycast(map, hx, hy, hz, rx, 0, rz, 0.9) - 0.25);
      const px = hx + rx * Math.max(0, side);
      const pz = hz + rz * Math.max(0, side);
      const want = 4.2;
      const block = raycast(map, px, hy, pz, -dx, -dy, -dz, want + 0.4) - 0.3;
      const target = Math.max(0.35, Math.min(want, block));
      // 가까워질 때는 즉시, 멀어질 때는 천천히
      this.camDist = target < this.camDist ? target : this.camDist + (target - this.camDist) * 0.08;
      const dist = this.camDist;
      this.camera.position.set(px - dx * dist, hy - dy * dist, pz - dz * dist);
      this.camera.lookAt(px + dx * 10, hy + dy * 10, pz + dz * 10);
    } else {
      const dist = mode === 'air' ? 12 : 28;
      const height = mode === 'air' ? 6 - pitch * 8 : 10 - pitch * 16;
      this.camDist = dist;
      this.camera.position.set(x - fx * dist, alt + height, z - fz * dist);
      this.camera.lookAt(x + fx * 4, alt - 4, z + fz * 4);
    }
    this.sun.position.set(x + 40, alt + 90, z + 25);
    this.sun.target.position.set(x, alt, z);
  }

  render(): void {
    // 보조 조명: 카메라 뒤 위쪽에서 카메라가 보는 쪽으로
    this.camera.getWorldDirection(this.fillDir);
    this.fill.position.copy(this.camera.position).addScaledVector(this.fillDir, -4).add(FILL_UP);
    this.fill.target.position.copy(this.camera.position).addScaledVector(this.fillDir, 10);
    this.renderer.render(this.scene, this.camera);
  }
}
