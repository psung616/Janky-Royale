import { describe, expect, it } from 'vitest';
import { HeldMsgs } from '../../src/client/held_msgs.ts';
import type { ServerMsg } from '../../src/core/protocol.ts';

/** 준비 화면 동안 온 소식 (RC-161 검증 지적) */
const snap = (ev: unknown[]) => ({ t: 'snap', ev }) as unknown as ServerMsg;

describe('준비 화면 동안 온 소식', () => {
  it('경기 소식은 온 순서대로 모으고, 대기실·알림은 바로 처리하게 둔다', () => {
    const h = new HeldMsgs();
    expect(h.take({ t: 'notice', message: '안녕' })).toBe(false);
    expect(h.take(snap([]))).toBe(true);
    expect(h.take({ t: 'end' } as unknown as ServerMsg)).toBe(true);
    expect(h.drain().map((m) => m.t)).toEqual(['snap', 'end']);
    expect(h.drain()).toEqual([]);
  });
  it('한 번만 오는 상태 사건은 남기고, 지나간 소리·연출은 뺀다', () => {
    const h = new HeldMsgs();
    h.take(snap([{ e: 'shot' }, { e: 'helmet', id: 1, on: true }, { e: 'itemDel', id: 3 }, { e: 'jump' }, { e: 'barrelBoom' }, { e: 'vehBoom' }, { e: 'ufo' }]));
    const m = h.drain()[0] as Extract<ServerMsg, { t: 'snap' }>;
    expect(m.ev.map((e) => e.e)).toEqual(['helmet', 'itemDel', 'barrelBoom', 'vehBoom', 'ufo']);
  });
});
