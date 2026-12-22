/**
 * 관절이 있는 사람 모델 (기본 도형으로 직접 만든 오리지널 모델). 옷차림·얼굴·머리는 outfit.ts 가 스킨대로 만든다(RC-023).
 * 골반 → 몸통 → 머리·팔(어깨·팔꿈치), 골반 → 다리(엉덩이·무릎). 걷기·달리기·낙하·낙하산·쓰러짐 자세를 움직인다.
 *
 * 회전 규칙: 아래로 늘어진 팔다리에서 rotation.x 음수 = 앞(+z)으로 든다, 양수 = 뒤로.
 */
import type { HairLook } from './faces.ts';
import * as THREE from 'three';
import { landCrouch } from './drop.ts';
import { FOREARM, reach, UPPER_ARM } from './ik.ts';
import { newFightPose, PunchCombo } from './punch.ts';
import { DATA, type SkinDef } from '../core/data.ts';
import { applySurfaces, buildBareHead, buildOutfit, fabricTexture, OLD_SKULL, type Bone, type Lod, type OutfitColors } from './outfit.ts';
import { lambert, standard } from './toon.ts';
import { helmetGeometry } from './helmet_models.ts';
import { fadePostKind, addHull, addHulls, hullGeometry, showHulls } from './outline.ts';
import { armSkin } from './clothes.ts';
import { newBodyOn, SkinnedBody, withBody } from './skinned_body.ts';

const ATTACK_TIME = 0.32;
/** 죽은 몸이 바래 가는 색 */
const DEAD_GREY = new THREE.Color(0x777777);
/** 맨손: 때린 뒤 가드를 올리고 있는 시간(초) */
const GUARD_HOLD = 1.5;
/** 자세 전환 따라가는 빠르기(1/초) — 클수록 빠르게 */
const POSE_BLEND = 18;
/** 주먹 내지르는 동안은 관절 따라가기를 빠르게 (부드럽게 하면 빠른 잽이 무뎌짐, RC-055) */
const PUNCH_BLEND = 70;
/** 쓰러질 때: 주저앉는 시간 · 전체 시간(초) */
export const DEATH_KNEEL = 0.3;
export const DEATH_TIME = 0.8;
/**
 * 흐물 관절 (RC-145): 위팔 L·R · 팔꿈치 L·R · 무릎 L·R · 몸통 · 머리 (Humanoid.wobJoints 순서)
 * [가속→x, 회전→z, 디딤→z(벌어짐), 옆 부호 무시, 디딤→x, 한계(rad), 강도(k)]
 */
const WOB_DAMP = 0.35;
const WOB_SPEC: [number, number, number, number, number, number, number][] = [
  [0.6, 4, 6, 0, 12, 0.8, 70], // armL
  [0.6, 4, 6, 0, 12, 0.8, 70], // armR
  [0.8, 3, 0, 0, 16, 0.7, 90], // elbowL
  [0.8, 3, 0, 0, 16, 0.7, 90], // elbowR
  [0.25, 0, 0, 0, -8, 0.3, 140], // kneeL
  [0.25, 0, 0, 0, -8, 0.3, 140], // kneeR
  [0.15, 1.2, 0, 1, 2, 0.15, 110], // torso
  [0.5, 2.5, 0, 1, 10, 0.45, 60], // head
];
/** 좌우 부호 (왼쪽 +1, 오른쪽 −1, 몸 가운데 1) */
const WOB_SIDE = [1, -1, 1, -1, 1, -1, 1, 1];
const WOB_JOINTS = WOB_SPEC.length;

/**
 * 몸 비율 (RC-151 캐릭터 C4, 사용자 결정 '키는 그대로, 몸통 짧게·팔다리 길게'): 관절 메시의 세로 배율.
 * 옷 모양(outfit.ts)은 예전 비율 그대로 만들고 여기서 늘리고 줄인다 — 머리 높이(1.69)·발(0)은 그대로.
 * 판정(hitbox.ts)은 RC-162 부터 새 몸 기준 — 이 비율이 아니라 새 몸 뼈 위치에 맞춤
 */
export const PROP = { leg: 1.15, upperArm: 1.3, forearm: 1.2, torso: 0.74 } as const;
/** 예전(다리 0.9m) 엉덩이 높이 h → 새 다리 길이의 높이 (엉덩이 관절 0.04 아래가 다리 시작) */
const legY = (h: number) => 0.04 + (h - 0.04) * PROP.leg;
/** 서 있을 때 골반 높이 (예전 0.95) */
export const HIPS_Y = legY(0.95);
/** 어깨 높이(몸통 좌표, 예전 0.44) · 줄어든 만큼 — 총처럼 몸통에 붙은 것은 어깨 기준으로 내린다 */
const SHOULDER_Y = 0.44 * PROP.torso;
const SHOULDER_DROP = 0.44 - SHOULDER_Y;
/**
 * 앉아 걷는 다리 하나 [허벅지, 무릎]: 앉은 골반 높이에서 발끝이 땅에 닿게 굽힌다 (RC-169 — 각도를 정해 두면 발이 27cm 묻혔음).
 * step = 앞뒤로 내디딘 정도(rad), lift = 발을 드는 정도 0~1
 */
function duckLeg(step: number, lift: number): [number, number] {
  const seg = 0.46 * PROP.leg;
  const high = 2 * seg - 0.4 * PROP.leg; // 골반에서 땅까지
  const reach = 0.5 * step; // 발이 골반보다 앞(+)
  let shin = 1;
  let half = 1;
  let swing = 0;
  // 발목이 없어 발끝이 정강이 각만큼 내려가므로, 그만큼 발을 들어 몇 번 맞춘다
  for (let i = 0; i < 4; i++) {
    const down = high - 0.24 * Math.max(0, Math.sin(shin)) - 0.07 * lift;
    half = Math.acos(Math.min(1, Math.hypot(down, reach) / (2 * seg)));
    swing = Math.atan2(reach, down);
    shin = half - swing;
  }
  return [-half - swing, half * 2];
}
/** 머리 중심 높이(몸통 좌표): 발에서 1.69m 그대로 (예전 0.95 + 0.06 + 0.68) */
const HEAD_Y = 0.95 + 0.68 - HIPS_Y;
/** 팔 길이 (두 관절 IK 에 같이 넘긴다) */
const ARM_A = UPPER_ARM * PROP.upperArm;
const ARM_B = FOREARM * PROP.forearm;
/** 총 자리(몸통 좌표): 예전 y 에서 어깨가 내려간 만큼 */
const gunY = (y: number) => y - SHOULDER_DROP;

/** 다리 길이(엉덩이~발바닥, 무릎이 조금 굽은 걸 감안) */
const LEG_LEN = 0.9 * PROP.leg;

/**
 * 걸음새 (RC-029): 속도 → 다리 흔드는 크기(amp, rad)와 각속도(omega, rad/s).
 * 디딘 발이 미끄러지지 않게 발 속도(다리 길이 × amp × omega)가 이동 속도와 같도록 omega 를 정한다.
 */
export function gait(sp: number): { amp: number; omega: number; run: number } {
  const run = Math.max(0, Math.min(1, (sp - 5) / 3));
  const amp = Math.min(1, sp / 4.5) * (0.55 + run * 0.4);
  const omega = sp > 0.3 ? Math.min(13, sp / (LEG_LEN * Math.max(amp, 0.2))) : 0;
  return { amp, omega, run };
}
const SKIN = [0xf1c9a5, 0xe0ac83, 0xc68863, 0x8d5a3b, 0xf6d7bd];
const HAIR = [0x2b1d14, 0x4a3020, 0x6b4a2a, 0x111111, 0xb08850, 0x7a3b20];
const PANTS = [0x2f3b4c, 0x3d3a33, 0x4a4f3a, 0x262626, 0x5a4636];

export type Pose = 'ground' | 'fall' | 'chute' | 'dead' | 'ragdoll';

// 팔 IK (ik.ts)
const _t = new THREE.Vector3();
const _gm = new THREE.Matrix4();
/** 엎드렸을 때 팔꿈치로 상체를 드는 각 (라디안) */
const PRONE_CHEST = 0.42;
/** 의자에 앉았을 때 엉덩이 관절 높이(발 기준 m) — 로켓 의자 방석 0.5m 위 (vehicles.ts SEAT_Y) */
const SIT_HIPS_Y = 0.6;
const _gq = new THREE.Quaternion();
const X_AXIS = new THREE.Vector3(1, 0, 0);
const POLE = new THREE.Vector3(0, 0.25, 1);
const CARRY_POLE_L = new THREE.Vector3(-0.8, 0.7, 0.45);
const CARRY_POLE_R = new THREE.Vector3(0.8, 0.7, 0.45);
const _pole = new THREE.Vector3();
const _fight = newFightPose();
const _fq = new THREE.Quaternion();
const _fe = new THREE.Euler();
const _aq = new THREE.Quaternion();
const _bl = new THREE.Quaternion();
const _br = new THREE.Quaternion();
/** 총에서 손이 갈 곳 (총 좌표): 오른손 = 손잡이, 왼손 = 총열 아래 */
export const GRIP = new THREE.Vector3(0, -0.1, -0.06);
/** 앞에총: 총 자리(몸통 좌표)·방향 — 총구가 왼쪽 위로 비스듬히 (사용자가 고른 시안 RC-167) */
const CARRY_POS = new THREE.Vector3(-0.02, 0.13, 0.24);
const CARRY_Q = (() => {
  const z = new THREE.Vector3(0.62, 0.78, 0.1).normalize();
  const x = new THREE.Vector3(-0.5, 0.4, 0.75).cross(z).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z));
})();
const AIM_POS = new THREE.Vector3(-0.1, gunY(0.36), 0.34);
/** 총을 내미는 시간·내리는 시간(초) */
const GUN_UP_SEC = 0.13;
const GUN_DOWN_SEC = 0.35;
export const FOREGRIP = new THREE.Vector3(0, -0.05, 0.19);
export type HeldKind = 'gun' | 'melee' | 'fists' | null;

/** 근접 무기 모델 (손잡이가 원점, 길이 방향 +z) */
export function makeMeleeModels(): Map<string, THREE.Group> {
  const out = new Map<string, THREE.Group>();
  const grip = lambert({ color: 0x1f1b18 });
  const pipe = new THREE.Group();
  const pipeBody = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.85, 8), lambert({ color: 0x8e979f }));
  pipeBody.rotation.x = Math.PI / 2;
  pipeBody.position.z = 0.3;
  const joint = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.08, 8), lambert({ color: 0x6d757c }));
  joint.rotation.x = Math.PI / 2;
  joint.position.z = 0.7;
  pipe.add(pipeBody, joint);
  out.set('pipe', pipe);

  const bat = new THREE.Group();
  const batBody = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.022, 0.85, 10), lambert({ color: 0xb5835a }));
  batBody.rotation.x = Math.PI / 2;
  batBody.position.z = 0.32;
  const tape = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.16, 8), grip);
  tape.rotation.x = Math.PI / 2;
  tape.position.z = -0.03;
  bat.add(batBody, tape);
  out.set('bat', bat);

  const machete = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.16, 8), grip);
  handle.rotation.x = Math.PI / 2;
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.075, 0.52), lambert({ color: 0xd5dbe0, emissive: 0x222222 }));
  blade.position.set(0, 0.012, 0.34);
  machete.add(handle, blade);
  out.set('machete', machete);
  for (const g of out.values()) g.traverse((o) => (o.castShadow = true));
  return out;
}

/** 무기 모델: 몸체 + 총열 + 개머리 + 색 띠 */
export function makeGun(color: THREE.ColorRepresentation): { group: THREE.Group; accent: THREE.MeshStandardMaterial | THREE.MeshToonMaterial } {
  const g = new THREE.Group();
  const dark = standard({ color: 0x2a2c2f, metalness: 0.55, roughness: 0.45 });
  const accent = standard({ color, metalness: 0.2, roughness: 0.6 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, 0.42), dark);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 6), dark);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.02, 0.36);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.14), accent);
  stock.position.set(0, -0.01, -0.31);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 0.05), dark);
  grip.position.set(0, -0.1, -0.06);
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.15, 0.065), accent);
  mag.position.set(0, -0.12, 0.08);
  mag.rotation.x = 0.18;
  // 세부: 위 레일 + 조준경(붉은 점), 총열 덮개, 소염기, 개머리 연결대
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.015, 0.4), dark);
  rail.position.set(0, 0.063, 0.05);
  const sight = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.06, 8), dark);
  sight.rotation.x = Math.PI / 2;
  sight.position.set(0, 0.095, -0.02);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.016, 8), new THREE.MeshBasicMaterial({ color: 0xc0201a }));
  lens.position.set(0, 0.095, 0.011);
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.065, 0.2), standard({ color: 0x1f2124, metalness: 0.3, roughness: 0.7 }));
  guard.position.set(0, 0.01, 0.29);
  const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.06, 6), dark);
  brake.rotation.x = Math.PI / 2;
  brake.position.set(0, 0.02, 0.55);
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.12, 6), dark);
  tube.rotation.x = Math.PI / 2;
  tube.position.set(0, 0.02, -0.2);
  g.add(body, barrel, stock, grip, mag, rail, sight, lens, guard, brake, tube);
  for (const c of g.children) c.castShadow = true;
  return { group: g, accent };
}

export class Humanoid {
  readonly root = new THREE.Group();
  private readonly hips = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly armL = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly elbowL = new THREE.Group();
  private readonly elbowR = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  private readonly kneeL = new THREE.Group();
  private readonly kneeR = new THREE.Group();
  /** 몸 전체 재질(정점 색). 쓰러지면 world 가 회색으로 바랜다 */
  readonly body: THREE.MeshStandardMaterial | THREE.MeshToonMaterial;
  private readonly vest: THREE.Mesh;
  private readonly gun: THREE.Group;
  private readonly gunAccent: THREE.MeshStandardMaterial | THREE.MeshToonMaterial;
  private readonly meleeModels = makeMeleeModels();
  private readonly meleeHolder = new THREE.Group();
  private held: HeldKind = null;
  private attackT = 0;
  private attackDur = ATTACK_TIME;
  /** 맨손: 때린 뒤 가드를 올리고 있는 시간 · 가드 정도(0 내림 ~ 1 올림) */
  private guardHold = 0;
  private guard = 0;
  /** 맨손 연타: 잽 → 잽 → 훅 (punch.ts, RC-168) */
  private readonly combo = new PunchCombo();
  private phase = 0;
  private speed = 0;
  private breath = 0;
  /** 상점 미리보기용: 서 있을 때 총을 겨누지 않고 가슴 앞에 비스듬히 든다 */
  relaxed = false;
  /** 총을 앞으로 내밀고 있나 (견착·조준·쏜 직후, RC-167) — 아니면 앞에총. world 가 정한다 */
  gunUp = false;
  /** 내민 정도 0 앞에총 ~ 1 겨눔 */
  private gunUpW = 0;
  /** 다 내민 총이 몸통에 대해 기운 각 (x 축) */
  private gunTilt = 0;
  /** 이번 프레임에 무기를 겨눈 자세인가 (조준 각을 팔·총에도 입힌다) */
  private aiming = false;

  /** outfit: 상점 스킨. 없으면 기본 스킨. 스킨의 null 색은 판마다 정해지는 색(상의 = 플레이어 색) */
  /** 팔 모양(스킨대로, 가까운 판, 형태 캐시 공유) — 1인칭 팔이 그대로 쓴다 */
  get armParts(): Partial<Record<'armL' | 'armR' | 'elbowL' | 'elbowR', THREE.BufferGeometry>> {
    const def = newBodyOn() ? armSkin(this.def) : this.def;
    const p = buildOutfit(def, { ...this.colors, top: def.topColor ?? this.colors.top }, 0).parts;
    return { armL: p.armL, armR: p.armR, elbowL: p.elbowL, elbowR: p.elbowR };
  }
  /** 참가 번호 — 살색·머리색·얼굴을 정한다 */
  private readonly id: number;
  private readonly face: number | undefined;
  private readonly hair: HairLook | undefined;
  private readonly def: SkinDef;
  private readonly colors: OutfitColors;
  private readonly meshes: Partial<Record<Bone, THREE.Mesh>> = {};
  /** 외곽선 껍데기 (RC-140) — 몸·조끼·총·근접 무기 */
  private hulls: THREE.Mesh[] | null = null;
  private outlineOn = false;
  private opaque = true;
  /** 지금 상세도 (0 가까이 · 1 보통 · 2 멀리) — world 가 거리로 정한다 */
  lod: Lod = 1;
  /** 스킨·색이 같으면 같은 값 (1인칭 팔을 다시 만들지 판단) */
  readonly skinKey: string;

  /** face: 고른 캐릭터의 얼굴 번호 (RC-173). 없으면 번호·스킨으로 정한다. hair: 쓴 머리 (없으면 그 얼굴의 원래 머리) */
  constructor(id: number, color: number, outfit?: SkinDef, face?: number, hair?: HairLook) {
    this.id = id;
    this.face = face;
    this.hair = hair;
    const def = outfit ?? DATA.economy.skins[DATA.economy.defaultSkin]!;
    const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
    const colors: OutfitColors = {
      skin: hex(SKIN[id % SKIN.length]!),
      hair: def.hairColor ?? hex(HAIR[(id * 7) % HAIR.length]!),
      top: def.topColor ?? hex(color),
      bottom: def.bottomColor ?? hex(PANTS[(id * 3) % PANTS.length]!),
    };
    this.def = def;
    this.colors = colors;
    const built = buildOutfit(def, colors, this.lod);
    this.skinKey = JSON.stringify([def, colors]);
    this.body = standard({ vertexColors: true, roughness: 0.84, metalness: 0, map: fabricTexture() });
    applySurfaces(this.body);

    // 뼈대
    this.hips.position.y = HIPS_Y;
    this.legL.position.set(built.legX, -0.04, 0);
    this.legR.position.set(-built.legX, -0.04, 0);
    this.kneeL.position.y = this.kneeR.position.y = -0.46 * PROP.leg;
    this.torso.position.y = 0.06;
    // 대두(RC-144)가 목·어깨에 파묻히지 않게 2cm 올림 — 새 몸 머리 자리도 여기서 정해지므로 바꾸면 hitbox.ts 도 같이
    this.head.position.y = HEAD_Y;
    this.head.scale.setScalar(built.headScale);
    this.armL.position.set(built.armX, SHOULDER_Y, 0);
    this.armR.position.set(-built.armX, SHOULDER_Y, 0);
    this.elbowL.position.y = this.elbowR.position.y = -ARM_A;
    this.legL.add(this.kneeL);
    this.legR.add(this.kneeR);
    this.armL.add(this.elbowL);
    this.armR.add(this.elbowR);
    this.hips.add(this.legL, this.legR);
    this.torso.add(this.head, this.armL, this.armR);

    // 관절마다 합친 메시 하나
    const bones: Record<Bone, THREE.Group> = {
      hips: this.hips, torso: this.torso, head: this.head, armL: this.armL, armR: this.armR,
      elbowL: this.elbowL, elbowR: this.elbowR, legL: this.legL, legR: this.legR, kneeL: this.kneeL, kneeR: this.kneeR,
    };
    for (const [bone, geo] of Object.entries(built.parts) as [Bone, THREE.BufferGeometry][]) {
      const m = new THREE.Mesh(geo, this.body);
      m.castShadow = true;
      m.receiveShadow = true; // 팔·모자가 몸에 드리우는 그림자 → 입체감
      bones[bone].add(m);
      this.meshes[bone] = m;
    }
    // 비율 (RC-151): 관절 메시만 세로로 늘리고 줄임 (껍데기는 메시의 자식이라 같이 따라감)
    const stretch: Partial<Record<Bone, number>> = { legL: PROP.leg, legR: PROP.leg, kneeL: PROP.leg, kneeR: PROP.leg, armL: PROP.upperArm, armR: PROP.upperArm, elbowL: PROP.forearm, elbowR: PROP.forearm, torso: PROP.torso };
    for (const [bone, k] of Object.entries(stretch) as [Bone, number][]) this.meshes[bone]?.scale.setY(k);

    // 방어구 조끼 (주우면 보인다)
    this.vest = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.34 * PROP.torso, 0.3), standard({ color: 0x3e5a40, roughness: 0.9 }));
    this.vest.position.y = 0.29 * PROP.torso;
    this.vest.visible = false;
    this.vest.castShadow = true;
    this.torso.add(this.vest);

    // 근접 무기: 오른손에 쥔다
    this.meleeHolder.position.y = -0.29 * PROP.forearm;
    for (const g of this.meleeModels.values()) {
      g.visible = false;
      this.meleeHolder.add(g);
    }
    this.elbowR.add(this.meleeHolder);

    // 총: 몸통 앞, 오른쪽 어깨에 견착
    const gun = makeGun(0x888888);
    this.gun = gun.group;
    this.gunAccent = gun.accent;
    this.gun.position.set(-0.1, gunY(0.36), 0.34);
    this.gun.visible = false;
    this.torso.add(this.gun);

    this.hips.add(this.torso);
    this.root.add(this.hips);
    // 새 몸(기본, RC-172): 모델이 오면 관절 메시를 숨기고 뼈 몸을 단다. 남녀는 스킨을 따른다(G3a — 상점에서 본 그대로)
    if (newBodyOn()) withBody(def.body, (t) => this.attachNewBody(t));
    // 외곽선 껍데기는 처음 켤 때 만든다 (끈 화질·예전 그림·상점 미리보기는 계산하지 않음 — RC-140 검증)
  }

  /** 새 몸 — 있으면 관절 메시 대신 보인다 */
  private newBody: SkinnedBody | null = null;
  private attachNewBody(t: Parameters<Parameters<typeof withBody>[1]>[0]): void {
    if (this.newBody) return;
    this.newBody = new SkinnedBody(t, {
      root: this.root, hips: this.hips, torso: this.torso, head: this.head, armL: this.armL, armR: this.armR,
      elbowL: this.elbowL, elbowR: this.elbowR, legL: this.legL, legR: this.legR, kneeL: this.kneeL, kneeR: this.kneeR,
      hipsY: HIPS_Y, forearm: ARM_B,
    }, this.colors, this.def, this.id, this.face, this.hair);
    // 예전 관절 메시는 숨기는 대신 장면에서 떼어 낸다 (매 프레임 행렬 갱신을 건너뜀 — G2b 성능). 지오메트리 교체(setLod)는 그대로 됨
    for (const m of Object.values(this.meshes)) if (m) { m.visible = false; m.removeFromParent(); }
    this.newBody.setLod(this.lod);
    // 모델이 늦게 왔으면 이미 쓰고 있던 헬멧도 새 머리로 옮긴다 (G2c-2c)
    if (this.helmet) this.fitToNewHead(this.helmet);
    this.newBody.setHelmeted(!!this.helmet?.visible);
    if (this.hulls) {
      const extra = addHulls(this.newBody.group);
      this.hulls.push(...extra);
      showHulls(extra, this.outlineOn && this.opaque);
    }
    this.newBody.update();
  }

  /** 예전 머리 좌표로 만든 메시를 새 몸 머리 크기에 맞춰 머리 뼈에 붙인다 */
  private fitToNewHead(m: THREE.Mesh): void {
    this.newBody?.attachHeadProp(m, { ...OLD_SKULL, sx: OLD_SKULL.sx(this.def.body === 'female') });
  }

  /** 죽은 몸을 회색으로 조금씩 바램 (world 가 매 프레임 — 새 몸 재질도 같이) */
  fadeDead(k: number): void {
    this.body.color.lerp(DEAD_GREY, k);
    if (this.newBody) for (const m of this.newBody.materials()) (m as THREE.MeshLambertMaterial).color?.lerp(DEAD_GREY, k);
  }

  /** 외곽선 켜고 끄기 (반투명일 땐 숨김) */
  setOutline(on: boolean): void {
    if (on === this.outlineOn) return;
    this.outlineOn = on;
    this.dressHulls();
  }

  /** 껍데기 지오메트리를 지금 상세도에 맞춘다 (꺼져 있는 동안 바뀐 LOD 는 켤 때 맞춤) */
  private syncHulls(): void {
    for (const m of [...Object.values(this.meshes), this.helmet]) {
      const hull = m?.userData.hull as THREE.Mesh | undefined;
      if (hull) hull.geometry = hullGeometry(m!.geometry);
    }
  }

  /** 총구의 월드 위치 (총을 들고 있을 때만 out 을 바꾼다) */
  muzzleWorld(out: THREE.Vector3): void {
    if (this.held !== 'gun') return;
    if (this.gunUpW < 0.9 && this.stance !== 2) {
      // 앞에총에서 막 쏨: 총이 나가는 중이라, 다 내민 자리의 총구로 (안 그러면 궤적이 머리 옆에서 시작)
      this.torso.updateWorldMatrix(true, false);
      out.set(0, 0.02, 0.58).applyAxisAngle(X_AXIS, this.gunTilt).add(AIM_POS);
      this.torso.localToWorld(out);
      return;
    }
    this.gun.updateWorldMatrix(true, false);
    this.gun.localToWorld(out.set(0, 0.02, 0.58));
  }

  /** 몸 투명도 (카메라가 아주 가까울 때 반투명) */
  /** 상세도 바꾸기: 관절 메시의 지오메트리만 바꾼다 (같은 스킨·색은 캐시 공유, RC-029) */
  setLod(lod: Lod): void {
    if (lod === this.lod) return;
    this.lod = lod;
    this.newBody?.setLod(lod);
    const parts = buildOutfit(this.def, this.colors, lod).parts;
    for (const [bone, m] of Object.entries(this.meshes) as [Bone, THREE.Mesh][]) {
      const g = parts[bone];
      if (g) {
        m.geometry = g;
      }
    }
    if (this.bare && this.meshes.head) this.meshes.head.geometry = buildBareHead(this.def, this.colors, lod);
    if (this.outlineOn) this.syncHulls();
  }

  /** 주운 헬멧 (G2c-2b) — 머리 관절의 자식이라 고개·흐물을 따라감. 몸 재질이라 반투명도 같이 */
  private helmet: THREE.Mesh | null = null;
  /** 쓰고 있는 헬멧 특성 (undefined = 안 씀, null = 기본 헬멧) */
  private helmetTrait: string | null | undefined = undefined;
  /** 스킨 모자를 숨긴 머리인가 */
  private bare = false;
  /** 헬멧 쓰기·벗기 — 예전 몸은 머리 관절에, 새 몸은 머리 뼈에 크기를 맞춰 (G2c-2c) */
  setHelmet(trait: string | null | undefined): void {
    if (trait === this.helmetTrait) return;
    this.helmetTrait = trait;
    if (trait !== undefined) {
      const g = helmetGeometry(trait);
      if (!this.helmet) {
        this.helmet = new THREE.Mesh(g, this.body);
        this.helmet.castShadow = true;
        if (this.newBody) this.fitToNewHead(this.helmet);
        else this.head.add(this.helmet);
        if (this.hulls) {
          const h = addHull(this.helmet);
          this.hulls.push(h);
          h.visible = this.outlineOn && this.opaque;
        }
      } else this.helmet.geometry = g;
    }
    if (this.helmet) this.helmet.visible = trait !== undefined;
    this.newBody?.setHelmeted(trait !== undefined);
    this.setBare(trait !== undefined);
  }

  /** 죽어서 헬멧이 벗겨짐 — 헬멧만 없애고 스킨 모자는 숨긴 채로 (헬멧 밑에서 모자가 튀어나오지 않게) */
  loseHelmet(): void {
    this.helmetTrait = undefined;
    if (this.helmet) this.helmet.visible = false;
  }

  /** 머리 위에 보이는 헬멧의 월드 행렬 (안 보이면 null) */
  helmetWorld(): THREE.Matrix4 | null {
    if (!this.helmet?.visible) return null;
    this.helmet.updateWorldMatrix(true, false);
    return this.helmet.matrixWorld;
  }

  get outlined(): boolean {
    return this.outlineOn && this.opaque;
  }

  private setBare(on: boolean): void {
    const want = on && this.def.hat !== 'none';
    if (want !== this.bare) {
      this.bare = want;
      const m = this.meshes.head;
      const g = want ? buildBareHead(this.def, this.colors, this.lod) : buildOutfit(this.def, this.colors, this.lod).parts.head;
      if (m && g) m.geometry = g;
    }
    if (this.outlineOn) this.syncHulls();
  }

  setOpacity(a: number): void {
    const t = a < 0.999;
    for (const m of this.newBody ? [this.body, ...this.newBody.materials()] : [this.body]) {
      if (m.transparent !== t) {
        m.transparent = t;
        // 새 몸은 반투명해도 깊이를 적는다 — 안 그러면 뒷머리·옷 안쪽이 얼굴 위로 비친다 (RC-165)
        m.depthWrite = !t || m !== this.body;
        m.needsUpdate = true;
      }
      fadePostKind(m, t);
      m.opacity = a;
    }
    if (this.opaque !== !t) {
      this.opaque = !t;
      this.dressHulls();
    }
  }
  /** 껍데기 만들기·보이기. 반투명한 동안은 만들지 않고 기다린다 (addHulls 가 투명 재질을 건너뛰어 끝까지 안 생기던 것 — RC-165 검증) */
  private dressHulls(): void {
    const show = this.outlineOn && this.opaque;
    if (show) {
      if (!this.hulls) this.hulls = addHulls(this.root);
      this.syncHulls();
    }
    if (this.hulls) showHulls(this.hulls, show);
  }

  setArmor(on: boolean): void {
    this.vest.visible = on;
  }

  /** 손에 든 것: 총(색), 근접 무기(id), 맨손 */
  setHeld(kind: HeldKind, id: string | null, color: string | null): void {
    this.held = kind;
    this.gun.visible = kind === 'gun';
    if (kind === 'gun' && color) this.gunAccent.color.set(color);
    for (const [mid, g] of this.meleeModels) g.visible = kind === 'melee' && mid === id;
  }

  /** 주먹·근접 공격 동작 시작 */
  attack(): void {
    if (this.held === 'fists') this.combo.start();
    else this.attackT = this.attackDur = ATTACK_TIME;
    this.guardHold = GUARD_HOLD;
  }

  /** 착지한 뒤 지난 시간(초) — world 가 정한다. LAND_TIME 동안 무릎을 굽혔다 편다 (RC-034) */
  landT = 99;
  /** 자세 (RC-054): 0 서기 · 1 앉기 · 2 엎드리기 — world 가 매 프레임 정한다 */
  stance = 0;
  /** 앉기·엎드리기 정도 0~1 (바꾸는 시간 동안 천천히 — 서버의 enterSec 과 비슷하게) */
  crouchW = 0;
  proneW = 0;
  /** 두 손이 잡을 곳 [왼손, 오른손] (캐릭터 발 기준 좌표, 앞 +z) — 카트 손잡이 (RC-085). null 이면 평소대로 */
  grip: [THREE.Vector3, THREE.Vector3] | null = null;
  /** 의자에 앉음 (RC-088 로켓 의자): 허벅지 수평·정강이 수직·엉덩이 = 방석 높이. world 가 매 프레임 정한다 */
  seated = false;
  private seatW = 0;
  /** 쓰러진 뒤 지난 시간(초) — world 가 정한다 (처음 보는 쓰러진 몸은 큰 값 → 동작 없이 누운 채) */
  deathT = 99;
  /** 날아가는 몸의 허우적거림 세기 0~1 (래그돌 S1, world 가 속도로 정함) */
  flail = 0;
  private readonly blendJoints: THREE.Object3D[] = [];
  private readonly prevRot: number[] = [];
  private readonly prevArmL = new THREE.Quaternion();
  private readonly prevArmR = new THREE.Quaternion();
  private prevHipsY = HIPS_Y;
  /** 흐물 (RC-145 캐릭터 C3): 관절마다 [x 각, x 속도, z 각, z 속도] — 기본 자세 위에 더하는 덜렁임(다음 프레임 전에 뺀다) */
  private readonly wob: number[] = [];
  private wobSpeed = 0;
  private wobYaw = 0;
  private wobHipsY = HIPS_Y;
  /** 흐물 세기 (0 = 끔) — 상점 미리보기 등에서 끌 수 있다 */
  floppy = 1;
  private wobJ: THREE.Object3D[] | null = null;
  private wobJoints(): THREE.Object3D[] {
    return (this.wobJ ??= [this.armL, this.armR, this.elbowL, this.elbowR, this.kneeL, this.kneeR, this.torso, this.head]);
  }

  /**
   * movedDist: 이번 프레임에 이동한 거리, aimPitch: 조준 상하 각(위 +) — 머리·상체·팔·총이 따라간다.
   * RC-029: 목표 자세를 계산한 뒤 관절마다 지난 프레임 자세에서 부드럽게 따라간다(서기·걷기·조준·주먹 전환이 툭 끊기지 않게)
   */
  animate(dt: number, movedDist: number, pose: Pose, aimPitch = 0): void {
    const J = this.blendJoints;
    if (J.length === 0) J.push(this.legL, this.legR, this.armL, this.armR, this.kneeL, this.kneeR, this.elbowL, this.elbowR, this.torso, this.head, this.hips);
    this.unwobble();
    for (let i = 0; i < J.length; i++) {
      const r = J[i]!.rotation;
      this.prevRot[i * 3] = r.x;
      this.prevRot[i * 3 + 1] = r.y;
      this.prevRot[i * 3 + 2] = r.z;
    }
    this.prevHipsY = this.hips.position.y;
    this.prevArmL.copy(this.armL.quaternion);
    this.prevArmR.copy(this.armR.quaternion);
    this.targetPose(dt, movedDist, pose, aimPitch);
    _bl.copy(this.armL.quaternion);
    _br.copy(this.armR.quaternion);
    const k = 1 - Math.exp(-(this.held === 'fists' && this.combo.active ? PUNCH_BLEND : POSE_BLEND) * dt);
    for (let i = 0; i < J.length; i++) {
      const r = J[i]!.rotation;
      r.set(this.prevRot[i * 3]! + (r.x - this.prevRot[i * 3]!) * k, this.prevRot[i * 3 + 1]! + (r.y - this.prevRot[i * 3 + 1]!) * k, this.prevRot[i * 3 + 2]! + (r.z - this.prevRot[i * 3 + 2]!) * k);
    }
    // 위팔은 회전 전체를 한 번에 — 축마다 따로 섞으면 크게 돌 때(훅) 팔이 엉뚱한 데로 꺾인다 (RC-168)
    this.armL.quaternion.copy(this.prevArmL.slerp(_bl, k));
    this.armR.quaternion.copy(this.prevArmR.slerp(_br, k));
    this.hips.position.y = this.prevHipsY + (this.hips.position.y - this.prevHipsY) * k;
    this.wobble(dt, pose);
    this.newBody?.setHands({ held: this.held, pose, speed: this.speed, gunUp: this.gunUpW > 0.3 || this.stance === 2, fighting: this.combo.active || this.attackT > 0 || this.guardHold > 0, handlebar: !!this.grip }, dt);
    this.newBody?.update();
  }

  /** 지난 프레임에 더한 덜렁임을 빼서 기본 자세로 되돌린다 (자세 보간이 덜렁임을 먹지 않게) */
  private unwobble(): void {
    const W = this.wob;
    if (W.length === 0) return;
    for (let i = 0; i < WOB_JOINTS; i++) {
      const r = this.wobJoints()[i]!.rotation;
      r.x -= W[i * 4]!;
      r.z -= W[i * 4 + 2]!;
    }
  }

  /**
   * 흐물 (RC-145, 사용자 선택 '아주 흐물'): 몸의 가속·회전·발 디딤을 덜 감쇠된 용수철로 팔·팔꿈치·무릎·몸통·머리에 전한다.
   * 화면만(판정 무관). 총을 들면 팔은 뺌(두 손이 총에 붙어 있게), 엎드리면 다리는 뺌
   */
  private wobble(dt: number, pose: Pose): void {
    const W = this.wob;
    if (W.length === 0) for (let i = 0; i < WOB_JOINTS * 4; i++) W.push(0);
    const off = pose === 'dead' || pose === 'ragdoll' || this.floppy <= 0;
    if (off) W.fill(0); // 쓰러지거나 날아가면 덜렁임 끝 (래그돌·허우적이 맡음)
    // 손이 무엇을 쥐면(총 = 팔, 카트 손잡이 = 팔·몸통) 그 관절의 덜렁임을 바로 지워 손이 떨어지지 않게
    const gun = this.held === 'gun';
    const grip = this.grip !== null;
    if (gun || grip) for (let i = 0; i < (grip ? 7 : 4); i++) W.fill(0, i * 4, i * 4 + 4);
    if (off) return;
    if (dt > 0) this.wobStep(dt, gun || grip, grip);
    for (let i = 0; i < WOB_JOINTS; i++) {
      const r = this.wobJoints()[i]!.rotation;
      r.x += W[i * 4]!;
      r.z += W[i * 4 + 2]!;
      // 팔꿈치(음수로 굽음)·무릎(양수로 굽음)이 반대로 꺾이지 않게
      const over = i === 2 || i === 3 ? Math.max(0, r.x) : i === 4 || i === 5 ? Math.min(0, r.x) : 0;
      if (over !== 0) {
        r.x -= over;
        W[i * 4] = W[i * 4]! - over;
        W[i * 4 + 1] = 0;
      }
    }
  }

  /** 용수철 한 걸음 (noArms: 팔 4관절 구동 없음, noTorso: 무릎·몸통도 — 카트 손잡이) */
  private wobStep(dt: number, noArms: boolean, noTorso: boolean): void {
    const W = this.wob;
    const h = Math.min(dt, 0.05);
    const yaw = this.root.rotation.y;
    let dyaw = yaw - this.wobYaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    this.wobYaw = yaw;
    const acc = (this.speed - this.wobSpeed) / h; // 앞뒤 가속 (m/s²)
    this.wobSpeed = this.speed;
    const turn = Math.max(-8, Math.min(8, dyaw / h)); // 회전 속도 (rad/s)
    const bump = (this.hips.position.y - this.wobHipsY) / h; // 위아래 (발 디딤·착지)
    this.wobHipsY = this.hips.position.y;
    const prone = this.proneW > 0.5;
    const f = this.floppy;
    for (let i = 0; i < WOB_JOINTS; i++) {
      const [kx, kz, ax, az, by, lim, stiff] = WOB_SPEC[i]!;
      const arm = i < 4;
      const leg = i >= 4 && i < 6;
      const g = (arm && noArms ? 0 : 1) * ((leg && prone) || (noTorso && i < 7) ? 0 : 1) * f;
      // 구동: 가속은 앞뒤(x), 회전은 옆(z), 디딤은 x (팔은 좌우 반대로 벌어짐)
      const side = WOB_SIDE[i]!;
      const dx = (-acc * kx + bump * by) * g;
      const dz = (-turn * kz * (az ? 1 : side) + Math.abs(bump) * ax * side) * g;
      for (let o = 0; o <= 2; o += 2) {
        const d = o === 0 ? dx : dz; // 프레임마다 배열을 만들지 않게
        let a = W[i * 4 + o]!;
        let v = W[i * 4 + o + 1]!;
        // 덜 감쇠된 용수철: a'' = -stiff·a - damp·a' + d
        v += (-stiff * a - WOB_DAMP * Math.sqrt(stiff) * v + d) * h;
        a += v * h;
        if (a > lim) (a = lim), (v = Math.min(0, v));
        else if (a < -lim) (a = -lim), (v = Math.max(0, v));
        W[i * 4 + o] = a;
        W[i * 4 + o + 1] = v;
      }
    }
  }

  private targetPose(dt: number, movedDist: number, pose: Pose, aimPitch: number): void {
    const instSpeed = dt > 0 ? movedDist / dt : 0;
    this.speed += (Math.min(instSpeed, 12) - this.speed) * Math.min(1, dt * 10);
    this.breath += dt;
    this.attackT = Math.max(0, this.attackT - dt);
    this.guardHold = Math.max(0, this.guardHold - dt);
    const L = this.legL.rotation;
    const R = this.legR.rotation;
    const AL = this.armL.rotation;
    const AR = this.armR.rotation;
    // 기본값으로 되돌린 뒤 자세를 입힌다
    for (const g of [this.legL, this.legR, this.armL, this.armR, this.kneeL, this.kneeR, this.elbowL, this.elbowR, this.torso, this.head]) g.rotation.set(0, 0, 0);
    this.hips.position.y = HIPS_Y;
    this.hips.rotation.set(0, 0, 0);
    this.aiming = false;

    if (pose === 'fall') {
      // 스카이다이빙: 팔다리를 벌린다 (몸 전체는 world 가 앞으로 눕힌다)
      AL.z = 1.25;
      AR.z = -1.25;
      this.elbowL.rotation.x = -0.6;
      this.elbowR.rotation.x = -0.6;
      L.z = 0.25;
      R.z = -0.25;
      this.kneeL.rotation.x = 0.7;
      this.kneeR.rotation.x = 0.7;
      this.head.rotation.x = -0.6;
      const flap = Math.sin(this.breath * 9) * 0.06;
      AL.z += flap;
      AR.z -= flap;
      return;
    }
    if (pose === 'chute') {
      // 낙하산 줄을 잡고 매달림
      AL.x = -2.7;
      AR.x = -2.7;
      AL.z = 0.25;
      AR.z = -0.25;
      // 무릎을 많이 굽혀 매달린 느낌 (사용자 선택 RC-167)
      const sway = Math.sin(this.breath * 2) * 0.12;
      L.x = -0.95 + sway;
      R.x = -0.76 - sway;
      this.kneeL.rotation.x = 1.55;
      this.kneeR.rotation.x = 1.4;
      return;
    }
    if (pose === 'ragdoll') {
      // 날아가는 몸 (화면 연출): 힘 빠진 팔다리가 속도만큼 허우적거리다 누운 자세로 (몸 전체 구르기는 world)
      const a = this.flail;
      const b = this.breath;
      AL.z = 0.9 + 0.7 * a * Math.sin(b * 13);
      AR.z = -0.4 - 0.9 * a * Math.sin(b * 11 + 1);
      AL.x = -0.9 * a * Math.sin(b * 9 + 2);
      AR.x = -0.4 - 0.8 * a * Math.sin(b * 10);
      this.elbowL.rotation.x = -0.3 - 0.5 * a;
      this.elbowR.rotation.x = -0.3 - 0.5 * a * Math.sin(b * 8);
      L.z = 0.15 + 0.35 * a;
      R.z = -0.1 - 0.3 * a;
      L.x = 0.5 * a * Math.sin(b * 10);
      R.x = 0.3 - 0.5 * a * Math.sin(b * 12 + 1);
      this.kneeL.rotation.x = 0.3 + 0.6 * a;
      this.kneeR.rotation.x = 0.5 + 0.4 * a;
      this.head.rotation.x = -0.5 * a;
      this.head.rotation.y = 0.6 * (1 - a);
      return;
    }
    if (pose === 'dead' && this.deathT < DEATH_KNEEL) {
      // 쓰러지는 첫 동작: 무릎이 꺾이며 주저앉고 손을 앞으로 짚는다 (몸 전체 기울기는 world)
      this.hips.position.y = legY(0.95 - 0.3);
      L.x = -1.1;
      R.x = -0.7;
      this.kneeL.rotation.x = 1.9;
      this.kneeR.rotation.x = 1.4;
      AL.x = -0.9;
      AR.x = -0.7;
      this.elbowL.rotation.x = -0.2;
      this.elbowR.rotation.x = -0.3;
      this.torso.rotation.x = 0.35;
      this.head.rotation.x = 0.3;
      return;
    }
    if (pose === 'dead') {
      AL.z = 0.9;
      AR.z = -0.4;
      AR.x = -0.4;
      L.z = 0.15;
      R.x = 0.3;
      this.kneeR.rotation.x = 0.5;
      this.head.rotation.y = 0.6;
      return;
    }

    this.groundPose(dt);
    const land = landCrouch(this.landT);
    if (land > 0) {
      // 착지: 골반을 낮추고 무릎을 굽히며 상체를 숙여 충격을 받는다
      this.hips.position.y -= 0.24 * PROP.leg * land;
      this.legL.rotation.x -= 0.75 * land;
      this.legR.rotation.x -= 0.6 * land;
      this.kneeL.rotation.x += 1.4 * land;
      this.kneeR.rotation.x += 1.2 * land;
      this.torso.rotation.x += 0.35 * land;
      this.armL.rotation.z += 0.35 * land;
      this.armR.rotation.z -= 0.35 * land;
    }
    this.applyAim(Math.max(-1.2, Math.min(1.2, aimPitch)));
    this.applyStance(dt, aimPitch);
    if (this.grip) {
      // 손잡이 잡기: 캐릭터 좌표 → 몸통 좌표로 옮겨 두 팔 IK
      this.hips.updateMatrix();
      this.torso.updateMatrix();
      _gm.multiplyMatrices(this.hips.matrix, this.torso.matrix).invert();
      reach(this.armL, this.elbowL, _t.copy(this.grip[0]).applyMatrix4(_gm), POLE, ARM_A, ARM_B);
      reach(this.armR, this.elbowR, _t.copy(this.grip[1]).applyMatrix4(_gm), POLE, ARM_A, ARM_B);
    }
  }

  /**
   * 앉기·엎드리기 (RC-054). 진지한 자세: 앉으면 한쪽 무릎을 꿇고(움직이면 낮게 걷기), 엎드리면 팔꿈치로 상체를 받치고 총을 앞으로 겨눈다.
   * 몸 전체를 눕히는 회전은 world 가 proneW 로 한다
   */
  private applyStance(dt: number, aimPitch: number): void {
    const toward = (v: number, want: number, sec: number) => (want > v ? Math.min(want, v + dt / sec) : Math.max(want, v - dt / sec));
    this.crouchW = toward(this.crouchW, this.stance === 1 ? 1 : 0, 0.25);
    this.proneW = toward(this.proneW, this.stance === 2 ? 1 : 0, this.stance === 2 ? 0.6 : 0.7);
    const L = this.legL.rotation;
    const R = this.legR.rotation;
    const cw = this.crouchW * (1 - this.proneW);
    if (cw > 0) {
      const mv = Math.max(0, Math.min(1, this.speed / 1.5));
      const sw = Math.sin(this.phase) * 0.35 * mv;
      // 멈춤: 왼발 딛고 오른 무릎 꿇기 / 이동: 두 다리 굽혀 낮게 걷기
      const [wl, wlk] = duckLeg(sw, Math.max(0, Math.cos(this.phase)) * mv);
      const [wr, wrk] = duckLeg(-sw, Math.max(0, -Math.cos(this.phase)) * mv);
      const lx = -1.4 + (wl + 1.4) * mv;
      const rx = -0.2 + (wr + 0.2) * mv;
      const lk = 1.5 + (wlk - 1.5) * mv;
      const rk = 1.9 + (wrk - 1.9) * mv;
      L.x += (lx - L.x) * cw;
      R.x += (rx - R.x) * cw;
      L.z *= 1 - cw;
      R.z *= 1 - cw;
      this.kneeL.rotation.x += (lk - this.kneeL.rotation.x) * cw;
      this.kneeR.rotation.x += (rk - this.kneeR.rotation.x) * cw;
      // 골반은 지금 다리 모양에서 발이 땅에 닿는 만큼만 낮춘다 — 앉는 정도에 비례해 낮추면 다리가 덜 굽은 중간에 발이 20cm 묻힘 (RC-169)
      const seg = 0.46 * PROP.leg;
      const drop = (thigh: number, knee: number) => {
        const shin = thigh + knee;
        return seg * (2 - Math.cos(thigh) - Math.cos(shin)) - 0.17 * Math.max(0, Math.sin(shin)); // 뒤꿈치를 들면 발끝이 내려감
      };
      const fit = Math.max(0, Math.min(drop(L.x, this.kneeL.rotation.x), drop(R.x, this.kneeR.rotation.x)));
      const done = cw ** 8; // 다 앉으면 예전 높이 그대로 (판정이 이 높이에 맞춰져 있음)
      this.hips.position.y -= fit * (1 - done) + 0.4 * PROP.leg * done;
      this.hips.rotation.z *= 1 - cw;
      this.torso.rotation.x += 0.18 * cw;
      this.head.rotation.x -= 0.12 * cw; // 숙인 만큼 고개를 들어 앞을 본다
    }
    // 의자에 앉기 (RC-088): 엉덩이를 방석(SIT_HIPS_Y)에, 허벅지 앞으로 수평, 무릎 90°, 등은 살짝 기댐
    this.seatW = toward(this.seatW, this.seated ? 1 : 0, 0.2);
    const sw = this.seatW;
    if (sw > 0) {
      L.x += (-1.5 - L.x) * sw;
      R.x += (-1.5 - R.x) * sw;
      L.z += (0.1 - L.z) * sw;
      R.z += (-0.1 - R.z) * sw;
      this.kneeL.rotation.x += (1.5 - this.kneeL.rotation.x) * sw;
      this.kneeR.rotation.x += (1.5 - this.kneeR.rotation.x) * sw;
      this.hips.position.y += (SIT_HIPS_Y - this.hips.position.y) * sw;
      this.hips.rotation.z *= 1 - sw;
      this.torso.rotation.x -= 0.08 * sw;
    }
    const pw = this.proneW;
    if (pw <= 0) return;
    // 엎드림: 다리는 곧게 조금 벌리고(기어갈 때 번갈아 굽힘), 상체는 팔꿈치로 받쳐 든다
    const crawl = Math.max(0, Math.min(1, this.speed / 0.8));
    const cs = Math.sin(this.phase * 0.8);
    const lerp = (a: number, b: number) => a + (b - a) * pw;
    L.x = lerp(L.x, 0);
    R.x = lerp(R.x, 0);
    L.z = lerp(L.z, 0.14 + Math.max(0, cs) * 0.35 * crawl);
    R.z = lerp(R.z, -0.14 - Math.max(0, -cs) * 0.35 * crawl);
    this.kneeL.rotation.x = lerp(this.kneeL.rotation.x, Math.max(0, cs) * 0.9 * crawl);
    this.kneeR.rotation.x = lerp(this.kneeR.rotation.x, Math.max(0, -cs) * 0.9 * crawl);
    this.hips.position.y = lerp(this.hips.position.y, HIPS_Y);
    this.hips.rotation.set(lerp(this.hips.rotation.x, 0), lerp(this.hips.rotation.y, 0), lerp(this.hips.rotation.z, 0));
    const look = Math.max(-0.5, Math.min(0.6, aimPitch));
    const lift = PRONE_CHEST + look * 0.3;
    this.torso.rotation.set(lerp(this.torso.rotation.x, -lift), lerp(this.torso.rotation.y, 0), lerp(this.torso.rotation.z, 0));
    // 머리: 누운 몸에서 앞(진행 방향)을 보도록 크게 든다
    this.head.rotation.set(lerp(this.head.rotation.x, -(Math.PI / 2 - lift) - look * 0.7), lerp(this.head.rotation.y, 0), 0);
    if (pw < 0.5) return;
    const AL = this.armL.rotation;
    const AR = this.armR.rotation;
    if (this.held === 'gun') {
      // 총을 머리 앞·땅 조금 위에 놓고 두 손을 IK 로 (총구 = 진행 방향 + 조준 상하 각)
      this.aiming = true;
      this.gun.position.set(-0.12, gunY(0.7), 0.07);
      this.gun.rotation.set(-(Math.PI / 2 - lift) - look * 0.7, 0, 0);
      this.gun.updateMatrix();
      reach(this.armR, this.elbowR, _t.copy(GRIP).applyMatrix4(this.gun.matrix), POLE, ARM_A, ARM_B);
      reach(this.armL, this.elbowL, _t.copy(FOREGRIP).applyMatrix4(this.gun.matrix), POLE, ARM_A, ARM_B);
    } else {
      // 맨손·근접: 팔꿈치를 땅에 대고 팔뚝을 앞으로
      // 위팔은 어깨에서 조금 앞쪽 아래로(팔꿈치가 땅), 아래팔은 땅 위로 앞으로 뻗는다 — 손이 위로 들리지 않게
      AL.set(-1.5, 0, -0.25);
      AR.set(-1.5, 0, 0.25);
      this.elbowL.rotation.set(-1.2 + Math.max(0, -cs) * 0.4 * crawl, 0, 0);
      this.elbowR.rotation.set(-1.2 + Math.max(0, cs) * 0.4 * crawl, 0, 0);
    }
  }

  /**
   * 조준 상하 각을 입힌다: 상체가 40%(허리를 굽힘), 머리가 나머지를 맡아 눈이 조준점을 본다.
   * 무기를 겨눈 팔·총은 상체 기울기에 더해 나머지 각만큼 더 든다 → 총구가 조준 방향.
   * (three.js: rotation.x 가 - 이면 앞쪽이 위로 들린다)
   */
  private applyAim(look: number): void {
    // 걷고 달리며 숙인 만큼은 총을 다시 든다 (안 그러면 달리며 쏠 때 총이 조준보다 16° 아래를 봄 — RC-167 검증)
    this.gunTilt = -look * 0.6 - this.torso.rotation.x;
    const run = Math.max(0, Math.min(1, (this.speed - 5) / 3));
    const follow = 1 - run * 0.7 * (1 - this.gunUpW); // 전력 질주 중엔 조금만 따라간다 (쏘는 중이면 그대로)
    const body = look * 0.4 * follow;
    const rest = look * 0.6 * follow;
    this.torso.rotation.x -= body;
    this.head.rotation.x -= rest;
    if (this.aiming) {
      this.armR.rotation.x -= rest;
      this.armL.rotation.x -= rest;
      // 총은 내민 만큼만 조준 각을 따라간다 (앞에총은 몸통을 따라감)
      this.gun.quaternion.premultiply(_gq.setFromAxisAngle(X_AXIS, this.gunTilt * this.gunUpW));
      // 총을 겨눈 자세(서기·걷기): 두 손을 IK 로 손잡이·총열에 붙인다 — 팔 각도만 정하면 손이 총을 지나쳐
      // 허공을 잡은 것처럼 보였다 (2026-12-09 사용자 지적). 달리기·엎드리기 자세와 같은 방식
      if (this.held === 'gun') {
        this.gun.updateMatrix();
        // 앞에총일 땐 팔꿈치를 바깥 아래로 (겨눌 때 방향 그대로면 팔꿈치가 가슴 속으로 들어감)
        const w = this.gunUpW;
        reach(this.armR, this.elbowR, _t.copy(GRIP).applyMatrix4(this.gun.matrix), _pole.lerpVectors(CARRY_POLE_R, POLE, w), ARM_A, ARM_B);
        reach(this.armL, this.elbowL, _t.copy(FOREGRIP).applyMatrix4(this.gun.matrix), _pole.lerpVectors(CARRY_POLE_L, POLE, w), ARM_A, ARM_B);
      }
    }
  }

  /** 싸우는 자세 (punch.ts): w = 정도, still = 서 있는 정도(걸으면 다리는 걸음 그대로) */
  private fightPose(w: number, still: number): void {
    const p = this.combo.pose(_fight);
    this.torso.rotation.x += p.lean * w;
    this.torso.rotation.y += (p.turn - p.hips) * w;
    this.hips.rotation.y += p.hips * w;
    // 얼굴은 늘 상대 쪽
    this.head.rotation.y -= p.turn * 0.95 * w;
    this.head.rotation.x -= p.lean * 0.6 * w;
    // 다리: 왼발을 앞에 붙이고 오른발은 뒤꿈치를 듦. 앉거나 엎드리면 applyStance 의 다리 그대로
    const legs = w * still * (1 - this.crouchW) * (1 - this.proneW);
    const front = 0.42 + p.bend;
    this.legL.rotation.x += (-front - this.legL.rotation.x) * legs;
    this.legR.rotation.x += (0.12 - this.legR.rotation.x) * legs;
    this.legL.rotation.z += (0.08 - this.legL.rotation.z) * legs;
    this.legR.rotation.z += (-0.14 - this.legR.rotation.z) * legs;
    this.kneeL.rotation.x += (front + 0.05 - this.kneeL.rotation.x) * legs;
    this.kneeR.rotation.x += (0.8 + p.bend - this.kneeR.rotation.x) * legs;
    // 앞다리를 굽힌 만큼만 낮춘다 (더 낮추면 발이 땅에 묻힘 — RC-168 검증)
    this.hips.position.y -= 0.46 * PROP.leg * (1 - Math.cos(front)) * legs;
    // 손 자리는 '몸 앞' 기준이라, 돌아간 몸통 좌표로 바꿔 IK. 팔꿈치는 아래, 훅은 옆으로 듦
    _fq.setFromEuler(_fe.set(p.lean, p.turn, 0)).invert();
    for (const [arm, elbow, to, side] of [[this.armL, this.elbowL, p.l, -1], [this.armR, this.elbowR, p.r, 1]] as const) {
      const flare = side > 0 ? p.flare : 0;
      _pole.set(side * (0.25 + flare * 0.6), 0.8 - flare * 0.8, 0.5).applyQuaternion(_fq);
      _aq.copy(arm.quaternion);
      const bend = elbow.rotation.x;
      reach(arm, elbow, _t.copy(to).applyQuaternion(_fq), _pole, ARM_A, ARM_B);
      if (w < 0.99) {
        arm.quaternion.copy(_aq.slerp(arm.quaternion, w));
        elbow.rotation.x = bend + (elbow.rotation.x - bend) * w;
      }
    }
  }

  /** 땅 위 자세 (걷기·달리기·무기별 팔) */
  private groundPose(dt: number): void {
    const armed = this.held === 'gun';
    const L = this.legL.rotation;
    const R = this.legR.rotation;
    const AL = this.armL.rotation;
    const AR = this.armR.rotation;
    const sp = this.speed;
    // 0 걷기 ~ 1 전력 질주. 발이 미끄러지지 않는 빠르기로 다리를 흔든다 (gait)
    const { amp, omega, run } = gait(sp);
    this.phase += dt * omega;
    const s = Math.sin(this.phase);
    const c = Math.cos(this.phase);

    if (sp > 0.3) {
      L.x = -s * amp;
      R.x = s * amp;
      this.kneeL.rotation.x = Math.max(0, c) * amp * (1.1 + run * 0.6);
      this.kneeR.rotation.x = Math.max(0, -c) * amp * (1.1 + run * 0.6);
      this.hips.position.y = HIPS_Y + Math.abs(s) * 0.04 * amp - run * 0.03;
      this.hips.rotation.y = s * 0.08 * amp;
      this.torso.rotation.y = -s * 0.12 * amp;
      // 무게 이동: 디딘 다리 쪽으로 골반이 기울고 상체는 반대로 균형
      this.hips.rotation.z = -s * 0.06 * amp;
      this.torso.rotation.z = s * 0.04 * amp;
      this.torso.rotation.x = 0.06 + run * 0.22; // 달릴 때 앞으로 숙인다
    } else {
      // 숨쉬기
      this.torso.rotation.x = Math.sin(this.breath * 1.8) * 0.015;
      this.head.rotation.y = Math.sin(this.breath * 0.5) * 0.15;
    }

    // 공격 진행도: 0 → 1 (앞으로 뻗음) → 0
    const prog = this.attackT > 0 ? 1 - this.attackT / this.attackDur : 0;
    const atk = this.attackT <= 0 ? 0 : Math.sin(prog * Math.PI);
    this.combo.step(dt);
    if (this.held === 'fists') {
      // 평소엔 팔을 자연스럽게 내리고(손만 가볍게 쥠) 걸음에 맞춰 흔든다.
      // 때리면 왼발을 앞에 딛고 두 주먹을 올려 잽·잽·훅, 잠시(GUARD_HOLD) 뒤 다시 내린다 (RC-168)
      const up = this.combo.active || (this.guardHold > 0 && run < 0.5) ? 1 : 0;
      this.guard += (up - this.guard) * (1 - Math.exp(-(up ? 22 : 6) * dt));
      const gw = this.guard;
      AL.x = s * amp * 0.9;
      AR.x = -s * amp * 0.9;
      AL.z = 0.1;
      AR.z = -0.1;
      this.elbowL.rotation.x = -0.35 - run * 1.1;
      this.elbowR.rotation.x = -0.35 - run * 1.1;
      this.aiming = gw > 0.5;
      if (gw > 0.01) this.fightPose(gw, Math.max(0, 1 - sp / 1.5));
      return;
    }
    if (this.held === 'melee' && (run < 0.5 || atk > 0)) {
      // 어깨에 걸쳤다가 위에서 아래로 내리친다
      AR.x = -0.9 - (atk > 0 ? 1.4 * (1 - atk) : 0);
      AR.z = -0.35;
      this.elbowR.rotation.x = -1.2 + atk * 0.9;
      AL.x = -0.5;
      AL.z = -0.3;
      this.elbowL.rotation.x = -1.0;
      if (atk > 0) {
        AR.x = -2.4 + atk * 1.9;
        this.torso.rotation.y -= atk * 0.4;
        this.torso.rotation.x += atk * 0.15;
      }
      return;
    }
    this.gunUpW = armed ? Math.max(0, Math.min(1, this.gunUpW + (this.gunUp ? dt / GUN_UP_SEC : -dt / GUN_DOWN_SEC))) : 0;
    if (armed && this.relaxed && sp <= 0.3) {
      // 총을 가슴 앞에 비스듬히(총구는 왼쪽 아래) 두 손으로 든 자세 — 상점 미리보기.
      // 총을 먼저 놓고 두 손을 IK 로 손잡이·총열에 맞춘다
      const bob = sp > 0.3 ? Math.abs(s) * 0.025 : Math.sin(this.breath * 1.8) * 0.004;
      this.gun.position.set(-0.07, gunY(0.2) + bob, 0.25);
      this.gun.rotation.set(0.38, 0.4, -0.15);
      this.gun.updateMatrix();
      reach(this.armR, this.elbowR, _t.copy(GRIP).applyMatrix4(this.gun.matrix), POLE, ARM_A, ARM_B);
      reach(this.armL, this.elbowL, _t.copy(FOREGRIP).applyMatrix4(this.gun.matrix), POLE, ARM_A, ARM_B);
      return;
    }
    if (armed) {
      // 앞에총 ↔ 겨눔 (RC-167): 총을 먼저 놓고, 두 손은 applyAim 이 IK 로 손잡이·총열에 붙인다
      this.aiming = true;
      const w = this.gunUpW * this.gunUpW * (3 - 2 * this.gunUpW);
      this.gun.position.lerpVectors(CARRY_POS, AIM_POS, w);
      this.gun.position.y += sp > 0.3 ? s * 0.02 : Math.sin(this.breath * 1.8) * 0.004 * (1 - w);
      this.gun.quaternion.copy(CARRY_Q).slerp(_gq.identity(), w);
    } else {
      // 팔은 다리와 반대로 흔든다
      AL.x = s * amp * 0.9;
      AR.x = -s * amp * 0.9;
      AL.z = 0.08;
      AR.z = -0.08;
      this.elbowL.rotation.x = -0.25 - run * 1.1;
      this.elbowR.rotation.x = -0.25 - run * 1.1;
    }
  }
}
