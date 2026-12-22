import { describe, expect, it } from 'vitest';
import { matchPreset, parseGfx, presetSettings, qualityProfile } from '../../src/client/gfx_presets.ts';

describe('화질 프리셋', () => {
  it('처음 값: 휴대폰 낮음, PC 중간', () => {
    expect(parseGfx(null, null, true).preset).toBe('low');
    expect(parseGfx(null, null, false).preset).toBe('medium');
  });

  it('RC-025 저장값(high/low)을 같은 이름 프리셋으로 이어받는다', () => {
    expect(parseGfx(null, 'high', false)).toEqual(presetSettings('high'));
    expect(parseGfx(null, 'low', false)).toEqual(presetSettings('low'));
  });

  it('깨진·범위 밖 저장값은 기본값·범위 안으로', () => {
    expect(parseGfx('{oops', null, false).preset).toBe('medium');
    const s = parseGfx(JSON.stringify({ preset: 'custom', renderScale: 9, viewDistance: -5, exposure: 'x', shadows: 'huge' }), null, false);
    expect(s.renderScale).toBe(1);
    expect(s.viewDistance).toBe(300);
    expect(s.exposure).toBe(1.05);
    expect(s.shadows).toBe('on');
  });

  it('캐릭터 모델: 새 몸이 기본 — 예전에 저절로 저장된 body old 는 무시하고, 새로 고른 예전은 지킨다 (RC-172)', () => {
    for (const p of ['low', 'medium', 'high'] as const) expect(presetSettings(p).model).toBe('new');
    expect(parseGfx(null, 'low', true).model).toBe('new');
    expect(parseGfx(JSON.stringify({ preset: 'high', body: 'old' }), null, false).model).toBe('new');
    expect(parseGfx(JSON.stringify({ preset: 'high', model: 'old' }), null, false).model).toBe('old');
  });

  it('기기 화소 배율 상한: 높음도 1.5 를 넘지 않고, 렌더 배율을 곱한다', () => {
    expect(qualityProfile(presetSettings('high'), false, 3).pixelRatio).toBe(1.5);
    expect(qualityProfile(presetSettings('medium'), false, 3).pixelRatio).toBe(1.25);
    expect(qualityProfile(presetSettings('low'), true, 3).pixelRatio).toBe(1);
    expect(qualityProfile({ ...presetSettings('high'), renderScale: 0.5 }, false, 2).pixelRatio).toBe(0.75);
    expect(qualityProfile(presetSettings('high'), false, 1).pixelRatio).toBe(1);
  });

  it('후처리(주변광 차폐)는 프리셋에서 꺼짐(개별 옵션만, RC-077), 그림자는 중간부터, 시야 거리는 낮음 < 중간 < 높음', () => {
    const [lo, mid, hi] = (['low', 'medium', 'high'] as const).map((p) => qualityProfile(presetSettings(p), false, 1));
    expect([lo!.ao, mid!.ao, hi!.ao]).toEqual([false, false, false]);
    expect(qualityProfile({ ...presetSettings('high'), ao: true }, false, 1).ao).toBe(true);
    // 예전 '높음' 저장값(AO 켬)은 새 '높음' 값으로, 직접 고른 값(custom)은 그대로
    expect(parseGfx(JSON.stringify({ preset: 'high', ao: true }), null, false).ao).toBe(false);
    expect(parseGfx(JSON.stringify({ preset: 'custom', ao: true }), null, false).ao).toBe(true);
    expect([lo!.shadows, mid!.shadows, hi!.shadows]).toEqual([false, true, true]);
    expect(lo!.msaa).toBe(false);
    expect(lo!.viewDistance).toBeLessThan(mid!.viewDistance);
    expect(mid!.viewDistance).toBeLessThan(hi!.viewDistance);
  });

  it('개별 옵션을 바꾸면 사용자 지정, 프리셋과 같아지면 다시 그 이름', () => {
    expect(matchPreset({ ...presetSettings('medium'), viewDistance: 425 })).toBe('custom');
    expect(matchPreset({ ...presetSettings('high'), exposure: 1.3, fps: true })).toBe('high');
  });
});
