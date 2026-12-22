import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DATA, type SkinDef } from '../../src/core/data.ts';
import { armSkin, lookKey, PAL, split } from '../../src/client/clothes.ts';
import { Humanoid } from '../../src/client/humanoid.ts';
import { bodiesReady, preloadBodies, setNewBody } from '../../src/client/skinned_body.ts';

/** 새 몸의 옷 (G3c, RC-164) — 진짜 모델 파일로 */
const G = globalThis as unknown as Record<string, unknown>;
const ctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} };
const SKINS = DATA.economy.skins;
const dressed = Object.entries(SKINS);

beforeAll(async () => {
  const fsName = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsName)) as { readFileSync(p: string): BodyInit };
  G.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) };
  G.self = globalThis;
  G.ProgressEvent ??= class {};
  G.Request = class { url: string; constructor(u: string) { this.url = u; } };
  G.fetch = async (q: { url: string }) => new Response(fs.readFileSync('public' + q.url.split('?')[0]));
  setNewBody(true);
  await preloadBodies();
  expect(bodiesReady()).toBe(true);
}, 20000);

function wear(s: SkinDef, lod: 0 | 1 | 2): { h: Humanoid; mesh: THREE.SkinnedMesh; bare: THREE.BufferGeometry } {
  const h = new Humanoid(0, 1, s);
  h.setLod(lod);
  let mesh: THREE.SkinnedMesh | undefined;
  h.root.traverse((o) => { if (o instanceof THREE.SkinnedMesh && o.userData.body) mesh = o; });
  return { h, mesh: mesh!, bare: mesh!.userData.lod0 as THREE.BufferGeometry };
}

describe('새 몸의 옷', () => {
  it('스킨 11종이 모두 다른 옷을 입는다 (셔츠와 베레모는 top 이 같아도)', () => {
    expect(new Set(dressed.map(([, s]) => lookKey(s))).size).toBe(dressed.length);
    const meshes = new Set(dressed.map(([, s]) => wear(s, 1).mesh.geometry));
    expect(meshes.size).toBe(dressed.length);
  });

  it('외곽선은 잎(위장)에만 안 두른다', () => {
    for (const [id, s] of dressed) expect(wear(s, 0).mesh.geometry.userData.hullCount !== undefined, id).toBe(s.top === 'ghillie');
  });

  for (const body of ['male', 'female'] as const)
    it(`${body === 'male' ? '남' : '여'} — 모든 옷·상세도가 멀쩡하고 무겁지 않다`, () => {
      for (const [id, s] of dressed) for (const lod of [0, 1, 2] as const) {
        const { mesh, bare } = wear({ ...s, body }, lod);
        const g = mesh.geometry;
        const tag = `${id} ${lod}`;
        const max = [bare.index!.count / 3 * 1.6, 9500, 6500][lod]!;
        expect(g.index!.count / 3, tag).toBeLessThan(max);
        for (const name of ['position', 'normal', 'skinWeight']) expect((g.getAttribute(name).array as Float32Array).every(Number.isFinite), `${tag} ${name}`).toBe(true);
        const w = g.getAttribute('skinWeight');
        const pal = g.getAttribute('pal');
        for (let i = 0; i < w.count; i++) expect(Math.abs(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i) - 1), tag).toBeLessThan(0.01);
        const used = new Set(pal.array as Uint8Array);
        for (const k of ['skin', s.top === 'tank' ? 'under' : 'top', 'bottom', 'shoe', 'sole'] as const) expect(used.has(PAL[k]), `${tag} ${k}`).toBe(true);
        // 얼굴은 살색 (속옷·옷 색이 얼굴까지 올라오지 않게)
        const p = g.getAttribute('position');
        for (let i = 0; i < p.count; i++) if (p.getY(i) > 1.62) {
          if (p.getZ(i) > 0.03) expect(pal.getX(i), tag).toBe(PAL.skin);
          else expect(pal.getX(i), tag).not.toBe(PAL.top); // 뒤로 솟은 후드·깃은 괜찮음
        }
      }
    }, 30000);

  it('같은 옷은 모두가 지오메트리 하나를 같이 쓴다 (색은 사람마다)', () => {
    const s = SKINS[DATA.economy.defaultSkin]!;
    const a = wear(s, 1).mesh;
    const b = new Humanoid(3, 0xff0000, s);
    b.setLod(1);
    let other: THREE.BufferGeometry | undefined;
    b.root.traverse((o) => { if (o instanceof THREE.SkinnedMesh && o.userData.body) other = o.geometry; });
    expect(other).toBe(a.geometry);
  });

  it('1인칭 팔은 새 옷의 소매 색·장갑을 따른다 (RC-172)', () => {
    expect(armSkin(SKINS.hoodie!)).toMatchObject({ topColor: '#5a6270', gloves: false });
    expect(armSkin(SKINS.soldier!)).toMatchObject({ topColor: '#7c8a57', accent: '#7c8a57', gloves: true });
    // 봇 티셔츠처럼 색이 판마다 정해지는 옷은 그대로 둔다
    expect(armSkin({ ...SKINS.basic!, topColor: null }).topColor).toBeNull();
    const arm = new Humanoid(0, 1, SKINS.hoodie!).armParts.elbowL!.getAttribute('color');
    const want = new THREE.Color('#5a6270');
    let hit = false;
    for (let i = 0; i < arm.count; i++) hit ||= Math.abs(arm.getX(i) - want.r) + Math.abs(arm.getY(i) - want.g) + Math.abs(arm.getZ(i) - want.b) < 0.01;
    expect(hit).toBe(true);
  });

  it('자르기: 큰 삼각형 한가운데의 가는 줄도 남고 넓이는 그대로', () => {
    const v = (x: number, y: number) => ({ p: new THREE.Vector3(x, y, 0), n: new THREE.Vector3(0, 0, 1), si: [0, 0, 0, 0], sw: [1, 0, 0, 0] });
    const area = (l: { v: { p: THREE.Vector3 }[] }[]) => l.reduce((s, t) => s + new THREE.Triangle(t.v[0]!.p, t.v[1]!.p, t.v[2]!.p).getArea(), 0);
    const r = split([{ v: [v(-1, 0), v(1, 0), v(0, 1)], c: 0 }], [(p) => p.x + 0.01, (p) => 0.01 - p.x]);
    expect(area(r.inside)).toBeCloseTo(0.0199, 4);
    expect(area(r.inside) + area(r.outside)).toBeCloseTo(1, 6);
  });
});
