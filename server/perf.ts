/**
 * 서버 성능 계측 (RC-078, 성능 점검): 10초 창마다 CPU 사용률·이벤트 루프 지연·경기 틱 시간·스냅숏 크기.
 * /api/status 의 perf 로 내보낸다 (숫자만 — 개인 정보 없음). Render 무료(약 0.1 CPU)에서 서버가 밀리는지 보려고.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';

export interface PerfWindow {
  /** 창 길이(초) */
  sec: number;
  /** CPU 사용률 (코어 하나 = 100) */
  cpu: number;
  /** 이벤트 루프 지연 p99·최대 (ms) — 크면 틱·메시지가 늦게 처리됨 */
  loopP99: number;
  loopMax: number;
  /** 경기 틱 (모든 방 합): 초당 횟수, 평균·최대 ms */
  ticksPerSec: number;
  tickAvg: number;
  tickMax: number;
  /** 갱신 간격이 0.25초를 넘어 경기 시간이 잘려 나간 횟수 (서버가 따라가지 못함) */
  stalls: number;
  /** 스냅숏 한 개 평균 크기(KB, 압축 전)·초당 보낸 양(KB) */
  snapKB: number;
  sentKBps: number;
}

const WINDOW_MS = 10_000;

class PerfMonitor {
  private loop = monitorEventLoopDelay({ resolution: 10 });
  private cpu0 = process.cpuUsage();
  private t0 = performance.now();
  private ticks = 0;
  private tickSum = 0;
  private tickMaxMs = 0;
  private stallN = 0;
  private snaps = 0;
  private snapBytes = 0;
  private sentBytes = 0;
  last: PerfWindow | null = null;

  constructor() {
    this.loop.enable();
    setInterval(() => this.roll(), WINDOW_MS).unref();
  }

  tick(ms: number): void {
    this.ticks++;
    this.tickSum += ms;
    if (ms > this.tickMaxMs) this.tickMaxMs = ms;
  }

  stall(): void {
    this.stallN++;
  }

  sent(bytes: number, snap: boolean): void {
    this.sentBytes += bytes;
    if (snap) {
      this.snaps++;
      this.snapBytes += bytes;
    }
  }

  private roll(): void {
    const now = performance.now();
    const sec = (now - this.t0) / 1000;
    const c = process.cpuUsage(this.cpu0);
    const r = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
    this.last = {
      sec: r(sec, 0),
      cpu: r(((c.user + c.system) / 1000 / (now - this.t0)) * 100),
      loopP99: r(this.loop.percentile(99) / 1e6),
      loopMax: r(this.loop.max / 1e6),
      ticksPerSec: r(this.ticks / sec),
      tickAvg: r(this.ticks ? this.tickSum / this.ticks : 0, 2),
      tickMax: r(this.tickMaxMs),
      stalls: this.stallN,
      snapKB: r(this.snaps ? this.snapBytes / this.snaps / 1024 : 0),
      sentKBps: r(this.sentBytes / 1024 / sec),
    };
    this.loop.reset();
    this.cpu0 = process.cpuUsage();
    this.t0 = now;
    this.ticks = this.tickSum = this.tickMaxMs = this.stallN = this.snaps = this.snapBytes = this.sentBytes = 0;
  }
}

export const perf = new PerfMonitor();
