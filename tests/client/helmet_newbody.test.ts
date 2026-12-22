import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DATA } from '../../src/core/data.ts';
import { bodyCapsules, hitboxConfig, PART_ARM, PART_HEAD, PART_LEG, PART_TORSO, type Part } from '../../src/core/hitbox.ts';
import { Humanoid } from '../../src/client/humanoid.ts';
import { FACES } from '../../src/client/faces.ts';
import { bodiesReady, preloadBodies, setNewBody } from '../../src/client/skinned_body.ts';

/** 새 몸 머리의 헬멧 (G2c-2c, RC-160) — 진짜 모델 파일(public/models)로 */
const G = globalThis as unknown as Record<string, unknown>;
const ctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} };
const skin = Object.values(DATA.economy.skins).find((s) => s.hat !== 'none' && s.body === 'male')!;
const female: typeof skin = { ...skin, body: 'female' };
interface Inner { newBody: { head: THREE.Mesh }; helmet: THREE.Mesh; head: THREE.Group }
const inner = (h: Humanoid) => h as unknown as Inner;

beforeAll(async () => {
  const fsName = 'node:fs'; // 클라이언트 테스트는 Node 타입 없이 검사하므로 이름을 변수로
  const fs = (await import(/* @vite-ignore */ fsName)) as { readFileSync(p: string): BodyInit };
  G.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) };
  G.self = globalThis;
  G.ProgressEvent ??= class {};
  G.Request = class { url: string; constructor(u: string) { this.url = u; } };
  G.fetch = async (q: { url: string }) => new Response(fs.readFileSync('public' + q.url.split('?')[0]));
  setNewBody(true);
  await preloadBodies();
  expect(bodiesReady()).toBe(true);
  const wait = [new Humanoid(0, 1, skin), new Humanoid(1, 1, female)];
  expect(wait.every((h) => inner(h).newBody)).toBe(true);
}, 20000);

/** 월드에서 두 물체의 각도 차(도) */
function angle(a: THREE.Object3D, b: THREE.Object3D): number {
  const q = (o: THREE.Object3D) => {
    const r = new THREE.Quaternion();
    o.matrixWorld.decompose(new THREE.Vector3(), r, new THREE.Vector3());
    return r;
  };
  return THREE.MathUtils.radToDeg(q(a).angleTo(q(b)));
}

describe('새 몸 남녀', () => {
  it('참가 번호가 아니라 스킨의 몸을 따른다 (G3a)', () => {
    const tris = (id: number, s: typeof skin) => {
      let n = 0;
      new Humanoid(id, 1, s).root.traverse((o) => { if (o instanceof THREE.SkinnedMesh && o.userData.body) n = (o.userData.lod0 as THREE.BufferGeometry).index!.count; });
      return n;
    };
    expect(tris(0, female)).toBe(tris(1, female));
    expect(tris(1, skin)).toBe(tris(0, skin));
    expect(tris(0, skin)).not.toBe(tris(0, female));
  });
});

describe('새 몸 헬멧', () => {
  // world.updatePlayers 처럼: 부모 group 을 돌린 직후(행렬은 아직 지난 프레임 것) setHelmet
  const cases: [string, number, [number, number, number] | null, [number, number, number], number][] = [
    ['돌면서 주움', 0, [0, 2, 0], [0, 2.17, 0], 0],
    ['처음 보이는 사람', 1, null, [0, 2, 0], 0],
    ['엎드린 채 주움', 0, [Math.PI / 2, 2, 0], [0, 2, 0], 2],
  ];
  for (const [name, id, before, now, stance] of cases)
    it(`${name} — 머리와 같은 방향으로 붙는다`, () => {
      const world = new THREE.Group();
      const g = new THREE.Group();
      const h = new Humanoid(id, 0x5a8fd0, id ? female : skin);
      g.add(h.root);
      world.add(g);
      h.stance = stance as 0 | 2;
      const step = () => { h.animate(1 / 30, 0, 'ground', 0); world.updateMatrixWorld(); };
      if (before) { g.rotation.set(...before, 'YXZ'); for (let i = 0; i < 30; i++) step(); }
      g.position.set(50, 3, 20);
      g.rotation.set(...now, 'YXZ');
      h.setHelmet('helmet.pot');
      for (let i = 0; i < 30; i++) step();
      const i = inner(h);
      expect(i.helmet.parent?.name).toBe('Head');
      expect(angle(i.helmet, i.head)).toBeLessThan(1);
      expect(angle(i.newBody.head, i.head)).toBeLessThan(1);
    });
});

describe('새 몸 머리카락', () => {
  for (const [who, base] of [['남', skin], ['여', female]] as const)
    for (const face of FACES[who === '남' ? 'male' : 'female'].keys()) for (const helmet of [false, true]) it(`${who} 얼굴 ${face}${helmet ? ' + 헬멧' : ''} — 뒤통수가 머리카락 밖으로 나오지 않는다 (RC-163 땜빵)`, () => {
      const h = new Humanoid(face * 2, 1, { ...DATA.economy.skins[DATA.economy.defaultSkin]!, body: base.body });
      if (helmet) h.setHelmet('helmet.pot');
      h.floppy = 0;
      h.animate(1 / 60, 0, 'ground', 0);
      h.root.updateMatrixWorld(true);
      const hair = new THREE.Box3().setFromObject(inner(h).newBody.head, true);
      let body: THREE.SkinnedMesh | undefined;
      h.root.traverse((o) => { if (o instanceof THREE.SkinnedMesh && o.userData.body) body = o; });
      const head = body!.skeleton.bones.findIndex((b) => b.name === 'Head');
      const si = body!.geometry.getAttribute('skinIndex');
      const sw = body!.geometry.getAttribute('skinWeight');
      body!.skeleton.update();
      const v = new THREE.Vector3();
      let back = Infinity;
      for (let i = 0; i < si.count; i++) if (si.getX(i) === head && sw.getX(i) > 0.6) back = Math.min(back, body!.localToWorld(body!.getVertexPosition(i, v)).z);
      expect(hair.min.z).toBeLessThan(back - 0.003);
    });
});

/** 보이는 몸 = 맞는 범위 (G3b, RC-162): 자세·모델·판정 중 하나만 바꾸면 여기서 걸린다 */
describe('새 몸과 판정 캡슐', () => {
  const PART: [RegExp, Part][] = [[/^Head$/, PART_HEAD], [/^(spine_0[23]|pelvis)$/, PART_TORSO], [/^(upperarm|lowerarm|hand)_/, PART_ARM], [/^(thigh|calf|foot)_/, PART_LEG]];
  for (const [who, s] of [['남', skin], ['여', female]] as const)
    for (const [pose, held, pitch] of [0, 1, 2].flatMap((ps) => (['gun', 'carry', 'other'] as const).flatMap((hd) => [-1, -0.5, 0, 0.5, 1].map((pt) => [ps as 0 | 1 | 2, hd, pt] as const))))
      it(`${who} · ${['서기', '앉기', '엎드리기'][pose]} · ${{ gun: '총 겨눔', carry: '앞에총', other: '맨손' }[held]} · 조준 ${pitch}`, () => {
        const g = new THREE.Group();
        const h = new Humanoid(0, 1, s);
        h.floppy = 0;
        g.add(h.root);
        h.setHeld(held === 'other' ? 'fists' : 'gun', null, held === 'other' ? null : '#888888');
        h.gunUp = held === 'gun' || pose === 2; // 엎드리면 늘 앞에 (gunShape)
        h.stance = pose;
        if (pose === 2) { g.rotation.set(Math.PI / 2, 0, 0, 'YXZ'); g.position.set(0, 0.13, -0.85); } // world.ts PRONE_BACK·PRONE_LIFT
        for (let i = 0; i < 200; i++) h.animate(1 / 60, 0, 'ground', pitch);
        g.updateMatrixWorld(true);
        const caps = bodyCapsules([], 0, 0, 0, 0, pitch, pose, held, hitboxConfig(DATA.match.player));
        const p = new THREE.Vector3();
        g.traverse((o) => {
          if (!(o instanceof THREE.Bone)) return;
          const part = PART.find(([re]) => re.test(o.name))?.[1];
          if (part === undefined) return;
          p.setFromMatrixPosition(o.matrixWorld);
          // 그 부위 캡슐 겉면에서 벗어난 거리
          let out = Infinity;
          for (const c of caps) {
            if (c.part !== part) continue;
            const a = new THREE.Vector3(c.ax, c.ay, c.az);
            const q = new THREE.Line3(a, new THREE.Vector3(c.bx, c.by, c.bz)).closestPointToPoint(p, true, new THREE.Vector3());
            out = Math.min(out, q.distanceTo(p) - c.r);
          }
          expect(out, `${o.name} 이 판정 밖 ${out.toFixed(3)}m`).toBeLessThan(0.03);
        });
      });
});
