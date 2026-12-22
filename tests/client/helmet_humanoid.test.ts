import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { DATA } from '../../src/core/data.ts';
import { helmetGeometry } from '../../src/client/helmet_models.ts';
import { hullGeometry } from '../../src/client/outline.ts';
import { buildBareHead, buildOutfit, type Lod, type OutfitColors } from '../../src/client/outfit.ts';
import { Humanoid } from '../../src/client/humanoid.ts';

// 옷감 텍스처가 canvas 를 쓰므로 node 에서 흉내만 (humanoid_wobble.test.ts 와 같음)
const ctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} };
(globalThis as { document?: unknown }).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) };

/** 헬멧·스킨 모자·상세도·외곽선 상태 조합 (G2c-2, RC-160 — RC-159 검증 지적) */
interface Inner { colors: OutfitColors; meshes: { head: THREE.Mesh }; helmet: THREE.Mesh | null; lod: Lod }
const inner = (h: Humanoid) => h as unknown as Inner;

describe('헬멧 쓴 캐릭터 상태', () => {
  const hatted = Object.values(DATA.economy.skins).find((s) => s.hat !== 'none')!;

  it('쓰면 스킨 모자가 빠지고, 벗으면 돌아온다', () => {
    const h = new Humanoid(0, 0x5a8fd0, hatted);
    const i = inner(h);
    h.setHelmet('helmet.pot');
    expect(i.meshes.head.geometry).toBe(buildBareHead(hatted, i.colors, h.lod));
    expect(i.helmet!.geometry).toBe(helmetGeometry('helmet.pot'));
    expect(h.helmetWorld()).not.toBeNull();
    h.setHelmet(undefined);
    expect(i.meshes.head.geometry).toBe(buildOutfit(hatted, i.colors, h.lod).parts.head);
    expect(h.helmetWorld()).toBeNull();
  });

  it('죽어서 벗겨지면 스킨 모자는 숨긴 채 (헬멧 밑에서 모자가 나오지 않게)', () => {
    const h = new Humanoid(0, 0x5a8fd0, hatted);
    h.setHelmet(null);
    h.loseHelmet();
    expect(h.helmetWorld()).toBeNull();
    expect(inner(h).meshes.head.geometry).toBe(buildBareHead(hatted, inner(h).colors, h.lod));
  });

  it('상세도·외곽선을 어떤 순서로 바꿔도 껍데기가 지금 모양과 맞는다', () => {
    const h = new Humanoid(0, 0x5a8fd0, hatted);
    const i = inner(h);
    const steps: (() => void)[] = [
      () => h.setOutline(true), () => h.setHelmet('helmet.pot'), () => h.setLod(2), () => h.setOutline(false), () => h.setHelmet('helmet.golden'),
      () => h.setLod(0), () => h.setOutline(true), () => h.setOpacity(0.4), () => h.setHelmet(undefined), () => h.setOpacity(1), () => h.setHelmet('helmet.safety'), () => h.setLod(1),
    ];
    for (const s of steps) {
      s();
      if (!h.outlined) continue;
      for (const m of [i.meshes.head, i.helmet]) {
        const hull = m?.userData.hull as THREE.Mesh | undefined;
        if (hull) expect(hull.geometry).toBe(hullGeometry(m!.geometry));
      }
    }
    expect((i.helmet!.userData.hull as THREE.Mesh).visible).toBe(true);
  });
});
