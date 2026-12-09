// RC-051: 첫 화면 — 랜덤 닉네임 · 배경음악 악보 · 음악 선택 검사 · 적용 범위
import { describe, expect, it } from 'vitest';
import { MAX_NAME, NICKNAMES, randomNickname, SUFFIXES } from '../../src/client/nickname.ts';
import { missingTracks, TRACKS, type MusicVoice } from '../../src/client/music.ts';
import { BGM_PAGES, cleanBgm, DEFAULT_BGM, MUSIC_TRACKS, validateBgm } from '../../src/core/music_catalog.ts';
import { cleanNickname } from '../../src/core/account.ts';
import { DATA, validateData } from '../../src/core/data.ts';
import { scopeOf } from '../../src/core/settings_scope.ts';

describe('랜덤 닉네임 (혈압마라톤식 패턴)', () => {
  const all = Object.values(NICKNAMES).flat();
  it('모든 이름이 12자 이하이고 서버 정리(cleanNickname)를 거쳐도 그대로', () => {
    for (const n of all) {
      expect(n.length).toBeLessThanOrEqual(MAX_NAME);
      expect(cleanNickname(n)).toBe(n);
    }
    expect(new Set(all).size).toBe(all.length); // 겹치는 이름 없음
    expect(all.length).toBeGreaterThanOrEqual(45);
  });
  it('꼬리를 붙여도 12자를 넘지 않고, 넘으면 꼬리를 뺀다', () => {
    let seq = 0;
    const vals = [0.99, 0.0, 0.99]; // 마지막 이름 · 꼬리 붙임 · 마지막 꼬리
    const rand = () => vals[seq++ % vals.length]!;
    const n = randomNickname(rand);
    expect(n.length).toBeLessThanOrEqual(MAX_NAME);
    for (let i = 0; i < 300; i++) expect(randomNickname().length).toBeLessThanOrEqual(MAX_NAME);
    expect(SUFFIXES.every((s) => s.length <= 6)).toBe(true);
  });
  it('직전 이름과 다른 이름을 고른다', () => {
    const r = () => 0.1;
    const first = randomNickname(r);
    let k = 0;
    const r2 = () => [0.1, 0.9, 0.5, 0.9][k++ % 4]!;
    expect(randomNickname(r2, first)).not.toBe(first);
  });
});

describe('배경음악 악보 (RC-051)', () => {
  it('목록(music_catalog)의 모든 곡이 합성 악보를 가진다', () => {
    expect(missingTracks()).toEqual([]);
    expect(Object.keys(TRACKS).sort()).toEqual(MUSIC_TRACKS.map((t) => t.id).sort());
  });
  it('곡마다 한 바퀴 돌려도 오류 없이 소리를 내고, 음 높이가 들을 만한 범위', () => {
    for (const [id, def] of Object.entries(TRACKS)) {
      const notes: number[] = [];
      let hits = 0;
      const v: MusicVoice = { kick: () => void hits++, snare: () => void hits++, hat: () => void hits++, note: (_t, m) => void notes.push(m) };
      const stepSec = 60 / def.bpm / 4;
      for (let s = 0; s < def.steps; s++) def.schedule(s, s * stepSec, v, stepSec);
      expect(notes.length, id).toBeGreaterThan(16);
      expect(Math.min(...notes), id).toBeGreaterThanOrEqual(24);
      expect(Math.max(...notes), id).toBeLessThanOrEqual(110);
      expect(def.steps % 16, id).toBe(0);
      if (id !== 'alien' && id !== 'calm') expect(hits, id).toBeGreaterThan(0); // 북 없는 곡 둘
    }
  });
});

describe('음악 선택 검사·적용 범위', () => {
  it('모르는 값은 기본값으로, 검사는 오류를 알려 준다', () => {
    expect(cleanBgm(undefined)).toEqual(DEFAULT_BGM);
    expect(cleanBgm({ title: 'calm', home: 'zzz', lobby: 'none' })).toEqual({ ...DEFAULT_BGM, title: 'calm', lobby: 'none' });
    expect(validateBgm({ title: 'zzz' })).toHaveLength(1);
    expect(validateBgm({ title: 'none', home: 'alien' })).toEqual([]);
    expect(BGM_PAGES.map((p) => p.id)).toEqual(['title', 'home', 'lobby']);
  });
  it('기본 데이터는 검사를 통과하고, 잘못된 곡은 데이터 검사가 잡는다', () => {
    expect(validateData(DATA)).toEqual([]);
    const bad = { ...DATA, match: { ...DATA.match, audio: { bgm: { title: 'nope' } } } };
    expect(validateData(bad).some((e) => e.includes('match.audio.bgm.title'))).toBe(true);
  });
  it('배경음악 선택은 재배포 없이 바로(live) — 화면은 /api/status 로 받는다', () => {
    expect(scopeOf('match', ['audio', 'bgm', 'title'])).toBe('live');
    expect(scopeOf('match', ['map', 'size'])).toBe('deploy');
  });
});
