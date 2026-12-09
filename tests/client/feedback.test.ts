import { describe, expect, it } from 'vitest';
import { decayShake, hitAngle, isHeadHit, stepLength, surfaceAt } from '../../src/client/feedback.ts';
import { FX_DEFAULTS, parseFx } from '../../src/client/fx_settings.ts';
import { distGain } from '../../src/client/sound.ts';

describe('손맛 (RC-031)', () => {
  it('머리 명중 추정: 탄착 높이가 발 기준 머리 높이(1.45m) 이상이면 머리', () => {
    expect(isHeadHit(1.6, 0, 1.45)).toBe(true);
    expect(isHeadHit(1.2, 0, 1.45)).toBe(false);
    expect(isHeadHit(11.5, 10, 1.45)).toBe(true); // 2층 바닥(alt 10)
    expect(isHeadHit(11.3, 10, 1.45)).toBe(false);
  });

  it('맞은 방향: 앞 0, 오른쪽 +π/2, 왼쪽 −π/2, 뒤 ±π (yaw 0 = +z 앞, 오른쪽 = −x)', () => {
    expect(hitAngle(0, 0, 0, 0, 10)).toBeCloseTo(0);
    expect(hitAngle(0, 0, 0, -10, 0)).toBeCloseTo(Math.PI / 2);
    expect(hitAngle(0, 0, 0, 10, 0)).toBeCloseTo(-Math.PI / 2);
    expect(Math.abs(hitAngle(0, 0, 0, 0, -10))).toBeCloseTo(Math.PI);
    // 오른쪽(yaw −π/2 = −x)을 보고 있으면 +z 의 공격자는 왼쪽
    expect(hitAngle(0, 0, -Math.PI / 2, 0, 10)).toBeCloseTo(-Math.PI / 2);
  });

  it('발소리 땅 종류: 건물 = 단단함, 마을 원 = 모래, 그 밖 = 풀, 높은 곳 = 단단함', () => {
    const map = { buildings: [{ x: 50, z: 50, hw: 5, hd: 5 }], towns: [{ x: 0, z: 0, r: 20 }] } as unknown as Parameters<typeof surfaceAt>[0];
    expect(surfaceAt(map, 50, 52, 0)).toBe('hard');
    expect(surfaceAt(map, 5, 5, 0)).toBe('sand');
    expect(surfaceAt(map, 200, 0, 0)).toBe('grass');
    expect(surfaceAt(map, 200, 0, 3)).toBe('hard');
  });

  it('걸음 간격: 걷기·달리기 모두 1~2m 안팎, 빠를수록 길다, 서 있으면 없음', () => {
    const walk = stepLength(4.5);
    const run = stepLength(8.5);
    expect(walk).toBeGreaterThan(0.9);
    expect(walk).toBeLessThan(2.2);
    expect(run).toBeGreaterThan(walk);
    expect(stepLength(0)).toBe(Infinity);
  });

  it('카메라 흔들림 감쇠는 프레임 수와 무관', () => {
    let a = 1;
    for (let i = 0; i < 60; i++) a = decayShake(a, 1 / 60);
    let b = 1;
    for (let i = 0; i < 144; i++) b = decayShake(b, 1 / 144);
    expect(a).toBeCloseTo(b, 6);
    expect(a).toBeLessThan(0.01);
  });

  it('소리·손맛 설정: 틀린 값은 기본값, 0~1 로 자름, 데미지 숫자 기본 꺼짐', () => {
    expect(parseFx(null)).toEqual(FX_DEFAULTS);
    expect(FX_DEFAULTS.dmgNumbers).toBe(false);
    expect(parseFx('{"master":2,"sfx":-1,"dmgNumbers":"yes","shake":0.3}')).toEqual({ master: 1, sfx: 0, dmgNumbers: false, shake: 0.3, music: 0.6, muted: false });
    expect(parseFx('깨진 값')).toEqual(FX_DEFAULTS);
  });

  it('소리 크기는 멀수록 작다', () => {
    expect(distGain(0)).toBe(1);
    expect(distGain(50)).toBeLessThan(distGain(10));
  });
});
