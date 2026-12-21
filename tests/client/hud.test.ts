import { describe, expect, it } from 'vitest';
import { FEED_FADE, FEED_GAP, FEED_LIFE, FEED_MAX, nearTowns } from '../../src/client/hud.ts';
import { iconKind, weaponIcon } from '../../src/client/hud_icons.ts';
import { LEAVE_WEAPON } from '../../src/core/match.ts';
import { DATA } from '../../src/core/data.ts';

describe('HUD 정리 (RC-030)', () => {
  it('킬로그는 최대 3줄, 6초 보이고 0.6초에 걸쳐 사라진다 (RC-123: 4줄·5초 → 3줄·6초, 0.8초 간격)', () => {
    expect(FEED_MAX).toBe(3);
    expect(FEED_LIFE).toBe(6);
    expect(FEED_FADE).toBeLessThan(FEED_LIFE);
    expect(FEED_GAP).toBeGreaterThan(0);
  });

  it('모든 총·근접 무기·나감·자기장에 아이콘이 있다', () => {
    for (const id of [...Object.keys(DATA.items.weapons), ...Object.keys(DATA.items.melee), LEAVE_WEAPON, null]) {
      expect(iconKind(id), String(id)).not.toBe('');
      expect(weaponIcon(id, 'x')).toMatch(/^<svg /);
    }
    expect(weaponIcon('없는무기')).toBe('');
  });

  it('미니맵 지역 이름: 보이는 범위 안에서 가까운 것만 최대 3개', () => {
    const towns = [
      { name: 'a', x: 10, z: 0 },
      { name: 'b', x: 50, z: 50 },
      { name: 'c', x: -30, z: 5 },
      { name: 'd', x: 0, z: -71.5 },
      { name: 'far', x: 500, z: 0 },
    ];
    const got = nearTowns(towns, 0, 0, 72).map((t) => t.name);
    expect(got).toEqual(['a', 'c', 'b']);
    expect(nearTowns(towns, 0, 0, 72, 5).map((t) => t.name)).not.toContain('far');
  });
});
