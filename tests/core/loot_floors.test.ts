import { describe, expect, it } from 'vitest';
import { DATA } from '../../src/core/data.ts';
import { createMatch } from '../../src/core/match.ts';

// RC-106: 모든 건물의 모든 층(옥상 포함)에 아이템이 하나 이상 — 옥상 기계실·물탱크 안에 뽑혀 지워지던 문제 포함
describe('모든 건물·모든 층에 아이템 (RC-106)', () => {
  it('시드 3개 — 빈 건물·빈 층·빈 옥상 없음', () => {
    for (const seed of [2, 3, 11]) {
      const m = createMatch(seed, Array.from({ length: 50 }, (_, i) => ({ name: 'b' + i, bot: i > 0 })), DATA);
      const empty: string[] = [];
      for (const [bi, b] of m.map.buildings.entries()) {
        const r = Math.max(b.hw, b.hd) + 0.5;
        const inside = m.items.filter((it) => Math.abs(it.x - b.x) < r && Math.abs(it.z - b.z) < r);
        const levels = b.stairs ? b.floors + (b.kind === 'office' || b.kind === 'apartment' ? 1 : 0) : 1;
        for (let k = 0; k < levels; k++) {
          const y = (b.base ?? 0) + k * b.floorH;
          if (!inside.some((it) => Math.abs(it.y - y) < 0.6)) empty.push(`${b.kind}#${bi} 층${k}`);
        }
      }
      expect(empty, `시드 ${seed}`).toEqual([]);
    }
  });
});
