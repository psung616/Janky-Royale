import { describe, expect, it } from 'vitest';
import { CHUTE_OPEN_TIME, chuteOpen, countAboard, engineGain, gaugeK, kmh, LAND_TIME, landCrouch, planeRemainingSec, windGain } from '../../src/client/drop.ts';
import { DATA } from '../../src/core/data.ts';

describe('수송기·낙하 연출 계산 (RC-034)', () => {
  it('수송기 남은 시간: 경로 길이 / 속도 × 남은 비율', () => {
    const path = [0, 0, 900, 0] as const;
    expect(planeRemainingSec(path, 0, 45)).toBeCloseTo(20);
    expect(planeRemainingSec(path, 0.5, 45)).toBeCloseTo(10);
    expect(planeRemainingSec(path, 1, 45)).toBe(0);
    expect(planeRemainingSec(path, 1.5, 45)).toBe(0);
  });

  it('탑승 인원은 수송기 상태(0)만 센다', () => {
    expect(countAboard([{ life: 0 }, { life: 1 }, { life: 0 }, { life: 2 }, { life: 3 }])).toBe(2);
    expect(countAboard([])).toBe(0);
  });

  it('고도 막대·속도 단위', () => {
    expect(gaugeK(70, 140)).toBeCloseTo(0.5);
    expect(gaugeK(-3, 140)).toBe(0);
    expect(gaugeK(200, 140)).toBe(1);
    // 자유낙하 22 m/s ≈ 79 km/h, 낙하산 7 m/s ≈ 25 km/h
    expect(kmh(DATA.match.player.freeFallSpeed)).toBe(79);
    expect(kmh(DATA.match.player.parachuteSpeed)).toBe(25);
  });

  it('낙하산은 접힌 채 시작해 살짝 넘쳤다가 다 펴진다', () => {
    expect(chuteOpen(0)).toBeLessThan(0.15);
    const samples = Array.from({ length: 60 }, (_, i) => chuteOpen((i / 59) * CHUTE_OPEN_TIME));
    expect(Math.max(...samples)).toBeGreaterThan(1.02);
    expect(Math.max(...samples)).toBeLessThan(1.2);
    expect(chuteOpen(CHUTE_OPEN_TIME)).toBe(1);
    expect(chuteOpen(5)).toBe(1);
  });

  it('착지 자세는 LAND_TIME 동안만, 처음에 굽혔다가 편다', () => {
    expect(landCrouch(0)).toBe(0);
    expect(landCrouch(LAND_TIME * 0.25)).toBeCloseTo(1);
    expect(landCrouch(LAND_TIME * 0.6)).toBeGreaterThan(0);
    expect(landCrouch(LAND_TIME)).toBe(0);
    expect(landCrouch(99)).toBe(0);
  });

  it('엔진 소리는 멀수록 작고, 땅에서도 머리 위 수송기는 들린다 / 바람은 자유낙하 때 크다', () => {
    expect(engineGain(0)).toBe(1);
    expect(engineGain(DATA.match.plane.altitude)).toBeGreaterThan(0.15);
    expect(engineGain(800)).toBeLessThan(0.02);
    expect(windGain(DATA.match.player.freeFallSpeed)).toBeGreaterThan(0.9);
    expect(windGain(DATA.match.player.parachuteSpeed)).toBeLessThan(0.25);
    expect(windGain(0)).toBe(0);
  });
});
