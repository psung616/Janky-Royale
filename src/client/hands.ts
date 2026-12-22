/**
 * 새 몸의 손 모양 (RC-166): 모델에 있는 손가락 뼈를 상황에 맞게 굽힌다 — 서면 편 손(엄지 붙임), 걸으면 힘 뺀 손, 달리면 살짝 주먹, 싸우면 꽉 쥔 주먹, 들면 쥔 손.
 * 화면만 바뀐다. 상황 → 모양은 handShapes 하나, 모양의 각도는 SHAPES 하나에서 고친다.
 */
import * as THREE from 'three';

export type HandShape = 'flat' | 'relax' | 'fist' | 'punch' | 'grip' | 'trigger';
type Turn = ['y' | 'z', number];
interface Shape {
  /** 손가락 굽힘(도): [뿌리, 가운데, 끝] 마디 */
  curl: [number, number, number];
  /** 검지만 다르게 */
  index?: [number, number, number];
  /** 엄지 세 마디를 돌리는 축·각도 (모델 기본 자세 기준: y = 손가락 쪽으로 붙임, z = 손바닥 위아래) */
  thumb: [Turn[], Turn[], Turn[]];
}
/** 사용자가 고른 시안(2026-12-22): 차렷 = A 편 손 */
const SHAPES: Record<HandShape, Shape> = {
  flat: { curl: [8, 12, 8], thumb: [[['y', 30], ['z', 24]], [['y', 6], ['z', 4]], [['z', 4]]] },
  relax: { curl: [28, 38, 24], thumb: [[['y', 34], ['z', 26]], [['z', -8]], [['z', -12]]] },
  fist: { curl: [58, 78, 50], thumb: [[['y', 34], ['z', 26]], [['z', -20]], [['z', -30]]] },
  punch: { curl: [76, 92, 58], thumb: [[['y', 40], ['z', 26]], [['z', -15]], [['z', -15]]] },
  grip: { curl: [52, 62, 36], thumb: [[['y', 34], ['z', 26]], [['z', -8]], [['z', -8]]] },
  trigger: { curl: [52, 62, 36], index: [46, 62, 34], thumb: [[['y', 34], ['z', 26]], [['z', -8]], [['z', -8]]] },
};

export interface HandState {
  held: 'gun' | 'melee' | 'fists' | null;
  pose: 'ground' | 'fall' | 'chute' | 'dead' | 'ragdoll';
  /** 땅에서의 속도 (m/s) */
  speed: number;
  /** 총을 앞으로 내밀었나 (아니면 앞에총 — 방아쇠에서 손가락을 뺌) */
  gunUp: boolean;
  /** 휘두르는 중이거나 주먹을 올린 자세 */
  fighting: boolean;
  /** 탈것 손잡이를 잡음 */
  handlebar: boolean;
}
/** 걷기(4.5)와 달리기(8.5) 사이 */
const RUN = 6;
const WALK = 0.5;
/** 상황 → [왼손, 오른손] */
export function handShapes(s: HandState): [HandShape, HandShape] {
  if (s.pose === 'dead' || s.pose === 'ragdoll') return ['relax', 'relax'];
  if (s.pose === 'chute' || s.handlebar) return ['grip', 'grip'];
  if (s.pose === 'fall') return ['flat', 'flat'];
  if (s.held === 'gun') return ['grip', s.gunUp ? 'trigger' : 'grip'];
  const free: HandShape = s.fighting ? 'punch' : s.speed > RUN ? 'fist' : s.speed > WALK ? 'relax' : 'flat';
  return s.held === 'melee' ? [free, 'grip'] : [free, free];
}

const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const;
/** 뼈 이름 목록 (한 손 15개) */
const names = (side: 'l' | 'r'): string[] => ['thumb', ...FINGERS].flatMap((f) => [1, 2, 3].map((i) => `${f}_0${i}_${side}`));
const AXIS = { y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

/** 한 사람의 두 손. 모양이 바뀔 때만 계산하고, 다 바뀌면 쉰다 */
export class Hands {
  private readonly sides: { bones: THREE.Bone[]; shapes: Record<HandShape, THREE.Quaternion[]>; now: HandShape | null; left: number }[];

  constructor(skeleton: THREE.Skeleton) {
    this.sides = (['l', 'r'] as const).map((side) => {
      const bones = names(side).map((n) => skeleton.bones.find((b) => b.name === n)).filter((b): b is THREE.Bone => !!b);
      const flip = side === 'l' ? 1 : -1;
      const rest = bones.map((b) => b.quaternion.clone());
      // 모델 기본 자세의 축을 뼈 부모 좌표로
      const parent = bones.map((b) => {
        const i = skeleton.bones.indexOf(b.parent as THREE.Bone);
        const m = skeleton.boneInverses[i]!.clone().invert();
        return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(m)).invert();
      });
      const build = (s: Shape) => bones.map((b, i) => {
        const [finger, joint] = b.name.split('_') as [string, string];
        const j = Number(joint) - 1;
        const nth = FINGERS.indexOf(finger as (typeof FINGERS)[number]);
        // 새끼로 갈수록 조금 더 굽힘
        const turns: Turn[] = nth < 0 ? s.thumb[j]! : [['z', -(nth === 0 && s.index ? s.index : s.curl)[j]! * (1 + nth * 0.05)]];
        const q = rest[i]!.clone();
        for (const [axis, deg] of turns) q.premultiply(new THREE.Quaternion().setFromAxisAngle(AXIS[axis].clone().applyQuaternion(parent[i]!), THREE.MathUtils.degToRad(deg) * flip));
        return q;
      });
      const shapes = Object.fromEntries((Object.keys(SHAPES) as HandShape[]).map((k) => [k, build(SHAPES[k])])) as Record<HandShape, THREE.Quaternion[]>;
      return { bones, shapes, now: null, left: 0 };
    });
  }

  /** 매 프레임: 모양이 바뀌었으면 0.35초쯤 걸려 부드럽게. 처음이거나 멀리 있으면(snap) 바로 */
  set(shapes: [HandShape, HandShape], dt: number, snap: boolean): void {
    this.sides.forEach((s, i) => {
      const want = shapes[i]!;
      if (want !== s.now) {
        s.left = s.now === null ? 0 : 0.35;
        const first = s.now === null;
        s.now = want;
        if (first) s.bones.forEach((b, k) => b.quaternion.copy(s.shapes[want][k]!));
      }
      if (s.left <= 0) return;
      s.left -= dt;
      const done = snap || s.left <= 0;
      if (done) s.left = 0;
      const k = 1 - Math.exp(-16 * dt);
      const to = s.shapes[want];
      for (let b = 0; b < s.bones.length; b++) {
        if (done) s.bones[b]!.quaternion.copy(to[b]!);
        else s.bones[b]!.quaternion.slerp(to[b]!, k);
      }
    });
  }
}
