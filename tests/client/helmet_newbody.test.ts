import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DATA } from '../../src/core/data.ts';
import { Humanoid } from '../../src/client/humanoid.ts';
import { bodiesReady, preloadBodies, setNewBody } from '../../src/client/skinned_body.ts';

/** 새 몸 머리의 헬멧 (G2c-2c, RC-160) — 진짜 모델 파일(public/models)로 */
const G = globalThis as unknown as Record<string, unknown>;
const ctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} };
const skin = Object.values(DATA.economy.skins).find((s) => s.hat !== 'none' && s.body === 'male')!;
const female: typeof skin = { ...skin, body: 'female' };
interface Inner { newBody: unknown; helmet: THREE.Mesh; headProp: THREE.Mesh; head: THREE.Group }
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
      expect(angle(i.headProp, i.head)).toBeLessThan(1);
    });
});
