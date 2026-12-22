import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DATA, type SkinDef } from '../../src/core/data.ts';
import { CHARACTERS } from '../../src/core/characters.ts';
import { playerLook } from '../../src/client/player_look.ts';
import { BALD, faceIndex, FACES, withHair } from '../../src/client/faces.ts';
import { Humanoid } from '../../src/client/humanoid.ts';
import { bodiesReady, preloadBodies, setNewBody, type BodyKind } from '../../src/client/skinned_body.ts';

/** 새 몸의 얼굴·머리카락 (G3e, RC-165) — 진짜 모델 파일로 */
const G = globalThis as unknown as Record<string, unknown>;
const ctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} };
const basic = DATA.economy.skins[DATA.economy.defaultSkin]!;
const KINDS: BodyKind[] = ['male', 'female'];
const head = (h: Humanoid) => (h as unknown as { newBody: { head: THREE.Mesh } }).newBody.head;
const make = (id: number, s: SkinDef, lod: 0 | 1 | 2 = 0) => { const h = new Humanoid(id, 1, s); h.setLod(lod); return h; };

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

describe('새 몸 얼굴', () => {
  it('봇 50명에게 남녀 얼굴이 모두 고르게 나온다 (봇은 번호 홀수 = 여)', () => {
    const seen = { male: new Map<number, number>(), female: new Map<number, number>() };
    for (let id = 1; id <= 50; id++) {
      const body = id % 2 ? 'female' : 'male';
      const f = faceIndex(id, { top: basic.top, body });
      seen[body].set(f, (seen[body].get(f) ?? 0) + 1);
    }
    for (const k of KINDS) {
      expect(seen[k].size).toBe(FACES[k].length);
      const n = [...seen[k].values()];
      expect(Math.max(...n) - Math.min(...n)).toBeLessThanOrEqual(1);
    }
  });

  it('산 스킨은 참가 번호와 상관없이 같은 얼굴 (상점에서 본 그대로)', () => {
    for (const [id, s] of Object.entries(DATA.economy.skins)) {
      if (id === DATA.economy.defaultSkin) continue;
      expect(new Set([0, 1, 7, 42].map((n) => faceIndex(n, s))).size, id).toBe(1);
      expect(FACES[s.body][faceIndex(0, s)], id).toBeDefined();
    }
  });

  it('캐릭터 목록과 얼굴 목록이 하나씩 짝이 맞는다 (RC-173)', () => {
    const all = KINDS.flatMap((b) => FACES[b].map((_, i) => `${b}${i}`)).sort();
    expect(Object.values(CHARACTERS).map((c) => `${c.body}${c.face}`).sort()).toEqual(all);
    // 이름도 서로 다르다 (탭에서 구분되게)
    expect(new Set(Object.values(CHARACTERS).map((c) => c.name)).size).toBe(all.length);
  });

  it('고른 캐릭터는 어떤 옷을 입어도 그 몸·그 얼굴, 안 고르면 예전 그대로 (RC-173)', () => {
    const r = { id: 3, bot: false };
    for (const [skin, s] of Object.entries(DATA.economy.skins)) {
      const l = playerLook({ ...r, skin, character: 'f4' }, true);
      expect(l).toEqual({ outfit: { ...s, body: 'female' }, face: 3 });
      const h = new Humanoid(3, 1, l.outfit, l.face) as unknown as { newBody: { kind: string; look: unknown } };
      expect(h.newBody.kind).toBe('female');
      expect(h.newBody.look, skin).toBe(FACES.female[3]);
      expect(playerLook({ ...r, skin }, true)).toEqual({ outfit: s });
    }
    expect(playerLook({ ...r, character: 'm2' }, true)).toEqual({ outfit: { ...basic, body: 'male' }, face: 1 });
    expect(playerLook(r, true)).toEqual({});
    expect(playerLook({ ...r, character: 'nope' }, true)).toEqual({});
    expect(playerLook({ id: 3, bot: true }, true).outfit).toEqual({ ...basic, topColor: null, body: 'female' });
    expect(playerLook({ id: 3, bot: true }, false).outfit).toEqual({ ...basic, topColor: null });
  });

  for (const body of KINDS)
    it(`${body === 'male' ? '남' : '여'} — 모든 얼굴·상세도가 멀쩡하고 무겁지 않다`, () => {
      for (const f of FACES[body].keys()) for (const lod of [0, 1, 2] as const) {
        const g = head(make(f * 2, { ...basic, body }, lod)).geometry;
        const tag = `${body} ${f} lod${lod}`;
        expect(g.index!.count / 3, tag).toBeLessThan([4600, 1200, 600][lod]!);
        for (const n of ['position', 'normal']) expect((g.getAttribute(n).array as Float32Array).every(Number.isFinite), `${tag} ${n}`).toBe(true);
        const hair = new Set(g.getAttribute('hair').array as Uint8Array);
        expect(hair, tag).toEqual(new Set([0, 1]));
      }
    }, 30000);

  /** 머리 뽑기 준비: 어느 얼굴에나 어느 머리든 (빡빡머리 + 11종) */
  for (const body of KINDS)
    it(`${body === 'male' ? '남' : '여'} — 머리 12종을 바꿔 써도 멀쩡하고, 헬멧을 쓰면 납작하다`, () => {
      const hairs = [BALD, ...FACES.male, ...FACES.female];
      expect(new Set(hairs.map((h) => h.hair)).size).toBe(12);
      for (const hair of hairs) for (const lod of [0, 1, 2] as const) {
        const h = new Humanoid(0, 1, { ...basic, body }, 0, hair);
        h.setLod(lod);
        const tag = `${body} ${hair.hair} lod${lod}`;
        const g = head(h).geometry;
        expect(g.index!.count / 3, tag).toBeLessThan([4600, 1200, 600][lod]!);
        for (const n of ['position', 'normal']) expect((g.getAttribute(n).array as Float32Array).every(Number.isFinite), `${tag} ${n}`).toBe(true);
        expect((g.getAttribute('hair').array as Uint8Array).includes(1), tag).toBe(hair.hair !== 'bald');
        h.setHelmet(null);
        const flat = head(h).geometry;
        flat.computeBoundingBox();
        expect(flat.boundingBox!.max.y, `${tag} 헬멧`).toBeLessThan((body === 'male' ? 1.81 : 1.767) + 0.015);
      }
    }, 30000);

  it('머리를 바꿔도 얼굴(눈썹·눈·입·수염)은 그대로다', () => {
    const face = FACES.male[5]!;
    const other = withHair(face, FACES.female[2]);
    expect(other.hair).toBe('long');
    expect({ ...other, hair: face.hair, hairColor: face.hairColor }).toEqual(face);
    expect(withHair(face)).toBe(face);
  });

  it('헬멧을 쓰면 머리카락이 납작해지고, 벗으면 돌아온다', () => {
    const top = (h: Humanoid) => { const g = head(h).geometry; g.computeBoundingBox(); return g.boundingBox!.max.y; };
    for (const body of KINDS) for (const f of FACES[body].keys()) {
      const h = make(f * 2, { ...basic, body });
      const before = head(h).geometry;
      h.setHelmet(null);
      expect(top(h), `${body} ${f}`).toBeLessThan((body === 'male' ? 1.81 : 1.767) + 0.015);
      h.setHelmet(undefined);
      expect(head(h).geometry).toBe(before);
    }
  });

  it('머리 가닥의 면이 모두 바깥을 본다 (뒤집히면 외곽선이 표면에 점점이 비침)', () => {
    for (const body of KINDS) for (const f of FACES[body].keys()) {
      const g = head(make(f * 2, { ...basic, body })).geometry;
      const p = g.getAttribute('position');
      const hair = g.getAttribute('hair');
      // 서로 이어진 덩어리마다 부피의 부호 (닫힌 도형이면 바깥을 볼 때 +)
      const root = Array.from({ length: p.count }, (_, i) => i);
      const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i]!)));
      const ix = g.index!.array;
      for (let i = 0; i < ix.length; i += 3) { root[find(ix[i]!)] = find(ix[i + 1]!); root[find(ix[i + 1]!)] = find(ix[i + 2]!); }
      const edges = new Map<string, number>();
      for (let i = 0; i < ix.length; i += 3) for (let k = 0; k < 3; k++) { const [a, b] = [ix[i + k]!, ix[i + ((k + 1) % 3)]!]; const key = a < b ? `${a},${b}` : `${b},${a}`; edges.set(key, (edges.get(key) ?? 0) + 1); }
      const open = new Set([...edges].filter(([, n]) => n === 1).map(([k]) => find(Number(k.split(',')[0]))));
      const vol = new Map<number, number>();
      const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      const mid = new THREE.Vector3(0, 1.7, 0);
      for (let i = 0; i < ix.length; i += 3) {
        if (!hair.getX(ix[i]!)) continue;
        const r = find(ix[i]!);
        if (open.has(r)) continue;
        a.fromBufferAttribute(p, ix[i]!).sub(mid); b.fromBufferAttribute(p, ix[i + 1]!).sub(mid); c.fromBufferAttribute(p, ix[i + 2]!).sub(mid);
        vol.set(r, (vol.get(r) ?? 0) + a.dot(b.cross(c)));
      }
      for (const v of vol.values()) expect(v, `${body} ${f}`).toBeGreaterThan(0);
    }
  });

  it('반투명한 순간 외곽선을 켜도, 다시 불투명해지면 외곽선이 생긴다', () => {
    const h = make(0, basic);
    h.setOpacity(0.5);
    h.setOutline(true);
    expect(head(h).userData.hull).toBeUndefined();
    h.setOpacity(1);
    expect((head(h).userData.hull as THREE.Mesh).visible).toBe(true);
    h.setOpacity(0.5);
    expect((head(h).userData.hull as THREE.Mesh).visible).toBe(false);
  });

  it('모델의 눈·눈썹 메시는 빼고 몸 + 머리 둘만 그린다', () => {
    const meshes = (make(0, basic) as unknown as { newBody: { meshes: THREE.Mesh[]; group: THREE.Object3D } }).newBody;
    let drawn = 0;
    meshes.group.traverse((o) => { if (o instanceof THREE.Mesh && o.name !== 'hull') drawn++; });
    expect(drawn).toBe(2);
    expect(meshes.meshes.length).toBe(2);
  });
});
