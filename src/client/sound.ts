/**
 * 효과음: 음원 파일 없이 WebAudio 로 합성한다 (오리지널, 라이선스 문제 없음 — D-005).
 * RC-031: 무기별 총소리(높낮이 조금씩 흔듦), 땅 종류별 발소리, 좌우 방향(스테레오), 멀수록 작고 둔하고 늦게(소리 속도),
 * 동시에 나는 소리 최대 MAX_VOICES, 전체·효과음 음량(설정).
 * RC-034: 계속 나는 소리(setLoop) — 수송기 엔진 '웅–'(프로펠러 맥놀이), 낙하 바람 '쉬–'. 효과음 음량을 따른다.
 */
export type Sfx =
  | 'shot-pistol' | 'shot-smg' | 'shot-rifle' | 'shot-shotgun' | 'shot-sniper'
  | 'hit' | 'hit-head' | 'hurt' | 'kill' | 'pickup' | 'reload' | 'jump' | 'land' | 'warn' | 'win' | 'click' | 'heal'
  | 'swing' | 'punch' | 'clang' | 'shell' | 'dry' | 'chute' | 'step-grass' | 'step-sand' | 'step-hard'
  | 'hover'
  /** 병맛 장비 (RC-064): 뿅망치 · 애원 · 탄 걸림 철컥 · 순간이동 */
  | 'boing' | 'plead' | 'jam' | 'teleport'
  /** 병맛 방어구 (RC-065): 냄비 땡 · 고깔 빰빠레 · 엄살 아야 · 뽁뽁이 · 찢어짐 */
  | 'ding' | 'party' | 'ouch' | 'pop' | 'tear'
  /** 병맛 장비 F 단계 (RC-070): 꽝 · 희귀 반짝 · 폭죽 펑 · 가방에서 버림 */
  | 'dud' | 'rare' | 'firework' | 'drop'
  /** UFO 보급상자 (RC-072): 빛줄기 '위잉' · 착지 '쿵' · 열림 '칙' */
  | 'beam' | 'thud' | 'hiss'
  /** 병맛 차량 (RC-085): 폭발 '콰광' · 벽에 박음 '쾅–철컹' · 타고 내림 '덜컥' */
  | 'boom' | 'crash' | 'mount';

/** 듣는 위치 기준 소리 자리: 거리(m)·좌우(−1 왼쪽 ~ 1 오른쪽) */
export interface SoundPos {
  dist: number;
  pan: number;
  /** 언덕·산에 가려짐 (지형 — RC-083): 작고 먹먹하게 */
  muffled?: boolean;
}

/** 계속 나는 소리 이름 */
export type LoopName = 'engine' | 'wind' | 'ufo' | 'cart' | 'rocket';

interface Loop {
  gain: GainNode;
  filter: BiquadFilterNode;
  pan: StereoPannerNode | null;
  /** 카트: 끊는 빠르기 */
  rate?: OscillatorNode;
}

/** 동시에 나는 소리 최대 개수 (100명 경기에서 노드가 넘치지 않게) */
const MAX_VOICES = 24;
/** 소리 속도(m/s) — 먼 총소리가 늦게 들린다 */
const SOUND_SPEED = 340;
/** 지형에 가려진 소리: 음량 배율·높은 소리 자르는 주파수 */
const MUFFLE_GAIN = 0.55;
const MUFFLE_HZ = 500;

/** 거리 → 음량 배율 (멀면 0 에 가깝다) */
export function distGain(dist: number): number {
  return 1 / (1 + dist * dist * 0.004);
}

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  /** 배경음악 버스 (RC-051, music.ts 가 여기에 연결) */
  private musicBus: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private voices = 0;
  private readonly loops = new Map<LoopName, Loop>();
  /** 전체 음량 (?mute 이면 0) */
  volume = 0.5;
  /** 효과음 음량 */
  sfxVolume = 1;
  /** 배경음악 음량 */
  musicVolume = 0.6;
  private readonly unlockListeners = new Set<() => void>();

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.sfxBus = this.ctx.createGain();
    this.sfxBus.connect(this.master);
    this.musicBus = this.ctx.createGain();
    this.musicBus.connect(this.master);
    this.applyVolume();
    const len = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    for (const fn of this.unlockListeners) fn();
    this.unlockListeners.clear();
  }

  /** 음량 바꾸기 (설정에서) */
  setVolume(master: number, sfx: number, music = this.musicVolume): void {
    this.volume = master;
    this.sfxVolume = sfx;
    this.musicVolume = music;
    this.applyVolume();
  }

  /** 소리가 켜질 수 있게 된 뒤(첫 클릭·키)의 오디오 장치와 배경음악 출력. 그 전엔 null */
  musicOut(): { ctx: AudioContext; out: AudioNode } | null {
    return this.ctx && this.musicBus ? { ctx: this.ctx, out: this.musicBus } : null;
  }

  /** 소리가 켜지는 순간 한 번 알림 (배경음악이 기다렸다가 시작) */
  onUnlock(fn: () => void): void {
    if (this.ctx) fn();
    else this.unlockListeners.add(fn);
  }

  private applyVolume(): void {
    if (this.master) this.master.gain.value = this.volume;
    if (this.sfxBus) this.sfxBus.gain.value = this.sfxVolume;
    if (this.musicBus) this.musicBus.gain.value = this.musicVolume;
  }

  /**
   * 계속 나는 소리의 크기 0~1 (0 이면 조용히). 처음 부를 때 만든다. pan: 좌우 −1~1
   * engine: 낮은 톱니파 두 개 + 웅웅거리는 맥놀이(초당 14번) + 낮은 잡음, 클수록 밝게
   * wind: 잡음을 대역 필터로 — 클수록 높고 세게
   */
  setLoop(name: LoopName, level: number, pan = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxBus || !this.noise) return;
    let lp = this.loops.get(name);
    if (!lp) {
      if (level <= 0) return;
      lp = this.makeLoop(ctx, name);
      this.loops.set(name, lp);
    }
    const v = Math.max(0, Math.min(1, level));
    const t = ctx.currentTime;
    lp.gain.gain.setTargetAtTime(v * (name === 'engine' ? 0.32 : name === 'ufo' ? 0.3 : name === 'cart' ? 0.42 : name === 'rocket' ? 0.5 : 0.38), t, 0.12);
    lp.filter.frequency.setTargetAtTime(name === 'engine' ? 260 + v * 900 : name === 'ufo' ? 300 + v * 700 : name === 'cart' ? 1400 + v * 1800 : name === 'rocket' ? 500 + v * 2200 : 450 + v * 1100, t, 0.15);
    if (lp.rate) lp.rate.frequency.setTargetAtTime(6 + v * 22, t, 0.15);
    if (lp.pan) lp.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), t, 0.1);
  }

  private makeLoop(ctx: AudioContext, name: LoopName): Loop {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    filter.connect(gain);
    if (pan) {
      gain.connect(pan);
      pan.connect(this.sfxBus!);
    } else gain.connect(this.sfxBus!);
    const noise = ctx.createBufferSource();
    noise.buffer = this.noise;
    noise.loop = true;
    if (name === 'engine') {
      filter.type = 'lowpass';
      // 프로펠러 맥놀이: 소리 크기를 초당 14번 출렁이게
      const beat = ctx.createGain();
      beat.gain.value = 0.75;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 14;
      const depth = ctx.createGain();
      depth.gain.value = 0.25;
      lfo.connect(depth).connect(beat.gain);
      beat.connect(filter);
      for (const f of [46, 49.5]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        const og = ctx.createGain();
        og.gain.value = 0.5;
        o.connect(og).connect(beat);
        o.start();
      }
      const ng = ctx.createGain();
      ng.gain.value = 0.35;
      noise.connect(ng).connect(beat);
      lfo.start();
    } else if (name === 'ufo') {
      // UFO 웅웅: 낮은 사인 두 개가 천천히 맥놀이 + 위아래로 흔들리는 높낮이
      filter.type = 'lowpass';
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.7;
      const depth = ctx.createGain();
      depth.gain.value = 18;
      lfo.connect(depth);
      for (const f of [92, 95]) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f;
        depth.connect(o.frequency);
        const og = ctx.createGain();
        og.gain.value = 0.5;
        o.connect(og).connect(filter);
        o.start();
      }
      lfo.start();
    } else if (name === 'rocket') {
      // 로켓 분사 '쉬이이익—': 낮은 잡음 굉음 + 타닥거림(잡음을 불규칙하게 출렁) + 낮은 톱니파 웅
      filter.type = 'lowpass';
      filter.Q.value = 0.9;
      const crackle = ctx.createGain();
      crackle.gain.value = 0.7;
      const lfo = ctx.createOscillator();
      lfo.type = 'sawtooth';
      lfo.frequency.value = 23;
      const depth = ctx.createGain();
      depth.gain.value = 0.3;
      lfo.connect(depth).connect(crackle.gain);
      noise.connect(crackle).connect(filter);
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = 58;
      const og = ctx.createGain();
      og.gain.value = 0.18;
      o.connect(og).connect(filter);
      o.start();
      lfo.start();
    } else if (name === 'cart') {
      // 카트 바퀴 '드르르륵': 높은 잡음을 빠르게 끊어(속도에 따라 초당 6~28번) + 철망 떨리는 '찰랑'
      filter.type = 'bandpass';
      filter.Q.value = 1.4;
      const chop = ctx.createGain();
      chop.gain.value = 0.5;
      const lfo = ctx.createOscillator();
      lfo.type = 'square';
      lfo.frequency.value = 10;
      const depth = ctx.createGain();
      depth.gain.value = 0.5;
      lfo.connect(depth).connect(chop.gain);
      noise.connect(chop).connect(filter);
      const ring = ctx.createOscillator();
      ring.type = 'triangle';
      ring.frequency.value = 2900;
      const rg = ctx.createGain();
      rg.gain.value = 0.04;
      ring.connect(rg).connect(chop);
      ring.start();
      lfo.start();
      noise.start();
      return { gain, filter, pan, rate: lfo };
    } else {
      filter.type = 'bandpass';
      filter.Q.value = 0.6;
      noise.connect(filter);
    }
    noise.start();
    return { gain, filter, pan };
  }

  /** at: 숫자면 거리(m), 객체면 거리 + 좌우. 멀면 생략 */
  /** gain: 추가 음량 배율 (앉아 걷는 발소리 등, RC-054) */
  play(sfx: Sfx, at: number | SoundPos = 0, gain = 1): void {
    const ctx = this.ctx;
    const bus = this.sfxBus;
    if (!ctx || !bus || !this.noise || this.volume <= 0) return;
    const dist = typeof at === 'number' ? at : at.dist;
    const pan = typeof at === 'number' ? 0 : at.pan;
    const muffled = typeof at !== 'number' && at.muffled === true;
    const vol = distGain(dist) * gain * (muffled ? MUFFLE_GAIN : 1);
    if (vol < 0.03) return;
    if (this.voices >= MAX_VOICES) return;
    this.voices++;
    const isShot = sfx.startsWith('shot-');
    // 멀리서 쏜 총은 소리 속도만큼 늦게 (최대 0.6초)
    const t = ctx.currentTime + (isShot ? Math.min(0.6, dist / SOUND_SPEED) : 0);
    // 출력: 음량 → (멀면 높은 소리를 깎는 필터) → 좌우 → 효과음 버스
    const out = ctx.createGain();
    let tail: AudioNode = out;
    if (dist > 25 || muffled) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = Math.min(muffled ? MUFFLE_HZ : Infinity, Math.max(700, 16000 / (1 + dist / 40)));
      tail.connect(lp);
      tail = lp;
    }
    if (pan !== 0 && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      tail.connect(p);
      tail = p;
    }
    tail.connect(bus);
    // 같은 소리도 높낮이를 조금씩 흔든다 (반복감 줄이기)
    const pitch = 1 + (Math.random() - 0.5) * 0.12;
    let longest = 0.1;

    const burst = (freq: number, q: number, dur: number, gain: number, delay = 0) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = freq * pitch;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain * vol, t + delay);
      g.gain.exponentialRampToValueAtTime(0.001, t + delay + dur);
      src.connect(f).connect(g).connect(out);
      src.start(t + delay, Math.random() * 0.5, dur);
      longest = Math.max(longest, delay + dur);
    };
    const tone = (type: OscillatorType, f0: number, f1: number, dur: number, gain: number, delay = 0) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f0 * pitch, t + delay);
      o.frequency.exponentialRampToValueAtTime(Math.max(f1 * pitch, 1), t + delay + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + delay);
      g.gain.linearRampToValueAtTime(gain * vol, t + delay + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + delay + dur);
      o.connect(g).connect(out);
      o.start(t + delay);
      o.stop(t + delay + dur + 0.02);
      longest = Math.max(longest, delay + dur);
    };

    switch (sfx) {
      // 총: 짧은 폭발음(잡음) + 낮은 '쿵'(파형). 무기마다 높이·길이·꼬리가 다르다
      case 'shot-pistol': burst(2000, 0.9, 0.08, 0.85); tone('square', 260, 70, 0.05, 0.22); break;
      case 'shot-smg': burst(2600, 1.1, 0.06, 0.7); tone('square', 320, 110, 0.035, 0.18); break;
      case 'shot-rifle': burst(1300, 0.7, 0.13, 1.0); tone('square', 170, 45, 0.09, 0.32); burst(500, 0.6, 0.25, 0.25, 0.04); break;
      case 'shot-shotgun': burst(650, 0.5, 0.32, 1.3); tone('sawtooth', 115, 28, 0.2, 0.42); break;
      case 'shot-sniper': burst(900, 0.6, 0.5, 1.4); tone('square', 300, 30, 0.35, 0.4); burst(300, 0.5, 0.9, 0.3, 0.08); break;
      case 'hit': tone('triangle', 1400, 900, 0.07, 0.35); break;
      case 'hit-head': tone('triangle', 2100, 1500, 0.06, 0.38); tone('sine', 3200, 2600, 0.08, 0.18, 0.03); break;
      case 'hurt': tone('sawtooth', 200, 80, 0.18, 0.4); burst(400, 1, 0.12, 0.5); break;
      case 'kill': tone('square', 660, 660, 0.08, 0.25); tone('square', 990, 990, 0.14, 0.25, 0.08); break;
      case 'pickup': tone('triangle', 500, 900, 0.08, 0.3); break;
      case 'reload': tone('square', 300, 280, 0.04, 0.2); burst(3000, 3, 0.05, 0.25, 0.06); tone('square', 420, 400, 0.04, 0.2, 0.18); break;
      case 'heal': tone('sine', 400, 800, 0.4, 0.25); break;
      case 'jump': burst(500, 0.3, 1.2, 0.5); break;
      case 'land': burst(200, 0.6, 0.2, 0.7); break;
      case 'warn': tone('square', 880, 880, 0.12, 0.25); tone('square', 660, 660, 0.12, 0.25, 0.18); break;
      case 'win': [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, f, 0.25, 0.3, i * 0.14)); break;
      case 'click': tone('square', 700, 700, 0.03, 0.15); break;
      // 버튼에 마우스를 올릴 때 아주 짧은 '틱' (RC-051, 터치 기기는 안 냄)
      case 'hover': tone('triangle', 2400, 2200, 0.018, 0.05); break;
      case 'swing': burst(1400, 0.4, 0.18, 0.5); break;
      case 'punch': burst(250, 0.8, 0.12, 1.0); tone('sine', 140, 60, 0.1, 0.5); break;
      case 'clang': burst(2400, 4, 0.25, 0.6); tone('triangle', 900, 700, 0.2, 0.25); break;
      // 탄피가 바닥에 떨어지는 '팅팅'
      case 'shell': tone('triangle', 5200, 4800, 0.04, 0.06, 0.28); tone('triangle', 4700, 4400, 0.03, 0.04, 0.4); break;
      // 빈 탄창 '딸깍'
      case 'dry': burst(4000, 6, 0.03, 0.4); tone('square', 1200, 900, 0.02, 0.12); break;
      case 'boing': tone('sine', 300, 900, 0.12, 0.35); tone('sine', 900, 500, 0.15, 0.25, 0.1); break;
      case 'plead': tone('triangle', 700, 520, 0.16, 0.22); tone('triangle', 640, 460, 0.2, 0.2, 0.18); break;
      case 'jam': burst(3500, 5, 0.04, 0.45); tone('square', 520, 380, 0.05, 0.25, 0.02); burst(2500, 4, 0.05, 0.35, 0.22); break;
      case 'ding': tone('triangle', 1800, 1750, 0.6, 0.4); tone('sine', 3600, 3500, 0.4, 0.15); break;
      case 'party': [392, 523, 659, 784].forEach((f, i) => tone('square', f, f, 0.1, 0.18, i * 0.08)); break;
      case 'ouch': tone('triangle', 900, 500, 0.18, 0.3); tone('triangle', 700, 380, 0.2, 0.25, 0.12); break;
      case 'pop': burst(2500, 3, 0.04, 0.6); tone('sine', 1200, 300, 0.05, 0.3); break;
      case 'tear': burst(1800, 1.2, 0.35, 0.6); burst(3500, 2, 0.2, 0.3, 0.1); break;
      case 'teleport': tone('sine', 400, 1600, 0.35, 0.3); tone('sine', 800, 2400, 0.3, 0.15, 0.08); break;
      // 꽝: 내려가는 '뿌우–' 두 번 · 희귀: 올라가는 반짝 · 폭죽: 터짐 + 지글 · 버림: 툭
      case 'dud': tone('sawtooth', 330, 160, 0.35, 0.3); tone('sawtooth', 260, 110, 0.5, 0.3, 0.32); break;
      case 'rare': [1047, 1319, 1568, 2093].forEach((f, i) => tone('sine', f, f * 1.01, 0.18, 0.18, i * 0.06)); break;
      case 'firework': burst(900, 0.8, 0.25, 0.9); burst(4000, 2, 0.4, 0.25, 0.08); break;
      case 'drop': burst(500, 0.8, 0.08, 0.5); break;
      case 'beam': tone('sine', 200, 900, 1.2, 0.3); tone('triangle', 400, 1800, 1.2, 0.12, 0.1); break;
      case 'thud': tone('sine', 120, 40, 0.4, 0.7); burst(300, 0.6, 0.3, 0.5); break;
      case 'hiss': burst(5000, 0.8, 0.6, 0.35); break;
      case 'boom': tone('sine', 90, 30, 0.9, 1); burst(600, 0.5, 1.1, 1); burst(2500, 1, 0.5, 0.5, 0.05); break;
      case 'crash': burst(400, 0.7, 0.25, 0.9); burst(2600, 3, 0.35, 0.5, 0.03); tone('triangle', 700, 520, 0.25, 0.2, 0.02); break;
      case 'mount': burst(1800, 3, 0.08, 0.45); tone('square', 300, 220, 0.05, 0.15, 0.03); break;
      // 낙하산 펴는 '펄럭'
      case 'chute': burst(700, 0.4, 0.5, 0.7); burst(300, 0.5, 0.35, 0.5, 0.1); break;
      // 발소리: 풀(부드러운 바스락) · 모래(서걱) · 단단한 바닥(톡)
      case 'step-grass': burst(1800, 0.6, 0.09, 0.22); break;
      case 'step-sand': burst(3200, 0.8, 0.12, 0.2); burst(900, 0.6, 0.06, 0.12); break;
      case 'step-hard': burst(900, 1.6, 0.05, 0.3); tone('sine', 180, 120, 0.04, 0.12); break;
    }
    setTimeout(() => this.voices--, (t - ctx.currentTime + longest) * 1000 + 50);
  }
}
