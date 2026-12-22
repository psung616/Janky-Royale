import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { lambert, setToonStyle, standard, toonGradient, TOON_STEPS } from '../../src/client/toon.ts';
import { parseGfx } from '../../src/client/gfx_presets.ts';

describe('툰 재질 (RC-139)', () => {
  it('툰이면 MeshToonMaterial(거칠기·금속감 버림, 명암표), 예전이면 원래 재질', () => {
    setToonStyle(true);
    const t = standard({ color: 0xff0000, roughness: 0.3, metalness: 0.5, transparent: true, opacity: 0.5 });
    expect(t).toBeInstanceOf(THREE.MeshToonMaterial);
    expect((t as THREE.MeshToonMaterial).gradientMap).toBe(toonGradient());
    expect(t.opacity).toBe(0.5);
    expect('roughness' in t && (t as unknown as { roughness?: number }).roughness !== undefined).toBe(false);
    expect((lambert({ flatShading: true }) as unknown as { flatShading?: boolean }).flatShading).toBe(true);
    setToonStyle(false);
    expect(standard({ roughness: 0.3 })).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(lambert({})).toBeInstanceOf(THREE.MeshLambertMaterial);
    setToonStyle(true);
  });

  it('명암표는 칸 수만큼, 계단(Nearest)', () => {
    const g = toonGradient();
    expect(g.image.width).toBe(TOON_STEPS.length);
    expect(g.magFilter).toBe(THREE.NearestFilter);
  });

  it('저장값: style 없음·이상한 값 → 툰, classic 은 유지', () => {
    expect(parseGfx(null, null, false).style).toBe('toon');
    expect(parseGfx(JSON.stringify({ preset: 'medium' }), null, false).style).toBe('toon');
    expect(parseGfx(JSON.stringify({ preset: 'medium', style: 'weird' }), null, false).style).toBe('toon');
    expect(parseGfx(JSON.stringify({ preset: 'high', style: 'classic' }), null, false).style).toBe('classic');
  });
});

describe('외곽선 범위 (RC-140)', () => {
  it('화질별: 높음 post · 중간 objects · 낮음 near, 예전 그림·끔이면 off', async () => {
    const { outlineMode } = await import('../../src/client/outline.ts');
    const { presetSettings } = await import('../../src/client/gfx_presets.ts');
    expect(outlineMode(presetSettings('high'), true)).toBe('post');
    expect(outlineMode(presetSettings('medium'), true)).toBe('objects');
    expect(outlineMode(presetSettings('low'), true)).toBe('near');
    expect(outlineMode(presetSettings('medium'), false)).toBe('off');
    expect(outlineMode({ ...presetSettings('high'), outline: 'off' }, true)).toBe('off');
    expect(parseGfx(JSON.stringify({ preset: 'low', outline: 'off' }), null, false).outline).toBe('off');
    expect(parseGfx(null, null, false).outline).toBe('auto');
  });

  it('깊이 외곽선 종류표 (RC-177): MSAA 로 네 표본이 섞여도 풀이 낀 픽셀은 물체로 읽히지 않는다', async () => {
    const { POST_KIND, outlineWidth } = await import('../../src/client/outline.ts');
    const kinds = [POST_KIND.none, POST_KIND.ground, POST_KIND.object];
    for (const a of kinds) for (const b of kinds) for (const c of kinds) for (const d of kinds) {
      const mean = (a + b + c + d) / 4;
      const grass = [a, b, c, d].includes(POST_KIND.none);
      // 풀이 하나라도 있으면 땅 값보다 확실히 아래, 없으면 땅 값 이상
      if (grass) expect(mean).toBeLessThan(POST_KIND.ground - 0.04);
      else expect(mean).toBeGreaterThanOrEqual(POST_KIND.ground - 1e-9);
    }
    // 굵기는 정수 픽셀 (1.5칸 옆을 읽으면 두 픽셀 값이 섞임)
    expect([720, 1080, 1347, 1600].map(outlineWidth)).toEqual([1, 2, 2, 3]);
  });

  it('종류 표시는 재질의 다른 셰이더 고침을 이어 부르고, 반투명은 뒤의 표시를 지키는 섞기를 쓴다', async () => {
    const { keepPostKind, setPostKind } = await import('../../src/client/outline.ts');
    const m = lambert({ color: 0xffffff });
    let called = 0;
    m.onBeforeCompile = () => void called++;
    setPostKind(m, 'ground');
    const sh = { uniforms: {} as Record<string, unknown>, vertexShader: '', fragmentShader: 'void main() {\n#include <dithering_fragment>\n}' };
    m.onBeforeCompile(sh as never, null as never);
    expect(called).toBe(1);
    expect(sh.fragmentShader).toContain('uniform float uPostTag;');
    expect(sh.fragmentShader).toContain('gl_FragColor.a = mix(1.0, 0.80, uPostTag);');
    const t = keepPostKind(new THREE.SpriteMaterial({ blending: THREE.AdditiveBlending }));
    expect([t.blending, t.blendDst, t.blendSrcAlpha, t.blendDstAlpha]).toEqual([THREE.CustomBlending, THREE.OneFactor, THREE.ZeroFactor, THREE.OneFactor]);
    // 반투명해진 캐릭터: 후처리 중에는 표시를 지우고(선 없음), 아니면 화면 알파를 지키고, 다시 불투명해지면 원래대로
    const { fadePostKind, setPostTag } = await import('../../src/client/outline.ts');
    const body = lambert({ color: 0xffffff });
    setPostTag(true);
    fadePostKind(body, true);
    expect([body.blending, body.blendDstAlpha]).toEqual([THREE.CustomBlending, THREE.ZeroFactor]);
    setPostTag(false);
    fadePostKind(body, true);
    expect(body.blendDstAlpha).toBe(THREE.OneFactor);
    fadePostKind(body, false);
    expect(body.blending).toBe(THREE.NormalBlending);
  });
});
