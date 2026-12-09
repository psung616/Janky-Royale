/**
 * 배경음악 (RC-051): 음원 파일 없이 WebAudio 로 합성하는 반복 음악 6곡 (D-005). 멜로디는 모두 새로 지은 것.
 * 어느 페이지에서 무엇을 틀지는 서버가 /api/status 로 알려 준다(어드민 '음악' 탭 → data/match.json audio.bgm).
 *
 * 구조: 곡 = 16분음표 칸(step) 단위의 악보 함수. `schedule(step, t, play)` 가 그 칸에서 낼 소리를 `play` 에 요청한다.
 * 실제 소리는 MusicPlayer 가 미리(0.25초) 예약해서 끊기지 않게 낸다. 악보 함수는 소리 장치 없이도 시험할 수 있다.
 */
import { MUSIC_TRACKS } from '../core/music_catalog.ts';

/** 악보가 요청하는 소리 */
export interface MusicVoice {
  kick(t: number, gain?: number): void;
  snare(t: number, gain?: number): void;
  hat(t: number, gain?: number, open?: boolean): void;
  /** midi 음 번호(60 = 가운데 도), 길이(초) */
  note(t: number, midi: number, dur: number, opt?: NoteOpt): void;
}

export interface NoteOpt {
  wave?: OscillatorType;
  gain?: number;
  /** 낮은 소리만 남기는 필터 (Hz) */
  cutoff?: number;
  attack?: number;
  release?: number;
  /** 두 번째 발진기를 살짝 틀어 두껍게 (센트) */
  detune?: number;
  /** 떨림 (Hz) */
  vibrato?: number;
  /** 시작 음에서 이 음으로 미끄러짐 (midi) */
  glideFrom?: number;
}

export interface TrackDef {
  bpm: number;
  /** 반복 길이 (16분음표 칸 수) */
  steps: number;
  schedule(step: number, t: number, v: MusicVoice, stepSec: number): void;
}

const _ = null;
type Seq = readonly (number | null)[];
/** 배열을 칸마다 반복해서 읽기 */
const at = (seq: Seq, i: number) => seq[i % seq.length] ?? null;

// ── 군악 행진: 큰북 1·3박, 스네어 2·4박 + 끝마디 굴림, 쿵짝 금관 베이스, 나팔 같은 세모파 멜로디 ──
const MARCH_ROOTS = [48, 48, 43, 48, 45, 41, 43, 48]; // 마디마다 (C C G C A F G C)
const MARCH_MELODY: Seq = [ // 8분음표, 8마디
  67, _, 72, _, 76, 76, 72, _, 79, _, 76, _, 72, _, _, _,
  74, _, 71, _, 67, 69, 71, _, 72, _, 76, _, 72, _, _, _,
  69, _, 72, _, 77, 77, 76, _, 74, _, 72, _, 69, _, _, _,
  71, _, 74, _, 79, 77, 74, _, 72, _, _, _, 72, _, _, _,
];
const march: TrackDef = {
  bpm: 112,
  steps: 128,
  schedule(s, t, v, d) {
    const bar = Math.floor(s / 16) % 8;
    const b = s % 16;
    if (b === 0 || b === 8) v.kick(t, 0.9);
    if (b === 4 || b === 12) v.snare(t, 0.55);
    if (bar % 2 === 1 && b >= 13) v.snare(t, 0.18 + (b - 13) * 0.06); // 마디 끝 굴림
    if (b % 2 === 1 && b !== 13 && b !== 15) v.snare(t, 0.07); // 잔 굴림
    const root = MARCH_ROOTS[bar]!;
    if (b === 0 || b === 8) v.note(t, root - 12, d * 3, { wave: 'sawtooth', gain: 0.28, cutoff: 520, release: 0.12 });
    if (b === 4 || b === 12) v.note(t, root - 5, d * 2.5, { wave: 'sawtooth', gain: 0.18, cutoff: 700, release: 0.1 });
    if (s % 2 === 0) {
      const m = at(MARCH_MELODY, s / 2);
      if (m !== null) v.note(t, m, d * 1.8, { wave: 'triangle', gain: 0.16, attack: 0.02, release: 0.12, vibrato: 5 });
    }
  },
};

// ── 긴장 신스: 4박 킥, 16분 하이햇(뒷박 강조), 8분 맥박 베이스, 단조 아르페지오 ──
const TENSION_ROOTS = [45, 45, 41, 43]; // A A F G
const TENSION_ARP = [0, 3, 7, 12, 7, 3, 10, 7];
const tension: TrackDef = {
  bpm: 128,
  steps: 64,
  schedule(s, t, v, d) {
    const bar = Math.floor(s / 16) % 4;
    const b = s % 16;
    if (b % 4 === 0) v.kick(t, 0.6);
    v.hat(t, b % 4 === 2 ? 0.16 : 0.06, b === 14);
    const root = TENSION_ROOTS[bar]!;
    if (b % 2 === 0) v.note(t, root - 12, d * 1.6, { wave: 'sawtooth', gain: 0.2, cutoff: 380 + 260 * Math.sin((s / 64) * Math.PI * 2) ** 2, release: 0.06 });
    if (b % 2 === 1 && bar !== 3) v.note(t, root + 12 + TENSION_ARP[(s >> 1) % TENSION_ARP.length]!, d * 0.9, { wave: 'square', gain: 0.05, cutoff: 2600, release: 0.05 });
    if (b === 0) v.note(t, root, d * 15, { wave: 'sawtooth', gain: 0.05, cutoff: 900, attack: 0.5, release: 0.6, detune: 9 });
  },
};

// ── 레트로 8비트: 네모파 멜로디, 세모파 베이스(근음·옥타브), 잡음 하이햇 ──
const RETRO_MELODY: Seq = [ // 16분음표, 4마디
  72, _, 76, _, 79, _, 76, 79, 84, _, 83, _, 79, _, _, _,
  74, _, 77, _, 81, _, 77, 81, 86, _, 84, _, 81, _, _, _,
  76, _, 79, 76, 72, _, 76, _, 79, _, 81, 79, 77, _, 74, _,
  72, _, 74, _, 76, _, 79, _, 72, _, _, _, _, _, 67, _,
];
const RETRO_ROOTS = [48, 50, 45, 43];
const retro: TrackDef = {
  bpm: 140,
  steps: 64,
  schedule(s, t, v, d) {
    const bar = Math.floor(s / 16) % 4;
    const b = s % 16;
    if (b === 0 || b === 8) v.kick(t, 0.45);
    if (b % 2 === 0) v.hat(t, 0.05);
    if (b === 4 || b === 12) v.snare(t, 0.22);
    if (b % 2 === 0) v.note(t, RETRO_ROOTS[bar]! + (b % 4 === 0 ? 0 : 12), d * 1.7, { wave: 'triangle', gain: 0.24, release: 0.04 });
    const m = at(RETRO_MELODY, s);
    if (m !== null) v.note(t, m, d * 1.6, { wave: 'square', gain: 0.07, release: 0.05 });
  },
};

// ── 병맛 서커스: 쿵(베이스)-짝(오르간 화음), 반음씩 미끄러지는 오르간 멜로디 (새로 지음) ──
const CIRCUS_ROOTS = [43, 48, 43, 48, 41, 48, 43, 43];
const CIRCUS_MELODY: Seq = [ // 8분음표, 4마디(16칸 = 2마디씩)
  79, 78, 79, 81, 79, 78, 77, 76, 74, 75, 76, _, 72, _, 67, _,
  79, 80, 81, 83, 84, 83, 82, 81, 79, _, 76, 77, 79, _, _, _,
];
const circus: TrackDef = {
  bpm: 160,
  steps: 128,
  schedule(s, t, v, d) {
    const bar = Math.floor(s / 16) % 8;
    const b = s % 16;
    const root = CIRCUS_ROOTS[bar]!;
    if (b === 0 || b === 8) {
      v.note(t, root - 12, d * 2.5, { wave: 'triangle', gain: 0.3, release: 0.08 });
      v.kick(t, 0.35);
    }
    if (b === 4 || b === 12) for (const iv of [4, 7, 12]) v.note(t, root + iv, d * 2, { wave: 'square', gain: 0.035, cutoff: 1800, release: 0.06 });
    if (s % 2 === 0) {
      const m = at(CIRCUS_MELODY, s / 2);
      if (m !== null) v.note(t, m, d * 1.7, { wave: 'square', gain: 0.06, cutoff: 3200, vibrato: 7, release: 0.06 });
    }
    if (bar === 7 && b === 14) v.note(t, 84, d * 2, { wave: 'sine', gain: 0.12, glideFrom: 96 }); // '뿅'
  },
};

// ── 외계 신호: 떨리는 패드 + 미끄러지는 삐용 신호음, 북 없음 ──
const ALIEN_CHORDS = [[57, 60, 64, 71], [53, 57, 60, 67], [55, 59, 62, 69], [52, 56, 59, 66]];
const ALIEN_BEEPS: Seq = [88, _, _, 91, _, _, _, _, 84, _, 86, _, _, _, 93, _];
const alien: TrackDef = {
  bpm: 90,
  steps: 64,
  schedule(s, t, v, d) {
    const bar = Math.floor(s / 16) % 4;
    const b = s % 16;
    if (b === 0) for (const n of ALIEN_CHORDS[bar]!) v.note(t, n - 12, d * 16, { wave: 'sine', gain: 0.06, attack: 1.2, release: 1.2, detune: 14, vibrato: 4 });
    const m = at(ALIEN_BEEPS, s + bar * 3);
    if (m !== null) v.note(t, m, d * 1.2, { wave: 'sine', gain: 0.05, glideFrom: m + (b % 3 === 0 ? 5 : -7), release: 0.2 });
    if (b === 8 && bar % 2 === 1) v.note(t, 40, d * 6, { wave: 'triangle', gain: 0.1, attack: 0.3, release: 0.8, vibrato: 2 });
  },
};

// ── 잔잔한 대기: 느린 7화음 패드, 퉁기는 아르페지오 ──
const CALM_CHORDS = [[48, 55, 59, 64], [45, 52, 55, 60], [41, 48, 52, 57], [43, 50, 53, 59]];
const calm: TrackDef = {
  bpm: 72,
  steps: 64,
  schedule(s, t, v, d) {
    const bar = Math.floor(s / 16) % 4;
    const b = s % 16;
    const ch = CALM_CHORDS[bar]!;
    if (b === 0) for (const n of ch) v.note(t, n, d * 16, { wave: 'triangle', gain: 0.045, attack: 0.9, release: 1.0, detune: 6 });
    if (b % 2 === 0) v.note(t, ch[(b / 2) % ch.length]! + 12, d * 3, { wave: 'sine', gain: 0.07, attack: 0.005, release: 0.5 });
  },
};

export const TRACKS: Readonly<Record<string, TrackDef>> = { march, tension, retro, circus, alien, calm };

/** 목록(music_catalog)과 합성 곡이 맞는지 — 테스트용 */
export const missingTracks = () => MUSIC_TRACKS.map((t) => t.id).filter((id) => !(id in TRACKS));

const midiHz = (m: number) => 440 * 2 ** ((m - 69) / 12);

interface Playing {
  id: string;
  gain: GainNode;
  timer: ReturnType<typeof setInterval>;
  step: number;
  next: number;
}

/** 실제로 소리를 내는 재생기. getOut 이 null 이면(소리가 아직 안 켜짐) 원하는 곡만 기억해 둔다 */
export class MusicPlayer {
  private playing: Playing | null = null;
  private wanted: string | null = null;
  private noise: AudioBuffer | null = null;

  private readonly getOut: () => { ctx: AudioContext; out: AudioNode } | null;

  constructor(getOut: () => { ctx: AudioContext; out: AudioNode } | null) {
    this.getOut = getOut;
  }

  /** 곡 바꾸기 (null·'none' = 조용히). 같은 곡이면 그대로 */
  play(id: string | null): void {
    const want = id && id !== 'none' && TRACKS[id] ? id : null;
    this.wanted = want;
    if (this.playing?.id === want) return;
    this.fadeOut();
    if (want) this.start(want);
  }

  /** 소리가 켜진 뒤 다시 시도 (첫 클릭 전엔 시작할 수 없음) */
  retry(): void {
    if (this.wanted && !this.playing) this.start(this.wanted);
  }

  get current(): string | null {
    return this.playing?.id ?? null;
  }

  private start(id: string): void {
    const o = this.getOut();
    if (!o) return;
    const { ctx, out } = o;
    const def = TRACKS[id]!;
    if (!this.noise) {
      this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const ch = this.noise.getChannelData(0);
      for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    }
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.8);
    gain.connect(out);
    const stepSec = 60 / def.bpm / 4;
    const p: Playing = { id, gain, step: 0, next: ctx.currentTime + 0.1, timer: setInterval(() => tick(), 50) };
    const voice = this.voice(ctx, gain);
    const tick = () => {
      // 0.3초 앞까지 예약 (창이 뒤로 가 타이머가 늦어지면 밀린 칸은 건너뜀)
      if (p.next < ctx.currentTime - 0.5) p.next = ctx.currentTime + 0.05;
      while (p.next < ctx.currentTime + 0.3) {
        def.schedule(p.step, p.next, voice, stepSec);
        p.step = (p.step + 1) % def.steps;
        p.next += stepSec;
      }
    };
    this.playing = p;
    tick();
  }

  private fadeOut(): void {
    const p = this.playing;
    if (!p) return;
    this.playing = null;
    clearInterval(p.timer);
    const ctx = p.gain.context;
    p.gain.gain.cancelScheduledValues(ctx.currentTime);
    p.gain.gain.setValueAtTime(p.gain.gain.value, ctx.currentTime);
    p.gain.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.8);
    setTimeout(() => p.gain.disconnect(), 1000);
  }

  private voice(ctx: BaseAudioContext, out: AudioNode): MusicVoice {
    const noiseHit = (t: number, gain: number, type: BiquadFilterType, freq: number, dur: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(f).connect(g).connect(out);
      src.start(t, Math.random() * 0.5, dur + 0.02);
    };
    return {
      kick(t, gain = 0.7) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.setValueAtTime(140, t);
        o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
        g.gain.setValueAtTime(gain * 0.9, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        o.connect(g).connect(out);
        o.start(t);
        o.stop(t + 0.25);
      },
      snare(t, gain = 0.4) {
        noiseHit(t, gain * 0.5, 'bandpass', 1800, 0.12);
      },
      hat(t, gain = 0.08, open = false) {
        noiseHit(t, gain * 0.6, 'highpass', 7000, open ? 0.18 : 0.04);
      },
      note(t, midi, dur, opt = {}) {
        const { wave = 'triangle', gain = 0.1, cutoff, attack = 0.01, release = 0.08, detune, vibrato, glideFrom } = opt;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(gain, t + attack);
        g.gain.setValueAtTime(gain, t + Math.max(attack, dur - release));
        g.gain.exponentialRampToValueAtTime(0.0005, t + dur + release);
        let tail: AudioNode = g;
        if (cutoff) {
          const f = ctx.createBiquadFilter();
          f.type = 'lowpass';
          f.frequency.value = cutoff;
          g.connect(f);
          tail = f;
        }
        tail.connect(out);
        const oscs = detune ? [-detune, detune] : [0];
        let lfo: OscillatorNode | null = null;
        let lfoGain: GainNode | null = null;
        if (vibrato) {
          lfo = ctx.createOscillator();
          lfo.frequency.value = vibrato;
          lfoGain = ctx.createGain();
          lfoGain.gain.value = midiHz(midi) * 0.006;
          lfo.connect(lfoGain);
          lfo.start(t);
          lfo.stop(t + dur + release + 0.05);
        }
        for (const dt of oscs) {
          const o = ctx.createOscillator();
          o.type = wave;
          o.detune.value = dt;
          if (glideFrom !== undefined) {
            o.frequency.setValueAtTime(midiHz(glideFrom), t);
            o.frequency.exponentialRampToValueAtTime(midiHz(midi), t + Math.min(0.15, dur * 0.6));
          } else o.frequency.setValueAtTime(midiHz(midi), t);
          if (lfoGain) lfoGain.connect(o.frequency);
          o.connect(g);
          o.start(t);
          o.stop(t + dur + release + 0.05);
        }
      },
    };
  }
}
