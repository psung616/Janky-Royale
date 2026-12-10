/**
 * 병맛 차량 화면 (RC-085 V1b, terrain_vehicle_plan §5.2) — 장바구니 카트.
 * 모델은 기본 도형으로 사실적으로(D-005): 철망 바구니(가는 막대를 합친 한 덩어리) · 빨간 손잡이 · 아래 받침 · 바퀴 4개(앞 바퀴는 도는 캐스터).
 * 좌표: 카트 앞 = +z (몸 방향 yaw 와 같음, 화면 rotation.y = yaw). 손잡이는 뒤(−z) — 운전자가 뒤에 서서 민다
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface RenderVehicle {
  id: number;
  kind: string;
  x: number;
  z: number;
  y: number;
  yaw: number;
  speed: number;
  hp: number;
}

/** 폭발 뒤 잔해를 남겨 두는 시간(초) */
const WRECK_SEC = 8;
/** 이 거리(m)보다 멀면 그리지 않음 */
const VIEW_FAR = 220;

interface View {
  group: THREE.Group;
  wheels: THREE.Object3D[];
  casters: THREE.Object3D[];
  roll: number;
  lastYaw: number;
}

/** 바구니: 위 테두리 길이 1.0 · 바닥 0.82, 폭 0.6 → 0.5, 바닥 높이 0.45 · 위 0.98 (판정 상자 halfLength 0.5·halfWidth 0.3·bodyH 1.0 에 맞춤) */
const TOP_Y = 0.98;
const BOT_Y = 0.45;
const TOP_HL = 0.5;
const BOT_HL = 0.41;
const TOP_HW = 0.3;
const BOT_HW = 0.25;
const WIRE = 0.012;
/** 손잡이 위치 (카트 좌표 앞뒤·높이·반 폭) — 운전자 손 IK 가 씀 */
export const HANDLE_Z = -TOP_HL - 0.08;
export const HANDLE_Y = TOP_Y + 0.04;
export const HANDLE_HW = TOP_HW;

function bar(a: THREE.Vector3, b: THREE.Vector3, r: number): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r, r, len, 4, 1);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const dir = b.clone().sub(a).normalize();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  g.translate(mid.x, mid.y, mid.z);
  return g;
}

/** 바구니 한 점: 옆(u −1~1), 앞뒤(v −1~1), 높이(t 0 바닥 ~ 1 위) — 위로 갈수록 넓어지는 사다리꼴 */
function basketPt(u: number, v: number, t: number): THREE.Vector3 {
  const hw = BOT_HW + (TOP_HW - BOT_HW) * t;
  const hl = BOT_HL + (TOP_HL - BOT_HL) * t;
  // 앞쪽은 살짝 아래로 좁아짐(진짜 카트처럼 앞이 기울어진 모양)
  const front = v > 0 ? 1 - (1 - t) * 0.12 : 1;
  return new THREE.Vector3(u * hw, BOT_Y + (TOP_Y - BOT_Y) * t, v * hl * front);
}

const LEGS: [number, number][] = [[-1, -1], [1, -1], [-1, 1], [1, 1]];

/** 모든 카트·잔해가 같이 쓰는 모양 (한 번만 만든다 — 경기마다 GPU 메모리가 쌓이지 않게) */
let GEO: { wire: THREE.BufferGeometry; handle: THREE.BufferGeometry; flap: THREE.BufferGeometry; wheel: THREE.BufferGeometry; bracket: THREE.BufferGeometry } | null = null;

function cartGeometry(): NonNullable<typeof GEO> {
  if (GEO) return GEO;
  const wires: THREE.BufferGeometry[] = [];
  // 옆면·앞뒤면의 세로 철망 + 가로 줄 3개
  const STEP = 0.075;
  for (const side of [-1, 1]) {
    for (let v = -1; v <= 1 + 1e-6; v += STEP / TOP_HL) wires.push(bar(basketPt(side, v, 0), basketPt(side, v, 1), WIRE));
    for (const t of [0, 0.33, 0.66, 1]) wires.push(bar(basketPt(side, -1, t), basketPt(side, 1, t), t === 1 ? WIRE * 2.2 : WIRE));
  }
  for (const end of [-1, 1]) {
    for (let u = -1; u <= 1 + 1e-6; u += STEP / TOP_HW) wires.push(bar(basketPt(u, end, 0), basketPt(u, end, 1), WIRE));
    for (const t of [0, 0.33, 0.66, 1]) wires.push(bar(basketPt(-1, end, t), basketPt(1, end, t), t === 1 ? WIRE * 2.2 : WIRE));
  }
  // 바닥 철망
  for (let u = -1; u <= 1 + 1e-6; u += STEP / BOT_HW) wires.push(bar(basketPt(u, -1, 0), basketPt(u, 1, 0), WIRE));
  // 아래 받침 틀(바퀴까지 내려가는 다리) + 아래 선반
  const RACK_Y = 0.16;
  for (const [u, v] of LEGS) {
    const top = basketPt(u, v, 0);
    wires.push(bar(top, new THREE.Vector3(top.x * 0.95, 0.12, top.z * 0.95), WIRE * 2.5));
  }
  for (const side of [-1, 1]) wires.push(bar(new THREE.Vector3(side * BOT_HW * 0.95, RACK_Y, -BOT_HL * 0.95), new THREE.Vector3(side * BOT_HW * 0.95, RACK_Y, BOT_HL * 0.95), WIRE * 2.2));
  for (let v = -0.9; v <= 0.9 + 1e-6; v += 0.2) wires.push(bar(new THREE.Vector3(-BOT_HW * 0.95, RACK_Y, v * BOT_HL), new THREE.Vector3(BOT_HW * 0.95, RACK_Y, v * BOT_HL), WIRE));
  // 손잡이 기둥(뒤 위에서 뒤로 살짝 뻗음)
  const hz = HANDLE_Z;
  for (const side of [-1, 1]) wires.push(bar(basketPt(side, -1, 1), new THREE.Vector3(side * TOP_HW, TOP_Y + 0.04, hz), WIRE * 2.2));
  const wheel = new THREE.CylinderGeometry(0.055, 0.055, 0.04, 14);
  wheel.rotateZ(Math.PI / 2);
  GEO = {
    wire: mergeGeometries(wires)!,
    handle: new THREE.CylinderGeometry(0.022, 0.022, TOP_HW * 2 + 0.04, 10),
    flap: new THREE.BoxGeometry(TOP_HW * 1.9, 0.01, 0.16),
    wheel,
    bracket: new THREE.BoxGeometry(0.05, 0.07, 0.03),
  };
  for (const g of wires) g.dispose();
  return GEO;
}

function cartModel(mats: { wire: THREE.Material; plastic: THREE.Material; rubber: THREE.Material; metal: THREE.Material }): { group: THREE.Group; wheels: THREE.Object3D[]; casters: THREE.Object3D[] } {
  const G = cartGeometry();
  const group = new THREE.Group();
  group.add(new THREE.Mesh(G.wire, mats.wire));
  const hz = HANDLE_Z;
  // 빨간 플라스틱 손잡이 + 아이 의자 덮개(뒤 위 판)
  const handle = new THREE.Mesh(G.handle, mats.plastic);
  handle.rotation.z = Math.PI / 2;
  handle.position.set(0, TOP_Y + 0.04, hz);
  const flap = new THREE.Mesh(G.flap, mats.plastic);
  flap.position.set(0, TOP_Y - 0.02, -TOP_HL + 0.1);
  group.add(handle, flap);
  // 바퀴: 앞 2개는 도는 캐스터, 뒤 2개는 고정
  const wheels: THREE.Object3D[] = [];
  const casters: THREE.Object3D[] = [];
  for (const [u, v] of LEGS) {
    const fork = new THREE.Group();
    fork.position.set(u * BOT_HW * 0.95, 0.12, v * BOT_HL * 0.95);
    const bracket = new THREE.Mesh(G.bracket, mats.metal);
    bracket.position.y = -0.02;
    const wheel = new THREE.Mesh(G.wheel, mats.rubber);
    wheel.position.set(0, -0.065, v > 0 ? 0.02 : 0);
    fork.add(bracket, wheel);
    group.add(fork);
    wheels.push(wheel);
    if (v > 0) casters.push(fork);
  }
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return { group, wheels, casters };
}

export class VehicleView {
  readonly root = new THREE.Group();
  private readonly views = new Map<number, View>();
  private readonly wrecks: { group: THREE.Group; t: number }[] = [];
  private readonly mats = {
    wire: new THREE.MeshStandardMaterial({ color: 0xc8ccd2, metalness: 0.9, roughness: 0.32 }),
    plastic: new THREE.MeshStandardMaterial({ color: 0xc8202a, metalness: 0.05, roughness: 0.55 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x1d1d1f, metalness: 0, roughness: 0.9 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x6d737b, metalness: 0.8, roughness: 0.45 }),
  };
  private readonly burnt = new THREE.MeshStandardMaterial({ color: 0x2a2724, metalness: 0.4, roughness: 0.85 });

  /** 보이는 차 목록으로 맞춘다. cam = 카메라 위치(멀면 숨김) */
  sync(list: Iterable<RenderVehicle>, dt: number, camX: number, camZ: number): void {
    const seen = new Set<number>();
    for (const v of list) {
      seen.add(v.id);
      let view = this.views.get(v.id);
      if (!view) {
        const m = cartModel(this.mats);
        view = { group: m.group, wheels: m.wheels, casters: m.casters, roll: 0, lastYaw: v.yaw };
        this.views.set(v.id, view);
        this.root.add(view.group);
      }
      const g = view.group;
      g.visible = (v.x - camX) ** 2 + (v.z - camZ) ** 2 < VIEW_FAR * VIEW_FAR;
      if (!g.visible) continue;
      g.position.set(v.x, v.y, v.z);
      g.rotation.y = v.yaw;
      // 바퀴 굴림 + 앞 캐스터가 도는 방향으로 덜렁덜렁 (병맛 — 속도가 붙으면 흔들림)
      view.roll += (v.speed * dt) / 0.055;
      for (const w of view.wheels) w.rotation.x = view.roll;
      let dyaw = v.yaw - view.lastYaw;
      dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
      view.lastYaw = v.yaw;
      const wobble = Math.abs(v.speed) > 2 ? Math.sin(performance.now() / 45 + v.id) * 0.25 : 0;
      const turn = dt > 0 ? Math.max(-0.8, Math.min(0.8, (dyaw / dt) * 0.4)) : 0;
      for (const c of view.casters) c.rotation.y += (turn + wobble - c.rotation.y) * Math.min(1, dt * 12);
      // 빠를 때 살짝 덜컹 (위아래 몇 mm)
      g.position.y += Math.abs(v.speed) > 1 ? Math.sin(performance.now() / 30 + v.id * 3) * 0.006 * Math.min(1, Math.abs(v.speed) / 6) : 0;
    }
    for (const [id, view] of this.views) {
      if (seen.has(id)) continue;
      this.root.remove(view.group);
      this.views.delete(id);
    }
    for (let i = this.wrecks.length - 1; i >= 0; i--) {
      const w = this.wrecks[i]!;
      w.t += dt;
      if (w.t > WRECK_SEC) {
        this.root.remove(w.group);
        this.wrecks.splice(i, 1);
      } else if (w.t > WRECK_SEC - 1) w.group.position.y -= dt * 0.5; // 마지막 1초에 땅속으로
    }
  }

  /** 폭발: 그 자리에 시커멓게 찌그러진 잔해를 잠깐 남긴다 (차 자체는 다음 sync 에서 사라짐) */
  wreck(id: number, x: number, y: number, z: number): void {
    const view = this.views.get(id);
    const yaw = view?.group.rotation.y ?? 0;
    const m = cartModel({ wire: this.burnt, plastic: this.burnt, rubber: this.burnt, metal: this.burnt });
    m.group.position.set(x, y, z);
    m.group.rotation.set(0.35, yaw + 0.6, 0.9); // 옆으로 넘어짐
    m.group.position.y += 0.25;
    m.group.scale.set(1, 0.75, 0.9);
    this.root.add(m.group);
    this.wrecks.push({ group: m.group, t: 0 });
  }

  clear(): void {
    for (const v of this.views.values()) this.root.remove(v.group);
    for (const w of this.wrecks) this.root.remove(w.group);
    this.views.clear();
    this.wrecks.length = 0;
  }
}
