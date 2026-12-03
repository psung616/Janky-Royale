/** WebSocket 연결. 개발 중엔 Vite 가 /ws 를 게임 서버로 넘겨 준다. */
import type { ClientMsg, ServerMsg } from '../core/protocol.ts';

export class Net {
  private ws: WebSocket | null = null;
  onMessage: (msg: ServerMsg) => void = () => {};
  onClose: () => void = () => {};

  connect(): Promise<void> {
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

  send(msg: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
}
