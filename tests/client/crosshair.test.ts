import { describe, expect, it } from 'vitest';
import { CROSSHAIR_COLORS, CROSSHAIR_STYLES, crosshairSvg, DEFAULT_CROSSHAIR, migrateCrosshair, parseCrosshair } from '../../src/client/crosshair.ts';

describe('조준점 고르기 (RC-060)', () => {
  it('모양 6가지 · 색 6가지', () => {
    expect(CROSSHAIR_STYLES.map((s) => s.id)).toEqual(['cross', 'crossdot', 'dot', 'circle', 'tee', 'chevron']);
    expect(CROSSHAIR_COLORS).toHaveLength(6);
  });

  it('기본값은 가운데를 비운 가는 십자, 테두리 없음 (RC-150)', () => {
    expect(DEFAULT_CROSSHAIR.style).toBe('cross');
    expect(DEFAULT_CROSSHAIR.gap).toBeGreaterThan(0);
    expect(DEFAULT_CROSSHAIR.thickness).toBe(1);
    expect(DEFAULT_CROSSHAIR.outline).toBe(false);
  });

  it('예전 저장값 옮기기 (RC-150): 굵기 절반·테두리 끔, 모양·색·크기·틈은 그대로', () => {
    expect(migrateCrosshair(null)).toEqual(DEFAULT_CROSSHAIR);
    const m = migrateCrosshair(JSON.stringify({ style: 'dot', color: 'cyan', size: 1.4, gap: 3, thickness: 2, outline: true }));
    expect(m).toEqual({ style: 'dot', color: 'cyan', size: 1.4, gap: 3, thickness: 1, outline: false });
    expect(migrateCrosshair(JSON.stringify({ thickness: 4 })).thickness).toBe(2);
    expect(migrateCrosshair(JSON.stringify({ thickness: 1 })).thickness).toBe(0.5);
  });

  it('저장값 읽기: 모르는 값·범위 밖은 기본값/가장자리로', () => {
    expect(parseCrosshair(null)).toEqual(DEFAULT_CROSSHAIR);
    expect(parseCrosshair('망가짐')).toEqual(DEFAULT_CROSSHAIR);
    const s = parseCrosshair(JSON.stringify({ style: 'dot', color: 'cyan', size: 99, gap: -3, thickness: 2.5, outline: false, extra: 1 }));
    expect(s).toEqual({ style: 'dot', color: 'cyan', size: 1.8, gap: 0, thickness: 2.5, outline: false });
    expect(parseCrosshair(JSON.stringify({ style: 'heart', color: 'gold' }))).toMatchObject({ style: 'cross', color: 'green' });
  });

  it('십자는 가운데 빈 틈만큼 선이 떨어져 있다', () => {
    const { svg, px } = crosshairSvg({ ...DEFAULT_CROSSHAIR, outline: false, gap: 6, thickness: 2 });
    const c = px / 2;
    // 가운데를 지나는 선이 없다: 모든 선 끝점이 중심에서 6px 이상
    const lines = [...svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/g)];
    expect(lines).toHaveLength(4);
    for (const m of lines) {
      const d1 = Math.hypot(Number(m[1]) - c, Number(m[2]) - c);
      const d2 = Math.hypot(Number(m[3]) - c, Number(m[4]) - c);
      expect(Math.min(d1, d2)).toBeGreaterThanOrEqual(6 - 0.11);
    }
  });

  it('모양별 요소: 점 · T자(선 3개) · 원 · 꺾쇠 · 테두리는 같은 모양을 한 번 더', () => {
    const base = { ...DEFAULT_CROSSHAIR, outline: false };
    expect(crosshairSvg({ ...base, style: 'dot' }).svg).toMatch(/<circle[^>]+fill="currentColor"/);
    expect(crosshairSvg({ ...base, style: 'tee' }).svg.match(/<line/g)).toHaveLength(3);
    expect(crosshairSvg({ ...base, style: 'circle' }).svg).toMatch(/<circle[^>]+fill="none"/);
    expect(crosshairSvg({ ...base, style: 'chevron' }).svg).toMatch(/<polyline/);
    expect(crosshairSvg({ ...base, style: 'crossdot' }).svg.match(/<line/g)).toHaveLength(4);
    expect(crosshairSvg({ ...DEFAULT_CROSSHAIR, outline: true }).svg.match(/<line/g)).toHaveLength(8);
  });

  it('크게 하면 그림도 커진다', () => {
    expect(crosshairSvg({ ...DEFAULT_CROSSHAIR, size: 1.8 }).px).toBeGreaterThan(crosshairSvg({ ...DEFAULT_CROSSHAIR, size: 0.6 }).px);
  });
});
