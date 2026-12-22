import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DATA } from '../../src/core/data.ts';
import { Humanoid } from '../../src/client/humanoid.ts';
import { preloadBodies, setNewBody } from '../../src/client/skinned_body.ts';

/** 서기 ↔ 앉기로 바뀌는 동안 발이 땅에 묻히지 않는다 (RC-169) — 진짜 모델 파일로 */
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
}, 20000);

describe('앉기 전환', () => {
  for (const body of ['male', 'female'] as const) for (const held of ['fists', 'gun'] as const)
    it(`${body} · ${held}`, () => {
      const h = new Humanoid(0, 1, { ...basic, body });
      h.setLod(1);
      h.floppy = 0;
      h.setHeld(held, held === 'fists' ? 'fists' : null, held === 'gun' ? '#888888' : null);
      const mesh = (h as unknown as { newBody: { body: THREE.SkinnedMesh } }).newBody.body;
      const low = (n: number, speed = 0) => {
        let y = Infinity;
        for (let i = 0; i < n; i++) {
          h.animate(1 / 60, speed / 60, 'ground', 0);
          h.root.updateMatrixWorld(true);
          mesh.skeleton.update();
          mesh.computeBoundingBox();
          y = Math.min(y, mesh.boundingBox!.min.y);
        }
        return y;
      };
      low(40);
      h.stance = 1;
      const down = low(40);
      const rest = low(1);
      h.stance = 0;
      const up = low(40);
      expect(down).toBeGreaterThan(rest - 0.05);
      expect(up).toBeGreaterThan(rest - 0.05);
      // 앉아서 걷기 (2.7 m/s)
      h.stance = 1;
      low(40);
      expect(low(90, 2.7)).toBeGreaterThan(rest - 0.05);
    });
});
