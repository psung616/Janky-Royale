/**
 * 새 몸 (G1 — 시험 중, 개발 주소 `?newbody` 일 때만): 외부 로우폴리 근육질 몸(.glb, Quaternius CC0 — `public/models/credits.md`)을
 * 지금 캐릭터의 관절(Humanoid 의 골반·몸통·머리·팔·다리 그룹)에 맞춰 움직인다. 자세·IK·흐물은 Humanoid 가 그대로 계산하고,
 * 여기서는 그 결과를 뼈로 옮기기만 한다(리타깃) — 판정(hitbox.ts)·서버와 무관.
 *
 * 옮기는 법: 처음 한 번, 모델 팔다리 뼈를 우리 기본 자세(팔다리 아래로)에 맞게 돌려 놓고 '관절 회전 → 뼈 회전' 차이를 적어 둔다.
 * 매 프레임 뼈 회전 = 관절 월드 회전 × 그 차이. 팔은 길이가 달라서 마지막에 두 관절 IK 로 우리 손 자리를 따라간다(총 잡기).
 * 옷: clothes.ts 에 있는 스킨은 입체 옷(G3c), 없는 스킨은 뼈·높이로 칠하기만(민소매·반바지·신발).
 */
import * as THREE from 'three';
import { lambert } from './toon.ts';
import { hullGeometry, skinnedHullGeometry } from './outline.ts';
import type { SkinDef } from '../core/data.ts';
import { clothedGeometry, clothedMaterial, hasClothes } from './clothes.ts';
import { Hands, handShapes, type HandState } from './hands.ts';
import { faceIndex, FACES, headGeometry, headMaterial, underFace, type FaceLook } from './faces.ts';

/** 새 몸을 쓰는가 — 화질 탭 '캐릭터 모델'(기본 예전) 또는 주소 `?newbody`. settings.ts 가 페이지를 열 때 정한다(G2a) */
let newBody = false;
export function setNewBody(on: boolean): void {
  newBody = on;
}
export function newBodyOn(): boolean {
  return newBody;
}

export type BodyKind = 'male' | 'female';
/** 서버가 일주일 캐시하므로 모델 파일을 바꾸면 v 를 올릴 것 */
const FILES: Record<BodyKind, string> = { male: '/models/body_male.glb?v=1', female: '/models/body_female.glb?v=1' };

/** 머리 뼈 배율 (대두 — 사용자 선택 '×1.2 중간', 2026-12-22) */
export const NEW_HEAD_SCALE = 1.2;
/** 머리 소품을 뒤로 더 늘리는 여유 (머리카락이 뒤통수를 확실히 덮게) */
const HAIR_BACK_PAD = 0.05;
/** 팔 뼈 배율 (1 = 모델 그대로. 키우면 팔이 길고 굵어지고 손도 커진다 — G2 에서 정함) */
export const NEW_ARM_SCALE = 1.0;

interface Template { scene: THREE.Object3D; restPelvisY: number; clone: (o: THREE.Object3D) => THREE.Object3D }
const templates = new Map<BodyKind, Template>();
const waiting = new Map<BodyKind, ((t: Template) => void)[]>();

/** 모델을 불러온다(한 번). 준비되면 cb — 이미 있으면 바로 */
export function withBody(kind: BodyKind, cb: (t: Template) => void): void {
  const t = templates.get(kind);
  if (t) return cb(t);
  const list = waiting.get(kind);
  if (list) return void list.push(cb);
  waiting.set(kind, [cb]);
  const fail = (e: unknown) => {
    console.warn('[newbody] 모델을 못 불러옴', FILES[kind], e);
    waiting.delete(kind); // 다음 요청 때 다시 시도
    settle(kind);
  };
  // 로더는 쓸 때만 불러온다 (기본 번들에 넣지 않음 — RC-153 검증)
  void Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/utils/SkeletonUtils.js')]).then(([{ GLTFLoader }, SU]) => new GLTFLoader().load(FILES[kind], (g) => {
    let pelvisY = 0.95;
    g.scene.updateMatrixWorld(true);
    g.scene.traverse((o) => {
      if (o instanceof THREE.Bone && o.name === 'pelvis') pelvisY = o.getWorldPosition(new THREE.Vector3()).y;
    });
    const tpl = { scene: g.scene, restPelvisY: pelvisY, clone: SU.clone };
    // 줄인 삼각형 목록(G2b — make_body_glb.ts 가 메시 extras.lods 에 넣음)을 지오메트리에 붙여 둔다
    const jobs: Promise<unknown>[] = [];
    g.scene.traverse((o) => {
      const ids = o.userData.lods as number[] | undefined;
      if (!(o instanceof THREE.Mesh) || !ids) return;
      jobs.push(Promise.all(ids.map((i) => g.parser.getDependency('accessor', i) as Promise<THREE.BufferAttribute>)).then((a) => (o.geometry.userData.lodIndex = a)));
    });
    void Promise.all(jobs).then(() => {
      templates.set(kind, tpl);
      for (const f of waiting.get(kind) ?? []) f(tpl);
      waiting.delete(kind);
      settle(kind);
    }).catch(fail);
  }, undefined, fail)).catch(fail);
}

/** 성공·실패가 정해질 때 부를 것들 (preloadBodies) */
const settlers = new Map<BodyKind, (() => void)[]>();
function settle(kind: BodyKind): void {
  const l = settlers.get(kind) ?? [];
  settlers.delete(kind);
  for (const f of l) f();
}

/** 남·여 모델이 다 준비됐나 */
export function bodiesReady(): boolean {
  return templates.has('male') && templates.has('female');
}

/** 남·여 모델을 미리 불러온다 (G3a) — 새 몸을 안 쓰면 바로 끝. 실패해도 끝난다(그땐 예전 몸으로 보임) */
export function preloadBodies(): Promise<void> {
  if (!newBody || bodiesReady()) return Promise.resolve();
  const one = (kind: BodyKind) => new Promise<void>((done) => {
    if (templates.has(kind)) return done();
    settlers.set(kind, [...(settlers.get(kind) ?? []), done]);
    withBody(kind, () => {});
  });
  return Promise.all([one('male'), one('female')]).then(() => undefined);
}

/** Humanoid 가 넘겨주는 관절 */
export interface BodyJoints {
  root: THREE.Object3D; hips: THREE.Object3D; torso: THREE.Object3D; head: THREE.Object3D;
  armL: THREE.Object3D; armR: THREE.Object3D; elbowL: THREE.Object3D; elbowR: THREE.Object3D;
  legL: THREE.Object3D; legR: THREE.Object3D; kneeL: THREE.Object3D; kneeR: THREE.Object3D;
  /** 우리 엉덩이 기본 높이 · 아래팔 길이 */
  hipsY: number; forearm: number;
}
export interface BodyColors { skin: string; top: string; bottom: string; hair: string }

type JointKey = 'hips' | 'torso' | 'head' | 'armL' | 'armR' | 'elbowL' | 'elbowR' | 'legL' | 'legR' | 'kneeL' | 'kneeR';
/** 뼈 → 따라갈 관절. 순서 = 부모 먼저. 손가락은 손을 따라 저절로 */
const MAP: [string, JointKey][] = [
  ['pelvis', 'hips'], ['spine_01', 'torso'], ['spine_02', 'torso'], ['spine_03', 'torso'], ['neck_01', 'head'], ['Head', 'head'],
  ['clavicle_l', 'torso'], ['upperarm_l', 'armL'], ['lowerarm_l', 'elbowL'], ['hand_l', 'elbowL'],
  ['clavicle_r', 'torso'], ['upperarm_r', 'armR'], ['lowerarm_r', 'elbowR'], ['hand_r', 'elbowR'],
  ['thigh_l', 'legL'], ['calf_l', 'kneeL'], ['foot_l', 'kneeL'], ['thigh_r', 'legR'], ['calf_r', 'kneeR'], ['foot_r', 'kneeR'],
];
/** 기본 자세를 맞출 뼈 → 향할 자식 뼈 (팔다리는 아래로) */
const AIM_DOWN: [string, string][] = [
  ['upperarm_l', 'lowerarm_l'], ['lowerarm_l', 'hand_l'], ['upperarm_r', 'lowerarm_r'], ['lowerarm_r', 'hand_r'],
  ['thigh_l', 'calf_l'], ['calf_l', 'foot_l'], ['thigh_r', 'calf_r'], ['calf_r', 'foot_r'],
];

// 높이(모델 기본 자세, 키 1.8m 안팎) 기준 옷 구역
const SHOE_TOP = 0.11;
const SHORTS_LOW = 0.6;
const WAIST = 1.03;
/** 민소매 어깨끈 폭(|x|) — 이 위로는 몸 가운데만 상의 */
const STRAP_Y = 1.3;
const STRAP_X = 0.13;
const SHOE = new THREE.Color('#3a2c22');
const ARMISH = /arm|hand|thumb|index|middle|ring|pinky|neck|Head/;

/**
 * 옷 칠하기 (사용자 결정: 옷을 얹지 않고 몸에 칠함): 화면 셰이더가 픽셀마다 '모델 기본 자세 높이'로 구역을 고른다 — 경계가 곧은 선.
 * (정점·삼각형마다 칠하면 경계가 번지거나 톱니가 됨 — G1 캡처) 팔·손·목·머리 뼈에 붙은 곳은 피부(armish 속성, 0.5 경계)
 */
function ensureArmish(mesh: THREE.SkinnedMesh): void {
  const g = mesh.geometry;
  if (g.getAttribute('armish')) return;
  const si = g.getAttribute('skinIndex');
  const sw = g.getAttribute('skinWeight');
  const arm = new Float32Array(si.count);
  for (let i = 0; i < si.count; i++) {
    let best = 0;
    let bw = -1;
    for (let k = 0; k < 4; k++) {
      const w = sw.getComponent(i, k);
      if (w > bw) { bw = w; best = si.getComponent(i, k); }
    }
    arm[i] = ARMISH.test(mesh.skeleton.bones[best]?.name ?? '') ? 1 : 0;
  }
  g.setAttribute('armish', new THREE.BufferAttribute(arm, 1));
}

/** 몸 재질: 툰/예전 재질에 구역 색을 픽셀마다 곱한다 (사람마다 색만 다름 — 지오메트리는 같이 씀) */
function bodyMaterial(colors: THREE.Color[]): THREE.Material {
  const m = lambert({ color: 0xffffff });
  const u = { uSkin: { value: colors[0] }, uTop: { value: colors[1] }, uBottom: { value: colors[2] }, uShoe: { value: colors[3] } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float armish;\nvarying vec3 vBindPos;\nvarying float vArm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBindPos = position; vArm = armish;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSkin, uTop, uBottom, uShoe;\nvarying vec3 vBindPos;\nvarying float vArm;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        float y = vBindPos.y;
        bool body = vArm < 0.5;
        vec3 c = uSkin;
        if (y < ${SHOE_TOP.toFixed(3)}) c = uShoe;
        else if (body && y >= ${SHORTS_LOW.toFixed(3)} && y < ${WAIST.toFixed(3)}) c = uBottom;
        else if (body && y >= ${WAIST.toFixed(3)} && (y < ${STRAP_Y.toFixed(3)} || abs(vBindPos.x) < ${STRAP_X.toFixed(3)})) c = uTop;
        diffuseColor.rgb *= c;
      }`);
  };
  m.customProgramCacheKey = () => 'jr-newbody';
  return m;
}

/** 상세도별 몸 지오메트리 [가까이 원본, 보통, 멀리] — 꼭짓점 속성은 원본과 같이 쓰고 인덱스만 다름 (모든 몸이 같이 씀) */
let bodySeq = 0;
const lodCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry[]>();
function lodGeometries(src: THREE.BufferGeometry): THREE.BufferGeometry[] {
  let l = lodCache.get(src);
  if (l) return l;
  l = [src];
  for (const idx of (src.userData.lodIndex as THREE.BufferAttribute[] | undefined) ?? []) {
    const g = new THREE.BufferGeometry();
    for (const k of Object.keys(src.attributes)) g.setAttribute(k, src.getAttribute(k));
    g.setIndex(idx);
    g.boundingSphere = src.boundingSphere;
    l.push(g);
  }
  lodCache.set(src, l);
  return l;
}

const facelessCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
/** 옷이 없는 스킨의 몸: 얼굴 판(faces.ts)이 덮는 얼굴 앞면만 뺀다 */
function faceless(kind: BodyKind, src: THREE.BufferGeometry): THREE.BufferGeometry {
  let g = facelessCache.get(src);
  if (g) return g;
  const pos = src.getAttribute('position');
  const hid = (i: number) => underFace(kind, pos.getX(i), pos.getY(i), pos.getZ(i));
  const idx: number[] = [];
  const s = src.index!;
  for (let i = 0; i < s.count; i += 3) {
    const [a, b, c] = [s.getX(i), s.getX(i + 1), s.getX(i + 2)];
    if (!(hid(a) && hid(b) && hid(c))) idx.push(a, b, c);
  }
  g = new THREE.BufferGeometry();
  for (const k of Object.keys(src.attributes)) g.setAttribute(k, src.getAttribute(k));
  g.setIndex(idx);
  g.boundingSphere = src.boundingSphere;
  facelessCache.set(src, g);
  return g;
}

const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _t = new THREE.Vector3();
const _p = new THREE.Vector3();
const _u = new THREE.Vector3();

const _dp = new THREE.Vector3();
const _ds = new THREE.Vector3();
/**
 * 이미 계산된 월드 행렬에서 회전·위치를 읽는다 (G2b 성능 — getWorldQuaternion 은 부를 때마다 부모 줄을 다시 계산해
 * 50명 × 뼈 20개에서 캐릭터 시간이 4배가 됐음). 호출하는 쪽이 부모부터 차례로 갱신한다
 */
function wq(o: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion {
  o.matrixWorld.decompose(_dp, out, _ds);
  return out;
}
function wp(o: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
  return out.setFromMatrixPosition(o.matrixWorld);
}
/** 뼈의 월드 회전을 q 로 (부모 월드 행렬은 이미 최신) */
function setWorldQuat(b: THREE.Object3D, q: THREE.Quaternion): void {
  wq(b.parent!, _q2);
  b.quaternion.copy(_q2.invert().multiply(q));
  b.updateWorldMatrix(false, false);
}
/** 뼈를 월드에서 from 방향 → to 방향으로 돌린다 (from·to 는 정규화되어 바뀜) */
function swing(b: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3): void {
  if (from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10) return;
  _q.setFromUnitVectors(from.normalize(), to.normalize());
  wq(b, _q2);
  setWorldQuat(b, _q.multiply(_q2));
}
const _hq = new THREE.Quaternion();
const _e1 = new THREE.Vector3();
const _h1 = new THREE.Vector3();
const _f = new THREE.Vector3();
const _g = new THREE.Vector3();

export class SkinnedBody {
  readonly group: THREE.Object3D;
  /** 그리는 메시: 몸(옷 포함) + 얼굴·머리카락(faces.ts) */
  readonly meshes: THREE.Mesh[] = [];
  private body!: THREE.SkinnedMesh;
  private readonly hands: Hands;
  private readonly head: THREE.Mesh;
  private readonly look: FaceLook;
  private eyes: THREE.BufferGeometry | null = null;
  private helmeted = false;
  private readonly bones = new Map<string, THREE.Bone>();
  private readonly links: { bone: THREE.Bone; joint: THREE.Object3D; offset: THREE.Quaternion }[] = [];
  private readonly scaleY: number;
  private readonly j: BodyJoints;
  /** 옷을 입은 스킨 (clothes.ts, G3c) — 없으면 몸에 칠하기만 */
  private readonly outfit: SkinDef | null;
  private readonly kind: BodyKind;

  constructor(tpl: Template, j: BodyJoints, colors: BodyColors, def: SkinDef, id: number) {
    this.j = j;
    this.kind = def.body;
    this.look = FACES[def.body][faceIndex(id, def)]!;
    this.outfit = hasClothes(def) ? def : null;
    this.group = tpl.clone(tpl.scene);
    this.group.name = 'newbody';
    this.scaleY = tpl.restPelvisY / j.hipsY;
    const skin = new THREE.Color(colors.skin);
    const pal = [skin, new THREE.Color(colors.top), new THREE.Color(colors.bottom), SHOE];
    const extra: THREE.Object3D[] = [];
    this.group.traverse((o) => {
      if (o instanceof THREE.Bone) this.bones.set(o.name, o);
      if (!(o instanceof THREE.SkinnedMesh)) return;
      const name = (o.material as THREE.Material).name;
      // 모델의 눈·눈썹은 안 그린다 — 얼굴은 faces.ts 가 그림(눈 자리 높이만 씀)
      if (/Eye|Hair/i.test(name)) {
        if (/Eye/i.test(name)) this.eyes = o.geometry;
        extra.push(o);
        return;
      }
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false; // 뼈로 움직여 경계 구가 맞지 않음
      o.userData.lod0 = o.geometry;
      if (this.outfit) o.material = clothedMaterial(this.outfit, colors);
      else { ensureArmish(o); o.material = bodyMaterial(pal); }
      o.userData.body = true;
      this.body = o;
    });
    for (const o of extra) o.removeFromParent();
    this.hands = new Hands(this.body.skeleton);
    // 상세도 셋을 미리 만든다(같은 옷·머리 모양은 처음 한 번) — 경기 중 가까이 온 사람 때문에 멈칫하지 않게, 경기 시작 준비 화면 뒤에서
    for (const l of [0, 1, 2]) { this.bodyGeometry(l); this.headGeometry(l); }
    this.head = new THREE.Mesh(this.headGeometry(0), headMaterial(this.look, colors.skin));
    this.head.name = 'face';
    this.head.castShadow = true;
    // 그림자는 드리우기만 — 받게 하면 머리 가닥이 서로의 그림자로 얼룩진다
    // 기본 자세 좌표로 만들었으니 머리 뼈의 '기본 자세 되돌리기' 행렬로 붙인다 (그 뒤 머리 뼈 배율·움직임을 따라감)
    const hb = this.bones.get('Head')!;
    const inv = this.body.skeleton.boneInverses[this.body.skeleton.bones.indexOf(hb)]!;
    inv.clone().multiply(this.body.bindMatrix).decompose(this.head.position, this.head.quaternion, this.head.scale);
    hb.add(this.head);
    this.meshes.push(this.body, this.head);
    this.bones.get('Head')?.scale.setScalar(NEW_HEAD_SCALE);
    for (const n of ['upperarm_l', 'upperarm_r']) this.bones.get(n)?.scale.setScalar(NEW_ARM_SCALE);
    j.root.add(this.group);
    this.calibrate();
  }

  private bodyGeometry(lod: number): THREE.BufferGeometry {
    const ls = lodGeometries(this.body.userData.lod0 as THREE.BufferGeometry);
    const l = Math.min(lod, ls.length - 1);
    return this.outfit ? clothedGeometry(this.kind, this.outfit, l, ls[l]!, this.body.skeleton.bones) : faceless(this.kind, ls[l]!);
  }
  private headGeometry(lod: number): THREE.BufferGeometry {
    const ls = lodGeometries(this.body.userData.lod0 as THREE.BufferGeometry);
    const l = Math.min(lod, ls.length - 1);
    return headGeometry(this.kind, this.look.hair, l, this.helmeted, ls[l]!, this.eyes);
  }
  /** 헬멧을 쓰는 동안은 머리카락을 납작하게 (뾰족머리가 헬멧을 뚫지 않게) */
  setHelmeted(on: boolean): void {
    if (on === this.helmeted) return;
    this.helmeted = on;
    this.dressHead();
  }
  private dressHead(): void {
    this.head.geometry = this.headGeometry(Math.max(0, this.lod));
    const hull = this.head.userData.hull as THREE.Mesh | undefined;
    if (hull) hull.geometry = hullGeometry(this.head.geometry);
  }

  /** 우리 관절이 기본 자세(회전 0)일 때 한 번: 모델 팔다리를 아래로 내리고 관절 → 뼈 회전 차이를 기록 */
  private calibrate(): void {
    const J = this.j;
    const saved: [THREE.Object3D, THREE.Quaternion, number][] = [];
    for (const k of ['hips', 'torso', 'head', 'armL', 'armR', 'elbowL', 'elbowR', 'legL', 'legR', 'kneeL', 'kneeR'] as JointKey[]) {
      saved.push([J[k], J[k].quaternion.clone(), J[k].position.y]);
      J[k].quaternion.identity();
    }
    J.root.updateMatrixWorld(true);
    const down = new THREE.Vector3();
    J.root.getWorldQuaternion(_q);
    down.set(0, -1, 0).applyQuaternion(_q);
    for (const [bn, cn] of AIM_DOWN) {
      const b = this.bones.get(bn);
      const c = this.bones.get(cn);
      if (!b || !c) continue;
      b.updateWorldMatrix(true, true);
      swing(b, c.getWorldPosition(_a).sub(b.getWorldPosition(_b)), _c.copy(down));
      b.updateWorldMatrix(false, true);
    }
    for (const [bn, jk] of MAP) {
      const bone = this.bones.get(bn);
      if (!bone) continue;
      const joint = J[jk];
      const jq = joint.getWorldQuaternion(new THREE.Quaternion());
      const bq = bone.getWorldQuaternion(new THREE.Quaternion());
      this.links.push({ bone, joint, offset: jq.invert().multiply(bq) });
    }
    for (const [o, q, y] of saved) { o.quaternion.copy(q); o.position.y = y; }
    J.root.updateMatrixWorld(true);
  }

  /** 머리 뼈가 주로 움직이는 꼭짓점의 상자 (우리 head 관절 좌표, attachHeadProp 의 기본 자세에서 처음 한 번) — 머리 소품 맞춤용 (G2c) */
  private skull: THREE.Box3 | null = null;
  private measureSkull(): void {
    const body = this.body;
    const head = this.bones.get('Head');
    if (!head) return;
    const hi = body.skeleton.bones.indexOf(head);
    const bare = body.userData.lod0 as THREE.BufferGeometry;
    const si = bare.getAttribute('skinIndex');
    const sw = bare.getAttribute('skinWeight');
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    const worn = body.geometry;
    body.geometry = bare; // 옷·상세도와 상관없이 늘 같은 머리 크기
    body.skeleton.update();
    for (let i = 0; i < si.count; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === hi) w += sw.getComponent(i, k);
      if (w < 0.6) continue;
      body.getVertexPosition(i, v); // 뼈 반영(머리 배율 포함)
      body.localToWorld(v);
      box.expandByPoint(this.j.head.worldToLocal(v));
    }
    body.geometry = worn;
    if (!box.isEmpty()) this.skull = box;
  }

  /**
   * 예전 머리 좌표로 만든 소품(주운 헬멧)을 머리 뼈에 붙인다 (G2c).
   * 예전 머리통 달걀(OLD_SKULL)이 새 머리 상자에 맞게 축마다 늘리고 옮긴다 — 지금 자세가 아니라 기본 자세에서 잰 값
   */
  attachHeadProp(mesh: THREE.Mesh, skull: { r: number; cy: number; sx: number; sy: number; sz: number }): void {
    const head = this.bones.get('Head');
    if (!head) return;
    // 재기·붙이기를 같은 자세(골반 기본 높이·몸통 회전 0)에서 — 앉기·걷기 중에 모델이 와도 소품이 뜨지 않게
    const J = this.j;
    const saved = [J.head, J.torso, J.hips].map((o) => o.quaternion.clone());
    const hipsY = J.hips.position.y;
    const lod = this.lod;
    this.lod = 0; // update 가 멀리 판 건너뛰기에 걸리지 않게
    for (const o of [J.head, J.torso, J.hips]) o.quaternion.identity();
    J.hips.position.y = J.hipsY;
    this.update();
    J.root.updateMatrixWorld(true);
    if (!this.skull) this.measureSkull();
    const restore = () => {
      [J.head, J.torso, J.hips].forEach((o, i) => o.quaternion.copy(saved[i]!));
      J.hips.position.y = hipsY;
      this.update();
      this.lod = lod;
    };
    if (!this.skull) return restore();
    const c = this.skull.getCenter(new THREE.Vector3());
    const h = this.skull.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    // 앞뒤는 코·턱이 섞여 길게 나오니 가로 기준으로 (예전 달걀의 앞뒤/가로 비율 그대로)
    const sc = new THREE.Vector3(h.x / (skull.r * skull.sx), h.y / (skull.r * skull.sy), h.x / (skull.r * skull.sx));
    const pos = new THREE.Vector3(c.x, c.y - skull.cy * sc.y, this.skull.max.z - skull.r * skull.sz * sc.z - 0.004);
    // 앞면에 맞추면 뒤통수가 약 2.4cm 모자라 머리카락 사이로 살이 뚫고 나온다(RC-163 사용자 '땜빵') → 이마는 그대로 두고 뒤로만 늘림
    const front = skull.r * skull.sz;
    const back = (pos.z - this.skull.min.z) / (front * sc.z); // 1 이면 예전 머리통과 같은 깊이
    const k = Math.max(1, (1 + back) / 2) + HAIR_BACK_PAD;
    pos.z += front * sc.z * (1 - k);
    sc.z *= k;
    // 관절 좌표의 놓임 → 머리 뼈 자식 좌표 (관절 → 뼈 회전은 calibrate 의 offset 과 같음)
    const want = new THREE.Matrix4().compose(pos, new THREE.Quaternion(), sc).premultiply(J.head.matrixWorld);
    const local = head.matrixWorld.clone().invert().multiply(want);
    restore();
    local.decompose(mesh.position, mesh.quaternion, mesh.scale);
    head.add(mesh);
  }

  /** 매 프레임: 상황에 맞는 손 모양 (hands.ts) */
  setHands(s: HandState, dt: number): void {
    this.hands.set(handShapes(s), dt, this.lod === 2);
  }

  /** 매 프레임 (Humanoid.animate 끝): 관절 → 뼈 */
  update(): void {
    const J = this.j;
    // 멀리(LOD 2)는 두 프레임에 한 번 (G2b 성능 — 60m 밖이라 30fps 움직임도 티 안 남). 몸마다 홀짝을 엇갈려 프레임 시간을 고르게
    if (this.lod === 2 && (this.tick++ & 1) === 1) return;
    // 부모(사람 group)의 이번 프레임 방향부터 — 안 그러면 관절은 옛 방향, 뼈 부모는 새 방향으로 계산돼
    // 몸이 한 프레임 늦게 돌고, 이때 붙인 헬멧은 그 각도만큼 돌아간 채 굳는다 (RC-160 검증)
    J.root.updateWorldMatrix(true, false);
    J.root.updateMatrixWorld(true);
    // 골반 자리: 우리 엉덩이 높이를 모델 다리 길이에 맞게 줄여서
    const pelvis = this.bones.get('pelvis');
    if (pelvis) {
      _p.set(J.hips.position.x, J.hips.position.y * this.scaleY, J.hips.position.z);
      J.root.localToWorld(_p);
      pelvis.position.copy(pelvis.parent!.worldToLocal(_p));
      pelvis.updateWorldMatrix(false, false);
    }
    for (const l of this.links) {
      wq(l.joint, _q);
      setWorldQuat(l.bone, _q.multiply(l.offset));
    }
    this.reachArm('upperarm_l', 'lowerarm_l', 'hand_l', J.elbowL);
    this.reachArm('upperarm_r', 'lowerarm_r', 'hand_r', J.elbowR);
    // 손가락 등 나머지 뼈의 월드 행렬은 그리기 직전 장면 갱신이 맞춘다
  }

  /** 팔 두 뼈를 우리 손 자리로 (팔꿈치는 우리 팔꿈치 쪽으로 굽힘). 닿지 않으면 그쪽으로 쭉 뻗음 */
  private reachArm(un: string, ln: string, hn: string, elbow: THREE.Object3D): void {
    const up = this.bones.get(un);
    const lo = this.bones.get(ln);
    const hand = this.bones.get(hn);
    if (!up || !lo || !hand) return;
    const handQ = wq(hand, _hq);
    const S = wp(up, _a);
    const E0 = wp(lo, _b);
    const H0 = wp(hand, _c);
    const a = S.distanceTo(E0);
    const b = E0.distanceTo(H0);
    const T = elbow.localToWorld(_t.set(0, -this.j.forearm, 0));
    const P = wp(elbow, _p);
    _u.subVectors(T, S);
    const d = Math.min(Math.max(_u.length(), 0.02), a + b - 1e-4);
    _u.normalize();
    const x = (a * a - b * b + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(a * a - x * x, 0));
    _v.subVectors(P, S);
    _v.addScaledVector(_u, -_v.dot(_u));
    if (_v.lengthSq() < 1e-8) _v.set(0, 0, 1);
    _v.normalize();
    const E = _v.multiplyScalar(h).addScaledVector(_u, x).add(S);
    swing(up, _f.subVectors(E0, S), _g.subVectors(E, S));
    lo.updateWorldMatrix(false, false);
    hand.updateWorldMatrix(false, false);
    const E1 = wp(lo, _e1);
    const H1 = wp(hand, _h1);
    swing(lo, _f.subVectors(H1, E1), _g.copy(S).addScaledVector(_u, d).sub(E1));
    hand.updateWorldMatrix(false, false);
    setWorldQuat(hand, handQ);
  }

  /** 지금 상세도 (-1 = 아직 안 정함) */
  private lod = -1;
  private tick = bodySeq++ & 1;
  /**
   * 상세도 (Humanoid.setLod 와 같이 — 0 가까이 · 1 보통 · 2 멀리, G2b): 몸과 얼굴·머리카락을 그 상세도로 바꾼다.
   * 외곽선 껍데기도 그 상세도에 맞춘다
   */
  setLod(lod: number): void {
    if (lod === this.lod) return;
    this.lod = lod;
    this.body.geometry = this.bodyGeometry(lod);
    const hull = this.body.userData.hull as THREE.Mesh | undefined;
    if (hull) hull.geometry = skinnedHullGeometry(this.body.geometry);
    this.dressHead();
  }

  /** 몸 재질들 (반투명·죽음 색을 같이) */
  materials(): THREE.Material[] {
    return this.meshes.map((m) => m.material as THREE.Material);
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
  }
}
