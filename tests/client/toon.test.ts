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
