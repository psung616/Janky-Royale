/**
 * 효과음: 음원 파일 없이 WebAudio 로 합성한다 (오리지널, 라이선스 문제 없음).
 * 거리에 따라 작아진다.
 */
export type Sfx = 'shot-light' | 'shot-heavy' | 'shot-shell' | 'shot-sniper' | 'hit' | 'hurt' | 'kill' | 'pickup' | 'reload' | 'jump' | 'land' | 'warn' | 'win' | 'click' | 'heal' | 'swing' | 'punch' | 'clang';

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  volume = 0.5;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
  }

  /** dist: 듣는 사람과의 거리(m). 멀면 생략 */
  play(sfx: Sfx, dist = 0): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || !this.noise) return;
    const vol = 1 / (1 + dist * dist * 0.004);
    if (vol < 0.03) return;
    const t = ctx.currentTime;
    const out = ctx.createGain();
    out.connect(master);

    const burst = (freq: number, q: number, dur: number, gain: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain * vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(f).connect(g).connect(out);
      src.start(t, Math.random() * 0.5, dur);
    };
    const tone = (type: OscillatorType, f0: number, f1: number, dur: number, gain: number, delay = 0) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f0, t + delay);
      o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + delay + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + delay);
      g.gain.linearRampToValueAtTime(gain * vol, t + delay + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + delay + dur);
      o.connect(g).connect(out);
      o.start(t + delay);
      o.stop(t + delay + dur + 0.02);
    };

    switch (sfx) {
      case 'shot-light': burst(1800, 0.8, 0.09, 0.9); tone('square', 220, 60, 0.06, 0.25); break;
      case 'shot-heavy': burst(1100, 0.7, 0.14, 1.1); tone('square', 160, 40, 0.1, 0.35); break;
      case 'shot-shell': burst(700, 0.5, 0.3, 1.3); tone('sawtooth', 120, 30, 0.18, 0.4); break;
      case 'shot-sniper': burst(900, 0.6, 0.5, 1.4); tone('square', 300, 30, 0.35, 0.4); break;
      case 'hit': tone('triangle', 1400, 900, 0.07, 0.35); break;
      case 'hurt': tone('sawtooth', 200, 80, 0.18, 0.4); burst(400, 1, 0.12, 0.5); break;
      case 'kill': tone('square', 660, 660, 0.08, 0.25); tone('square', 990, 990, 0.14, 0.25, 0.08); break;
      case 'pickup': tone('triangle', 500, 900, 0.08, 0.3); break;
      case 'reload': tone('square', 300, 280, 0.04, 0.2); tone('square', 420, 400, 0.04, 0.2, 0.12); break;
      case 'heal': tone('sine', 400, 800, 0.4, 0.25); break;
      case 'jump': burst(500, 0.3, 1.2, 0.5); break;
      case 'land': burst(200, 0.6, 0.2, 0.7); break;
      case 'warn': tone('square', 880, 880, 0.12, 0.25); tone('square', 660, 660, 0.12, 0.25, 0.18); break;
      case 'win': [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, f, 0.25, 0.3, i * 0.14)); break;
      case 'click': tone('square', 700, 700, 0.03, 0.15); break;
      case 'swing': burst(1400, 0.4, 0.18, 0.5); break;
      case 'punch': burst(250, 0.8, 0.12, 1.0); tone('sine', 140, 60, 0.1, 0.5); break;
      case 'clang': burst(2400, 4, 0.25, 0.6); tone('triangle', 900, 700, 0.2, 0.25); break;
    }
  }
}
