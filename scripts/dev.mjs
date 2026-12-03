// 개발용: 게임 서버(node)와 Vite 개발 서버를 함께 띄운다. Ctrl+C 로 둘 다 종료.
import { spawn } from 'node:child_process';

const procs = [
  spawn(process.execPath, ['--watch', 'server/index.ts'], { stdio: 'inherit' }),
  spawn('npx vite', { stdio: 'inherit', shell: true }),
];
const stop = () => {
  for (const p of procs) p.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => code && stop());
