/**
 * FPS 표시 (RC-027, 디버그): FPS(0.5초 평균)·프레임 시간·드로우콜·삼각형 수.
 * 설정의 'FPS 표시' 또는 주소의 ?fps 로 켠다. 8단계 성능 측정에도 쓴다.
 */
import type * as THREE from 'three';

export class PerfOverlay {
  private el: HTMLElement | null = null;
  private frames = 0;
  private acc = 0;
  private worst = 0;
  private on = false;
  /** 서버가 잰 왕복 지연(ms, RC-059) — main 이 ping 을 받을 때 넣는다 */
  ping = 0;
  /** 스냅숏 도착 간격 최대(ms, RC-078) — 정상은 약 66ms, 크면 서버·네트워크가 밀림 */
  private gapMax = 0;
  /** 지금 화면 보간 시간(ms, RC-079) */
  interpMs = 0;

  snapGap(ms: number): void {
    if (ms > this.gapMax) this.gapMax = ms;
  }

  setVisible(v: boolean): void {
    this.on = v;
    if (v && !this.el) {
      this.el = document.createElement('div');
      this.el.id = 'perf';
      this.el.textContent = 'FPS …';
      document.body.appendChild(this.el);
    }
    if (this.el) this.el.hidden = !v;
  }

  /** 매 프레임 렌더 뒤에 부른다 (dt = 지난 프레임 간격, 초) */
  frame(dt: number, info: THREE.WebGLInfo): void {
    if (!this.on || !this.el) return;
    // 화면 전환이 body 를 다시 그리면 떨어져 나간다 → 다시 붙인다
    if (!this.el.isConnected) document.body.appendChild(this.el);
    this.frames++;
    this.acc += dt;
    this.worst = Math.max(this.worst, dt);
    if (this.acc < 0.5) return;
    const fps = this.frames / this.acc;
    const ms = (this.acc / this.frames) * 1000;
    this.el.textContent = `${fps.toFixed(0)} FPS · ${ms.toFixed(1)}ms (최대 ${(this.worst * 1000).toFixed(0)}) · 드로우 ${info.render.calls} · 삼각형 ${(info.render.triangles / 1000).toFixed(0)}k${this.ping ? ` · 핑 ${this.ping}ms` : ''}${this.gapMax ? ` · 수신 간격 최대 ${this.gapMax.toFixed(0)}ms` : ''}${this.interpMs ? ` · 보간 ${this.interpMs.toFixed(0)}ms` : ''}`;
    this.gapMax = 0;
    this.frames = 0;
    this.acc = 0;
    this.worst = 0;
  }
}
