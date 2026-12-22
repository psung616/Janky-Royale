import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DATA } from '../../src/core/data.ts';
import { handShapes, type HandState } from '../../src/client/hands.ts';
import { Humanoid } from '../../src/client/humanoid.ts';
import { bodiesReady, preloadBodies, setNewBody } from '../../src/client/skinned_body.ts';

/** 새 몸의 손 모양 (RC-166) — 진짜 모델 파일로 */
const G = globalThis as unknown as Record<string, unknown>;
const ctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} };
const basic = DATA.economy.skins[DATA.economy.defaultSkin]!;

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

const still: HandState = { held: 'fists', pose: 'ground', speed: 0, gunUp: false, fighting: false, handlebar: false };

describe('손 모양 고르기', () => {
  it('상황마다 다르다 (차렷 = 편 손, 달리기 = 주먹, 총 = 쥔 손)', () => {
    expect(handShapes(still)).toEqual(['flat', 'flat']);
    expect(handShapes({ ...still, speed: 4.5 })).toEqual(['relax', 'relax']);
    expect(handShapes({ ...still, speed: 8.5 })).toEqual(['fist', 'fist']);
    expect(handShapes({ ...still, fighting: true })).toEqual(['punch', 'punch']);
    expect(handShapes({ ...still, held: 'gun', speed: 8.5 })).toEqual(['grip', 'grip']);
    expect(handShapes({ ...still, held: 'gun', gunUp: true })).toEqual(['grip', 'trigger']);
    expect(handShapes({ ...still, held: 'melee' })).toEqual(['flat', 'grip']);
    expect(handShapes({ ...still, handlebar: true })).toEqual(['grip', 'grip']);
    expect(handShapes({ ...still, held: 'gun', pose: 'dead' })).toEqual(['relax', 'relax']);
  });
});

describe('새 몸의 손가락', () => {
  const bone = (h: Humanoid, name: string) => {
    let b: THREE.Object3D | undefined;
    h.root.traverse((o) => { if (o.name === name) b = o; });
    return b!.getWorldPosition(new THREE.Vector3());
  };
  const stand = (body: 'male' | 'female', speed: number, frames = 90, h = new Humanoid(0, 1, { ...basic, body })) => {
    h.setLod(0);
    h.floppy = 0;
    h.setHeld('fists', null, null);
    for (let i = 0; i < frames; i++) h.animate(1 / 60, speed / 60, 'ground', 0);
    h.root.updateMatrixWorld(true);
    return h;
  };
  for (const body of ['male', 'female'] as const) for (const s of ['l', 'r'] as const) {
    it(`${body} ${s} — 차렷이면 엄지가 검지에 붙는다`, () => {
      const h = stand(body, 0);
      // 엄지 끝과 검지 뼈마디 사이 거리 (손가락 굵기 약 2cm)
      const tip = bone(h, `thumb_04_leaf_${s}`);
      const near = Math.min(...['index_01', 'index_02', 'index_03'].map((n) => bone(h, `${n}_${s}`).distanceTo(tip)));
      expect(near).toBeLessThan(0.035);
    });
    it(`${body} ${s} — 달리면 손가락 끝이 손목 쪽으로 말린다`, () => {
      const reach = (h: Humanoid) => bone(h, `middle_04_leaf_${s}`).distanceTo(bone(h, `hand_${s}`));
      expect(reach(stand(body, 8.5))).toBeLessThan(reach(stand(body, 0)) * 0.65);
    });
  }
  it('바뀔 때는 튀지 않고 부드럽게, 되돌아오면 처음과 같다', () => {
    const h = stand('male', 0);
    const first = bone(h, 'middle_04_leaf_l').distanceTo(bone(h, 'hand_l'));
    stand('male', 8.5, 90, h);
    const closed = bone(h, 'middle_04_leaf_l').distanceTo(bone(h, 'hand_l'));
    let last = closed;
    for (let i = 0; i < 120; i++) {
      stand('male', 0, 1, h);
      const now = bone(h, 'middle_04_leaf_l').distanceTo(bone(h, 'hand_l'));
      expect(Math.abs(now - last)).toBeLessThan((first - closed) * 0.45);
      last = now;
    }
    expect(last).toBeCloseTo(first, 4);
  });
});
