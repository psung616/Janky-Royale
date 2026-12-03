// 서버 연기 테스트: 접속 → 바로 시작 → 강하 → 착지까지 스냅숏 수신 확인. node scripts/smoke.ts [포트]
import WebSocket from 'ws';

const port = Number(process.argv[2] ?? 8787);
const ws = new WebSocket(`ws://localhost:${port}/ws`);
const LIFE = ['plane', 'air', 'ground', 'dead'];
let seq = 0;
let snaps = 0;
let me: number | null = null;
let lastLife = -1;
const t0 = Date.now();
const elapsed = () => ((Date.now() - t0) / 1000).toFixed(1);

ws.on('open', () => {
  ws.send(JSON.stringify({ t: 'hello', v: 1, name: '테스터' }));
  ws.send(JSON.stringify({ t: 'start' }));
});
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw));
  if (msg.t === 'start') {
    me = msg.you;
    console.log(`${elapsed()}s start: 나=${me}, 인원=${msg.roster.length}, 아이템=${msg.items.length}`);
    setInterval(() => {
      seq++;
      ws.send(JSON.stringify({ t: 'input', seq, mx: 0, mz: 0, yaw: 0, fire: false, sprint: false, ...(seq === 60 ? { act: ['jump'] } : {}) }));
    }, 1000 / 30);
  } else if (msg.t === 'snap') {
    snaps++;
    const i = (msg.p as number[]).indexOf(me!);
    const life = msg.p[i + 6] as number;
    if (life !== lastLife) {
      console.log(`${elapsed()}s life=${LIFE[life]} alt=${msg.p[i + 3]} ack=${msg.me?.ack} 생존=${msg.alive}`);
      lastLife = life;
    }
    if (life === 2) {
      console.log(`OK: 스냅숏 ${snaps}개, 마지막 크기 ${String(raw).length}바이트`);
      process.exit(0);
    }
  } else if (msg.t === 'error') {
    console.log('error', msg.message);
    process.exit(1);
  }
});
setTimeout(() => {
  console.log('TIMEOUT');
  process.exit(1);
}, 50000);
