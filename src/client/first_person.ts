/**
 * 1인칭 손 (RC-028): 내 캐릭터 스킨의 실제 팔(소매·장갑까지, outfit 형태 캐시 공유)을 카메라에 붙이고
 * 두 관절 IK(ik.ts)로 손을 총 손잡이·총열 / 주먹 대기 자세 / 근접 무기 손잡이에 맞춘다.
 * 흔들림: 걸을 때 8자(bob), 시점을 돌릴 때 살짝 늦게 따라오는 흔들림(sway), 서 있을 때 호흡, 사격 반동.
 *
 * 좌표: rig 는 카메라 자식이고 y 축으로 180° 돌려 humanoid 와 같은 약속(앞 = +z, 오른쪽 = −x, 위 = +y)을 쓴다.
 */
import * as THREE from 'three';
import { FOREGRIP, GRIP, makeGun, makeMeleeModels, punchCurve, type Humanoid } from './humanoid.ts';
import { reach } from './ik.ts';
import { applySurfaces } from './outfit.ts';
import { standard } from './toon.ts';

/** 1인칭 손 수치 (미터·라디안·1/초) */
export const FP = {
  /** 어깨 위치 (눈 기준, rig 좌표). 카메라 조금 뒤·아래라 위팔은 거의 화면 밖 */
  shoulderX: 0.15,
  shoulderY: -0.24,
  shoulderZ: 0,
  /** 총: 위치·크기 */
  gunPos: new THREE.Vector3(-0.12, -0.13, 0.36),
  /** 조준(ADS, RC-103) 때 총 자리: 가운데·눈 바로 아래 */
  adsPos: new THREE.Vector3(-0.02, -0.12, 0.34),
  gunScale: 0.7,
  /** 주먹 대기 자세 손 위치 (오른손 기준, 왼손은 x 반대) · 펀치로 뻗는 곳 */
  guard: new THREE.Vector3(-0.13, -0.14, 0.36),
  punch: new THREE.Vector3(-0.03, -0.08, 0.58),
  /** 근접 무기 쥔 오른손 위치 */
  meleeHand: new THREE.Vector3(-0.17, -0.15, 0.36),
  /** 걷기 흔들림 크기 (좌우·위아래) */
  bobX: 0.012,
  bobY: 0.014,
  /** 시점 흔들림: 돌린 각에 곱하는 값, 최대 각, 되돌아오는 속도 */
  swayGain: 0.35,
  swayMax: 0.09,
  swayReturn: 9,
  /** 펀치·휘두르기 시간(초) */
  swingTime: 0.32,
  /** 주먹 한 번 (RC-055 — 빠르게 뻗고 돌아옴, humanoid.punchCurve) */
  punchTime: 0.2,
} as const;

/** 팔꿈치가 아래·바깥을 향하게: 손이 굽는 쪽 = 위·안쪽·앞 */
const POLE_R = new THREE.Vector3(0.45, 0.55, 0.7).normalize();
const POLE_L = new THREE.Vector3(-0.45, 0.55, 0.7).normalize();

export interface Sway {
  yaw: number;
  pitch: number;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clampAbs = (v: number, m: number) => Math.max(-m, Math.min(m, v));

/**
 * 시점 흔들림 한 걸음: 이번 프레임에 돈 각(dYaw·dPitch)의 반대쪽으로 밀리고, 시간이 지나면 0 으로 돌아온다.
 * 같은 각을 같은 시간 동안 돌리면 프레임 수와 상관없이 거의 같은 결과.
 */
export function stepSway(s: Sway, dYaw: number, dPitch: number, dt: number): void {
  const k = Math.exp(-FP.swayReturn * dt);
  s.yaw = clampAbs(s.yaw * k - wrap(dYaw) * FP.swayGain, FP.swayMax);
  s.pitch = clampAbs(s.pitch * k - dPitch * FP.swayGain, FP.swayMax);
}

export type FpHeld = { kind: 'gun'; color: string } | { kind: 'fists' } | { kind: 'melee'; id: string } | null;

const _t = new THREE.Vector3();

export class FirstPersonRig {
  /** 카메라에 붙인다 */
  readonly root = new THREE.Group();
  private readonly rig = new THREE.Group();
  private readonly armL = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly elbowL = new THREE.Group();
  private readonly elbowR = new THREE.Group();
  private readonly armMeshes: THREE.Mesh[] = [];
  private readonly gun: THREE.Group;
  private readonly gunAccent: THREE.MeshStandardMaterial | THREE.MeshToonMaterial;
  private readonly melee = new THREE.Group();
  private readonly meleeModels = makeMeleeModels();
  private readonly mat = standard({ vertexColors: true, roughness: 0.84, metalness: 0 });
  private skinKey = '';
  private surfaced = false;
  private held: FpHeld = null;
  private readonly sway: Sway = { yaw: 0, pitch: 0 };
  private lastYaw: number | null = null;
  private lastPitch = 0;
  private phase = 0;
  private breath = 0;
  private swing = 0;
  private punchRight = true;
  private recoil = 0;
  private sprintBlend = 0;
  /** 조준(ADS) 전환 0~1 (RC-103) */
  private adsBlend = 0;

  constructor() {
    this.rig.rotation.y = Math.PI;
    this.root.add(this.rig);
    this.armL.position.set(FP.shoulderX, FP.shoulderY, FP.shoulderZ);
    this.armR.position.set(-FP.shoulderX, FP.shoulderY, FP.shoulderZ);
    this.elbowL.position.y = this.elbowR.position.y = -0.3;
    this.armL.add(this.elbowL);
    this.armR.add(this.elbowR);
    const g = makeGun(0x888888);
    this.gun = g.group;
    this.gunAccent = g.accent;
    this.gun.scale.setScalar(FP.gunScale);
    // 근접 무기는 오른손(아래팔 끝)에 쥔다 — humanoid 와 같은 자리
    this.melee.position.y = -0.29;
    for (const m of this.meleeModels.values()) {
      m.visible = false;
      this.melee.add(m);
    }
    this.elbowR.add(this.melee);
    this.rig.add(this.armL, this.armR, this.gun);
    this.root.visible = false;
    this.root.traverse((o) => {
      o.castShadow = false;
      o.receiveShadow = false;
      o.frustumCulled = false; // 카메라에 붙어 있어 항상 보인다
    });
  }

  /** 내 캐릭터 스킨으로 팔 모양을 맞춘다 (같은 스킨이면 아무것도 안 함) */
  setSkin(h: Humanoid | undefined): void {
    if (!h || h.skinKey === this.skinKey) return;
    this.skinKey = h.skinKey;
    for (const m of this.armMeshes) m.removeFromParent();
    this.armMeshes.length = 0;
    this.mat.map = h.body.map;
    if (!this.surfaced) {
      applySurfaces(this.mat);
      this.surfaced = true;
    }
    this.mat.needsUpdate = true;
    const put = (geo: THREE.BufferGeometry | undefined, bone: THREE.Group) => {
      if (!geo) return;
      const m = new THREE.Mesh(geo, this.mat);
      m.frustumCulled = false;
      bone.add(m);
      this.armMeshes.push(m);
    };
    put(h.armParts.armL, this.armL);
    put(h.armParts.armR, this.armR);
    put(h.armParts.elbowL, this.elbowL);
    put(h.armParts.elbowR, this.elbowR);
  }

  setHeld(visible: boolean, held: FpHeld): void {
    this.root.visible = visible;
    this.held = held;
    this.gun.visible = held?.kind === 'gun';
    if (held?.kind === 'gun') this.gunAccent.color.set(held.color);
    for (const [id, m] of this.meleeModels) m.visible = held?.kind === 'melee' && held.id === id;
    // 근접 무기는 한 손으로 든다
    this.armL.visible = held?.kind !== 'melee';
    if (!visible) this.lastYaw = null;
  }

  attack(): void {
    this.swing = 1; // 진행 중이어도 처음부터 다시 (캔슬 연타, RC-055)
    this.punchRight = !this.punchRight;
  }

  kick(): void {
    this.recoil = Math.min(1, this.recoil + 0.6);
  }

  update(dt: number, yaw: number, pitch: number, moveSpeed: number, sprinting: boolean, ads = false): void {
    if (!this.root.visible) return;
    // 시점 흔들림
    if (this.lastYaw !== null) stepSway(this.sway, yaw - this.lastYaw, pitch - this.lastPitch, dt);
    this.lastYaw = yaw;
    this.lastPitch = pitch;
    // 걷기 8자 흔들림 (속도에 비례), 서 있을 땐 호흡
    const walk = Math.min(1, moveSpeed / 4.5);
    this.phase += dt * moveSpeed * 1.7;
    this.breath += dt;
    const bx = moveSpeed > 0.3 ? Math.sin(this.phase) * FP.bobX * walk * (sprinting ? 1.6 : 1) : 0;
    const by = moveSpeed > 0.3 ? -Math.abs(Math.sin(this.phase)) * FP.bobY * walk * (sprinting ? 1.6 : 1) : Math.sin(this.breath * 1.6) * 0.004;
    this.sprintBlend += ((sprinting && moveSpeed > 5 ? 1 : 0) - this.sprintBlend) * (1 - Math.exp(-10 * dt));
    this.adsBlend += ((ads ? 1 : 0) - this.adsBlend) * (1 - Math.exp(-14 * dt));
    this.recoil = Math.max(0, this.recoil - dt * 6);
    const fists = this.held?.kind === 'fists';
    this.swing = Math.max(0, this.swing - dt / (fists ? FP.punchTime : FP.swingTime));
    const atk = this.swing <= 0 ? 0 : fists ? punchCurve(1 - this.swing) : Math.sin((1 - this.swing) * Math.PI);

    // 흔들림은 rig 전체에: 돌리는 반대쪽으로 살짝 늦게, 위치도 조금
    this.rig.rotation.set(this.sway.pitch * 0.6, Math.PI + this.sway.yaw, this.sway.yaw * 0.4);
    this.rig.position.set(this.sway.yaw * 0.12 + bx, by - this.sway.pitch * 0.08, 0);

    const held = this.held;
    if (held?.kind === 'gun') {
      const sp = this.sprintBlend;
      // 조준(RC-103): 총을 화면 가운데 눈높이로 — 흔들림도 줄인다
      this.gun.position.copy(FP.gunPos).lerp(FP.adsPos, this.adsBlend);
      this.rig.position.multiplyScalar(1 - this.adsBlend * 0.8);
      this.gun.position.y -= sp * 0.06;
      this.gun.position.z -= this.recoil * 0.05;
      // 반동: 총구가 위로 / 달리기: 총구를 왼쪽 아래로 내린다
      this.gun.rotation.set(-this.recoil * 0.12 + sp * 0.35, sp * 0.5, sp * -0.15);
      this.gun.updateMatrix();
      reach(this.armR, this.elbowR, _t.copy(GRIP).applyMatrix4(this.gun.matrix), POLE_R);
      reach(this.armL, this.elbowL, _t.copy(FOREGRIP).applyMatrix4(this.gun.matrix), POLE_L);
    } else if (held?.kind === 'fists') {
      const low = this.sprintBlend * 0.07;
      // 오른손
      _t.copy(FP.guard);
      _t.y -= low;
      if (this.punchRight) _t.lerp(FP.punch, atk);
      reach(this.armR, this.elbowR, _t, POLE_R);
      // 왼손 (x 반대)
      _t.set(-FP.guard.x, FP.guard.y - low, FP.guard.z);
      if (!this.punchRight) _t.lerp(new THREE.Vector3(-FP.punch.x, FP.punch.y, FP.punch.z), atk);
      reach(this.armL, this.elbowL, _t, POLE_L);
      // 펀치할 때 몸이 살짝 돈다
      this.rig.rotation.y += (this.punchRight ? 1 : -1) * atk * 0.08;
    } else if (held?.kind === 'melee') {
      // 평소엔 비스듬히 세워 들고, 휘두르면 앞·아래로 내리친다
      _t.copy(FP.meleeHand);
      _t.y += atk * 0.08 - this.sprintBlend * 0.06;
      _t.x += atk * 0.12;
      _t.z += atk * 0.12;
      reach(this.armR, this.elbowR, _t, POLE_R);
      this.melee.rotation.set(-1.0 + atk * 1.5, 0, 0.2);
    }
  }
}
