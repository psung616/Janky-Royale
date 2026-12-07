/**
 * 관절이 있는 사람 모델 (기본 도형으로 직접 만든 오리지널 로우폴리).
 * 골반 → 몸통 → 머리·팔(어깨·팔꿈치), 골반 → 다리(엉덩이·무릎). 걷기·달리기·낙하·낙하산·쓰러짐 자세를 움직인다.
 *
 * 회전 규칙: 아래로 늘어진 팔다리에서 rotation.x 음수 = 앞(+z)으로 든다, 양수 = 뒤로.
 */
import * as THREE from 'three';
import type { HatKind, SkinDef } from '../core/data.ts';

const ATTACK_TIME = 0.32;
const SKIN = [0xf1c9a5, 0xe0ac83, 0xc68863, 0x8d5a3b, 0xf6d7bd];
const HAIR = [0x2b1d14, 0x4a3020, 0x6b4a2a, 0x111111, 0xb08850, 0x7a3b20];
const PANTS = [0x2f3b4c, 0x3d3a33, 0x4a4f3a, 0x262626, 0x5a4636];

export type Pose = 'ground' | 'fall' | 'chute' | 'dead';
export type HeldKind = 'gun' | 'melee' | 'fists' | null;

/** 근접 무기 모델 (손잡이가 원점, 길이 방향 +z) */
export function makeMeleeModels(): Map<string, THREE.Group> {
  const out = new Map<string, THREE.Group>();
  const grip = new THREE.MeshLambertMaterial({ color: 0x1f1b18 });
  const pipe = new THREE.Group();
  const pipeBody = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.85, 8), new THREE.MeshLambertMaterial({ color: 0x8e979f }));
  pipeBody.rotation.x = Math.PI / 2;
  pipeBody.position.z = 0.3;
  const joint = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.08, 8), new THREE.MeshLambertMaterial({ color: 0x6d757c }));
  joint.rotation.x = Math.PI / 2;
  joint.position.z = 0.7;
  pipe.add(pipeBody, joint);
  out.set('pipe', pipe);

  const bat = new THREE.Group();
  const batBody = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.022, 0.85, 10), new THREE.MeshLambertMaterial({ color: 0xb5835a }));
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
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.075, 0.52), new THREE.MeshLambertMaterial({ color: 0xd5dbe0, emissive: 0x222222 }));
  blade.position.set(0, 0.012, 0.34);
  machete.add(handle, blade);
  out.set('machete', machete);
  for (const g of out.values()) g.traverse((o) => (o.castShadow = true));
  return out;
}

function limb(len: number, radius: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(radius, Math.max(0.01, len - radius * 2), 3, 8), mat);
  m.position.y = -len / 2;
  m.castShadow = true;
  return m;
}

/** 무기 모델: 몸체 + 총열 + 개머리 + 색 띠 */
export function makeGun(color: THREE.ColorRepresentation): { group: THREE.Group; accent: THREE.MeshLambertMaterial } {
  const g = new THREE.Group();
  const dark = new THREE.MeshLambertMaterial({ color: 0x2a2c2f });
  const accent = new THREE.MeshLambertMaterial({ color });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, 0.42), dark);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 6), dark);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.02, 0.36);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.2), accent);
  stock.position.set(0, -0.02, -0.28);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 0.05), dark);
  grip.position.set(0, -0.1, -0.06);
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.07), accent);
  mag.position.set(0, -0.11, 0.08);
  g.add(body, barrel, stock, grip, mag);
  for (const c of g.children) c.castShadow = true;
  return { group: g, accent };
}

/** 스킨 모자 (머리 중심 기준, 앞 = +z) */
export function makeHat(kind: HatKind, color: string): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color });
  const dark = new THREE.MeshLambertMaterial({ color: new THREE.Color(color).multiplyScalar(0.7) });
  if (kind === 'helmet') {
    // 둥근 철모 + 둘레 챙
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat);
    dome.position.y = 0.02;
    dome.scale.set(1, 0.9, 1.05);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.17, 0.025, 18), dark);
    rim.position.y = 0.02;
    g.add(dome, rim);
  } else if (kind === 'cap') {
    // 챙 모자
    const crown = new THREE.Mesh(new THREE.SphereGeometry(0.128, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat);
    crown.position.y = 0.04;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.014, 0.1), dark);
    visor.position.set(0, 0.045, 0.14);
    visor.rotation.x = 0.12;
    g.add(crown, visor);
  } else if (kind === 'beret') {
    // 한쪽으로 기운 납작한 베레모
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 8), mat);
    top.scale.set(1.05, 0.32, 1);
    top.position.set(0.03, 0.1, -0.01);
    top.rotation.z = -0.25;
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.014, 6, 18), dark);
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.06;
    g.add(top, band);
  } else if (kind === 'bandana') {
    // 이마 두건 + 뒤 매듭
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.122, 0.122, 0.05, 18, 1, true), mat);
    band.position.y = 0.04;
    (band.material as THREE.MeshLambertMaterial).side = THREE.DoubleSide;
    const knot = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.04), mat);
    knot.position.set(0, 0.04, -0.13);
    for (const s of [-1, 1]) {
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 0.012), mat);
      tail.position.set(0.025 * s, -0.02, -0.14);
      tail.rotation.z = 0.25 * s;
      g.add(tail);
    }
    g.add(band, knot);
  }
  g.traverse((o) => (o.castShadow = true));
  return g;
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
  readonly shirt: THREE.MeshLambertMaterial;
  private readonly vest: THREE.Mesh;
  private readonly gun: THREE.Group;
  private readonly gunAccent: THREE.MeshLambertMaterial;
  private readonly meleeModels = makeMeleeModels();
  private readonly meleeHolder = new THREE.Group();
  private held: HeldKind = null;
  private attackT = 0;
  private punchRight = true;
  private phase = 0;
  private speed = 0;
  private breath = 0;
  /** 이번 프레임에 무기를 겨눈 자세인가 (조준 각을 팔·총에도 입힌다) */
  private aiming = false;

  /** outfit: 상점 스킨 (옷 색·모자). 없거나 색이 null 이면 판마다 정해지는 기본 색 */
  constructor(id: number, color: number, outfit?: SkinDef) {
    const skin = new THREE.MeshLambertMaterial({ color: SKIN[id % SKIN.length] });
    const hair = new THREE.MeshLambertMaterial({ color: HAIR[(id * 7) % HAIR.length] });
    const pants = new THREE.MeshLambertMaterial({ color: outfit?.pants ?? PANTS[(id * 3) % PANTS.length] });
    const shoe = new THREE.MeshLambertMaterial({ color: 0x1e1a17 });
    this.shirt = new THREE.MeshLambertMaterial({ color: outfit?.shirt ?? color });

    // 골반
    this.hips.position.y = 0.95;
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.2), pants);
    pelvis.castShadow = true;
    this.hips.add(pelvis);

    // 다리
    for (const [leg, knee, x] of [
      [this.legL, this.kneeL, 0.095],
      [this.legR, this.kneeR, -0.095],
    ] as const) {
      leg.position.set(x, -0.04, 0);
      leg.add(limb(0.46, 0.075, pants));
      knee.position.y = -0.46;
      knee.add(limb(0.44, 0.065, pants));
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.25), shoe);
      foot.position.set(0, -0.45, 0.05);
      foot.castShadow = true;
      knee.add(foot);
      leg.add(knee);
      this.hips.add(leg);
    }

    // 몸통
    this.torso.position.y = 0.06;
    const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.3, 4, 10), this.shirt);
    chest.position.y = 0.26;
    chest.scale.set(1.15, 1, 0.8);
    chest.castShadow = true;
    this.vest = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.36, 0.3), new THREE.MeshLambertMaterial({ color: 0x3e5a40 }));
    this.vest.position.y = 0.27;
    this.vest.visible = false;
    this.vest.castShadow = true;
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 8), skin);
    neck.position.y = 0.53;
    this.torso.add(chest, this.vest, neck);

    // 머리: 얼굴·머리카락·눈·코
    this.head.position.y = 0.66;
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 12), skin);
    face.scale.set(1, 1.12, 1.02);
    face.castShadow = true;
    const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 10, 0, Math.PI * 2, 0, Math.PI / 1.9), hair);
    hairCap.position.set(0, 0.025, -0.012);
    hairCap.rotation.x = -0.25;
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1a1a1a });
    for (const ex of [-0.04, 0.04]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.015, 6, 6), eyeMat);
      eye.position.set(ex, 0.015, 0.108);
      this.head.add(eye);
    }
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.04, 0.03), skin);
    nose.position.set(0, -0.015, 0.118);
    this.head.add(face, hairCap, nose);
    if (outfit && outfit.hat !== 'none') this.head.add(makeHat(outfit.hat, outfit.hatColor));
    this.torso.add(this.head);

    // 팔
    for (const [arm, elbow, x] of [
      [this.armL, this.elbowL, 0.215],
      [this.armR, this.elbowR, -0.215],
    ] as const) {
      arm.position.set(x, 0.44, 0);
      arm.add(limb(0.3, 0.055, this.shirt));
      elbow.position.y = -0.3;
      elbow.add(limb(0.27, 0.045, skin));
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), skin);
      hand.position.y = -0.29;
      elbow.add(hand);
      arm.add(elbow);
      this.torso.add(arm);
    }

    // 근접 무기: 오른손에 쥔다
    this.meleeHolder.position.y = -0.29;
    for (const g of this.meleeModels.values()) {
      g.visible = false;
      this.meleeHolder.add(g);
    }
    this.elbowR.add(this.meleeHolder);

    // 총: 몸통 앞, 오른쪽 어깨에 견착
    const gun = makeGun(0x888888);
    this.gun = gun.group;
    this.gunAccent = gun.accent;
    this.gun.position.set(-0.1, 0.36, 0.34);
    this.gun.visible = false;
    this.torso.add(this.gun);

    this.hips.add(this.torso);
    this.root.add(this.hips);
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
    this.attackT = ATTACK_TIME;
    this.punchRight = !this.punchRight;
  }

  /** movedDist: 이번 프레임에 이동한 거리, aimPitch: 조준 상하 각(위 +) — 머리·상체·팔·총이 따라간다 */
  animate(dt: number, movedDist: number, pose: Pose, aimPitch = 0): void {
    const instSpeed = dt > 0 ? movedDist / dt : 0;
    this.speed += (Math.min(instSpeed, 12) - this.speed) * Math.min(1, dt * 10);
    this.breath += dt;
    this.attackT = Math.max(0, this.attackT - dt);
    const L = this.legL.rotation;
    const R = this.legR.rotation;
    const AL = this.armL.rotation;
    const AR = this.armR.rotation;
    // 기본값으로 되돌린 뒤 자세를 입힌다
    for (const g of [this.legL, this.legR, this.armL, this.armR, this.kneeL, this.kneeR, this.elbowL, this.elbowR, this.torso, this.head]) g.rotation.set(0, 0, 0);
    this.hips.position.y = 0.95;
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
      const sway = Math.sin(this.breath * 2) * 0.15;
      L.x = sway;
      R.x = -sway;
      this.kneeL.rotation.x = 0.2;
      this.kneeR.rotation.x = 0.2;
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
    this.applyAim(Math.max(-1.2, Math.min(1.2, aimPitch)));
  }

  /**
   * 조준 상하 각을 입힌다: 상체가 40%(허리를 굽힘), 머리가 나머지를 맡아 눈이 조준점을 본다.
   * 무기를 겨눈 팔·총은 상체 기울기에 더해 나머지 각만큼 더 든다 → 총구가 조준 방향.
   * (three.js: rotation.x 가 - 이면 앞쪽이 위로 들린다)
   */
  private applyAim(look: number): void {
    const run = Math.max(0, Math.min(1, (this.speed - 5) / 3));
    const follow = 1 - run * 0.7; // 전력 질주 중엔 조금만 따라간다
    const body = look * 0.4 * follow;
    const rest = look * 0.6 * follow;
    this.torso.rotation.x -= body;
    this.head.rotation.x -= rest;
    if (this.aiming) {
      this.armR.rotation.x -= rest;
      this.armL.rotation.x -= rest;
      this.gun.rotation.x -= rest;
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
    const run = Math.max(0, Math.min(1, (sp - 5) / 3)); // 0 걷기 ~ 1 전력 질주
    const amp = Math.min(1, sp / 4.5) * (0.55 + run * 0.4);
    // 보폭: 빠를수록 다리가 빨리 돈다
    this.phase += dt * (sp * 1.7 + (sp > 0.3 ? 2 : 0));
    const s = Math.sin(this.phase);
    const c = Math.cos(this.phase);

    if (sp > 0.3) {
      L.x = -s * amp;
      R.x = s * amp;
      this.kneeL.rotation.x = Math.max(0, c) * amp * (1.1 + run * 0.6);
      this.kneeR.rotation.x = Math.max(0, -c) * amp * (1.1 + run * 0.6);
      this.hips.position.y = 0.95 + Math.abs(s) * 0.04 * amp - run * 0.03;
      this.hips.rotation.y = s * 0.08 * amp;
      this.torso.rotation.y = -s * 0.12 * amp;
      this.torso.rotation.x = 0.06 + run * 0.22; // 달릴 때 앞으로 숙인다
    } else {
      // 숨쉬기
      this.torso.rotation.x = Math.sin(this.breath * 1.8) * 0.015;
      this.head.rotation.y = Math.sin(this.breath * 0.5) * 0.15;
    }

    // 공격 진행도: 0 → 1 (앞으로 뻗음) → 0
    const atk = this.attackT > 0 ? Math.sin((1 - this.attackT / ATTACK_TIME) * Math.PI) : 0;
    if (this.held === 'fists' && (run < 0.5 || atk > 0)) {
      // 가드 자세: 두 주먹을 얼굴 앞에. 공격하면 한쪽 팔을 쭉 뻗는다
      this.aiming = true;
      AL.x = -1.1;
      AR.x = -1.1;
      AL.z = -0.25;
      AR.z = 0.25;
      this.elbowL.rotation.x = -1.7;
      this.elbowR.rotation.x = -1.7;
      if (atk > 0) {
        const [arm, elbow] = this.punchRight ? [AR, this.elbowR.rotation] : [AL, this.elbowL.rotation];
        arm.x = -1.1 - atk * 0.45;
        arm.z *= 1 - atk;
        elbow.x = -1.7 + atk * 1.6;
        this.torso.rotation.y += (this.punchRight ? 1 : -1) * atk * 0.35;
      }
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
    if (armed && run < 0.5) {
      // 총을 겨눈 자세: 오른팔 앞으로, 왼팔이 총열을 받친다
      this.aiming = true;
      AR.x = -1.45;
      AR.y = -0.15;
      this.elbowR.rotation.x = -0.35;
      AL.x = -1.35;
      AL.z = -0.55;
      this.elbowL.rotation.x = -0.5;
      this.gun.position.set(-0.1, 0.36, 0.34);
      this.gun.rotation.set(0, 0, 0);
      const bob = sp > 0.3 ? s * 0.02 : 0;
      this.gun.position.y += bob;
    } else {
      // 팔은 다리와 반대로 흔든다
      AL.x = s * amp * 0.9;
      AR.x = -s * amp * 0.9;
      AL.z = 0.08;
      AR.z = -0.08;
      this.elbowL.rotation.x = -0.25 - run * 1.1;
      this.elbowR.rotation.x = -0.25 - run * 1.1;
      if (armed) {
        // 달릴 때는 총을 대각선으로 든다
        this.gun.position.set(0, 0.3, 0.22);
        this.gun.rotation.set(0.5, 0.9, 0);
      }
    }
  }
}
