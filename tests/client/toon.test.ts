import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CLASSIC_LIGHT, fogStart, SUN_DIR, TOON_LIGHT } from '../../src/client/lighting.ts';
import { lambert, patchToonShadow, setToonStyle, softShade, standard, toonGradient, TOON_SHADE, TOON_STEPS, TOON_TEXELS } from '../../src/client/toon.ts';
import { parseGfx, presetSettings, qualityProfile } from '../../src/client/gfx_presets.ts';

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

  it('명암표(RC-178): 칸마다 그 색이고, 해를 볼수록 밝아진다. 네 벽(N·L ±0.39·±0.25)은 서로 다른 칸', () => {
    const g = toonGradient();
    expect(g.image.width).toBe(TOON_TEXELS);
    const d = g.image.data as Uint8Array;
    const at = (nl: number) => { const i = Math.floor(((nl + 1) / 2) * TOON_TEXELS) * 4; return [d[i]!, d[i + 1]!, d[i + 2]!]; };
    TOON_STEPS.forEach((s, i) => {
      const next = TOON_STEPS[i + 1]?.from ?? 1;
      expect(at((s.from + next) / 2)).toEqual(s.color.map((v) => Math.round(v * 255)));
      if (i > 0) s.color.forEach((v, c) => expect(v).toBeGreaterThan(TOON_STEPS[i - 1]!.color[c]!));
    });
    expect(new Set([SUN_DIR.x, -SUN_DIR.x, SUN_DIR.z, -SUN_DIR.z].map((nl) => at(nl).join())).size).toBe(4);
    // 드리운 그림자의 색 = 해와 직각인 면의 색
    expect(at(0)).toEqual(TOON_SHADE.map((v) => Math.round(v * 255)));
  });

  it('그림자는 툰 재질에서만 빛에 곱하지 않고 명암 칸을 고르는 데 쓴다 (RC-178 — 해를 등진 면의 점무늬)', () => {
    const c = THREE.ShaderChunk;
    expect(c.gradientmap_pars_fragment).toContain('return mix( min( lit, shade ), lit, smoothstep( 0.25, 0.75, jrShadow ) );');
    const l = c.lights_fragment_begin;
    expect(l).toMatch(/#ifdef TOON\s+jrShadow = \( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap[^;]*;\s+#else\s+directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap[^;]*;\s+#endif/);
    // 두 번 불러도 겹쳐 고치지 않는다
    const before = l;
    patchToonShadow(c as unknown as Record<string, string>);
    expect(THREE.ShaderChunk.lights_fragment_begin).toBe(before);
    // 옷·얼굴은 셰이더 고침을 통째로 갈아 끼워도 옅은 그늘 표시가 남는다 (재질 정의라서)
    const m = softShade(lambert({ color: 0xffffff }));
    expect((m as THREE.MeshToonMaterial).defines).toMatchObject({ TOON: '', JR_SOFT_SHADE: '' });
  });

  it('시각 계약(RC-179): 안개는 툰에서 일찍 시작하되 140m 보다 가깝지 않고, 예전 그림은 그대로 0.4배', () => {
    const near = (p: 'low' | 'medium' | 'high', rig = TOON_LIGHT) => Math.round(fogStart(rig, presetSettings(p).viewDistance));
    expect([near('low'), near('medium'), near('high')]).toEqual([140, 140, 182]);
    expect([near('low', CLASSIC_LIGHT), near('medium', CLASSIC_LIGHT), near('high', CLASSIC_LIGHT)]).toEqual([140, 200, 260]);
  });

  it('시각 계약(RC-178): 높음의 그림자 한 칸이 중간보다 거칠지 않다 (PC·휴대폰)', () => {
    for (const touch of [false, true]) {
      const cell = (p: 'medium' | 'high') => { const q = qualityProfile(presetSettings(p), touch); return (2 * q.shadowRange) / q.shadowSize; };
      expect(cell('high')).toBeLessThanOrEqual(cell('medium'));
    }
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
