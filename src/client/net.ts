/** WebSocket 연결. 개발 중엔 Vite 가 /ws 를 게임 서버로 넘겨 준다. */
import type { ClientMsg, ServerMsg } from '../core/protocol.ts';

export class Net {
  private ws: WebSocket | null = null;
  onMessage: (msg: ServerMsg) => void = () => {};
  onClose: () => void = () => {};

  connect(): Promise<void> {
    // 전에 연 연결은 닫는다 (방 코드가 틀려 다시 시도할 때 등 — 닫힘 알림은 띄우지 않게 먼저 뗀다, RC-067)
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.onmessage = null;
      this.ws.close();
    }
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    this.ws = ws;
    return new Promise((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('서버에 연결할 수 없습니다'));
      ws.onclose = () => this.onClose();
      ws.onmessage = (e) => this.onMessage(JSON.parse(String(e.data)) as ServerMsg);
    });
  }

  /** 일부러 끊기 (RC-102 — 나가기 버튼): 닫힘 알림('연결이 끊어졌습니다')을 띄우지 않는다 */
  close(): void {
    if (!this.ws) return;
    this.ws.onclose = null;
    this.ws.onmessage = null;
    this.ws.close();
    this.ws = null;
  }

  send(msg: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
}
