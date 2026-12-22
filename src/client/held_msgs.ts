/**
 * '전장 준비 중' 화면 동안 온 경기 소식 모아 두기 (RC-161): 이때는 경기 상태가 아직 없어 예전엔 버려졌다 —
 * 아이템·헬멧·가스통·차처럼 한 번만 오는 소식을 놓치면 끝까지 어긋난다. 경기를 만든 직후 온 순서대로 처리한다.
 */
import type { ServerMsg } from '../core/protocol.ts';

/** 경기 상태를 바꾸는 메시지 */
const HOLD: ReadonlySet<ServerMsg['t']> = new Set(['snap', 'roster', 'end', 'reward']);
/** 지나간 소리·짧은 연출뿐인 사건 — 늦게 한꺼번에 울리지 않게 뺀다 */
const MOMENTARY = new Set(['shot', 'melee', 'hit', 'jump', 'pickup', 'drop', 'reload', 'heal', 'gearFx', 'vehHit', 'barrelHit']);

export class HeldMsgs {
  private list: ServerMsg[] = [];

  clear(): void {
    this.list = [];
  }

  /** 모아 둘 메시지면 담고 true */
  take(msg: ServerMsg): boolean {
    if (!HOLD.has(msg.t)) return false;
    this.list.push(msg.t === 'snap' ? { ...msg, ev: msg.ev.filter((e) => !MOMENTARY.has(e.e)) } : msg);
    return true;
  }

  /** 꺼내면서 비운다 */
  drain(): ServerMsg[] {
    const l = this.list;
    this.list = [];
    return l;
  }
}
