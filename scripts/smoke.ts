// 서버 연기 테스트: 접속 → 준비 → 강하 → 착지 → 점프까지 스냅숏 수신 확인. node scripts/smoke.ts [포트]
import WebSocket from 'ws';

const port = Number(process.argv[2] ?? 8787);
const ws = new WebSocket(`ws://localhost:${port}/ws`);
const LIFE = ['plane', 'air', 'ground', 'dead'];
let seq = 0;
let snaps = 0;
let me: number | null = null;
let lastLife = -1;
let jumpAt = -1;
let groundAlt = 0;
let topAlt = -1;
const t0 = Date.now();
const elapsed = () => ((Date.now() - t0) / 1000).toFixed(1);

ws.on('open', () => {
  ws.send(JSON.stringify({ t: 'hello', v: 12, name: '테스터', client: { kind: 'web', device: 'pc' } }));
  ws.send(JSON.stringify({ t: 'ready', ready: true }));
});
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw));
  if (msg.t === 'start') {
    me = msg.you;
    console.log(`${elapsed()}s start: 나=${me}, 인원=${msg.roster.length}, 아이템=${msg.items.length}`);
    setInterval(() => {
      seq++;
      const jump = seq === 60 || seq === jumpAt;
      ws.send(JSON.stringify({ t: 'input', seq, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false, ...(jump ? { act: ['jump'] } : {}) }));
    }, 1000 / 30);
  } else if (msg.t === 'snap') {
    snaps++;
    const i = (msg.p as number[]).indexOf(me!);
    const life = msg.p[i + 6] as number;
    if (life !== lastLife) {
      console.log(`${elapsed()}s life=${LIFE[life]} alt=${msg.p[i + 3]} ack=${msg.me?.ack} 생존=${msg.alive}`);
      lastLife = life;
    }
    const alt = msg.p[i + 3] as number;
    if (life === 2 && jumpAt < 0) {
      // 착지 → 잠시 뒤 땅에서 점프
      groundAlt = alt;
      jumpAt = seq + 10;
    } else if (life === 2 && seq > jumpAt) {
      topAlt = Math.max(topAlt, alt);
      if (seq > jumpAt + 45) {
        const h = topAlt - groundAlt;
        console.log(`점프 높이 ${h.toFixed(2)}m · 스냅숏 ${snaps}개, 마지막 크기 ${String(raw).length}바이트`);
        process.exit(h > 0.5 ? 0 : 1);
      }
    }
  } else if (msg.t === 'error') {
    console.log('error', msg.message);
    process.exit(1);
  }
});
setTimeout(() => {
  console.log('TIMEOUT');
  process.exit(1);
}, 90000);
