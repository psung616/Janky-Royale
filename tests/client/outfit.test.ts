import { describe, expect, it } from 'vitest';
import { buildOutfit, SURF } from '../../src/client/outfit.ts';
import { DATA } from '../../src/core/data.ts';

const COLORS = { skin: '#e0ac83', hair: '#2b2118', top: '#7a8a9a', bottom: '#33465a' };

function surfIds(g: { getAttribute(n: string): { count: number; getX(i: number): number } | undefined }): Set<number> {
  const a = g.getAttribute('surf');
  const out = new Set<number>();
  if (!a) return out;
  for (let i = 0; i < a.count; i++) out.add(a.getX(i));
  return out;
}

describe('캐릭터 옷차림 (RC-029)', () => {
  it('모든 스킨이 만들어지고, 모든 조각에 표면 종류가 있다', () => {
    for (const [id, s] of Object.entries(DATA.economy.skins)) {
      const b = buildOutfit(s, COLORS);
      for (const [bone, g] of Object.entries(b.parts)) {
        expect(g, `${id}.${bone}`).toBeDefined();
        const surf = g!.getAttribute('surf');
        expect(surf, `${id}.${bone} surf`).toBeDefined();
        expect(surf!.count).toBe(g!.getAttribute('position')!.count);
      }
    }
  });

  it('피부·머리·가죽·금속이 구분된다', () => {
    const basic = buildOutfit(DATA.economy.skins.basic!, COLORS);
    const head = surfIds(basic.parts.head!);
    expect(head.has(SURF.skin)).toBe(true);
    expect(head.has(SURF.hair)).toBe(true);
    expect(surfIds(basic.parts.torso!).has(SURF.cloth)).toBe(true);
    expect(surfIds(basic.parts.kneeL!).has(SURF.leather)).toBe(true);
    const coat = buildOutfit(DATA.economy.skins.coat!, COLORS);
    expect(surfIds(coat.parts.torso!).has(SURF.leather)).toBe(true);
    const winter = buildOutfit(DATA.economy.skins.winter!, COLORS);
    expect(surfIds(winter.parts.torso!).has(SURF.padded)).toBe(true);
  });

  it('기본 캐릭터는 흰 티셔츠, 스포츠는 노란 트레이닝복', () => {
    expect(DATA.economy.skins.basic!.topColor).toBe('#efeeea');
    expect(DATA.economy.skins.sport!.topColor).toBe('#e2b11c');
  });
});
