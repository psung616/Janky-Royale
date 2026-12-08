/**
 * 게임 서버: WebSocket(/ws) + 빌드된 클라이언트(dist/) 정적 파일 제공.
 *   npm start           → http://localhost:8787 (먼저 npm run build)
 *   PORT=9000 npm start → 포트 변경 (Render 같은 호스팅은 PORT 를 넣어 준다)
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { WebSocketServer, type WebSocket } from 'ws';
import { Room } from './room.ts';
import { ConsoleMailer } from './auth/mailer.ts';
import { AuthService } from './auth/service.ts';
import { JsonAccountStore } from './auth/store.ts';
import { handleAuthRequest } from './auth/http.ts';
import { AdminAuth, adminCredentialsFromEnv } from './admin/auth.ts';
import { GitHubClient, githubConfigFromEnv } from './admin/github.ts';
import { handleAdminRequest } from './admin/http.ts';
import { AdminService } from './admin/service.ts';
import { SettingsStore } from './admin/settings.ts';
import { FILE_KEYS, SETTING_FILES, type Json, type SettingsFiles } from '../src/core/settings_scope.ts';

const PORT = Number(process.env.PORT ?? 8787);
const DIST = resolve(fileURLToPath(new URL('../dist', import.meta.url)));
/** 회원 계정 임시 저장 파일 (DB 를 붙이기 전까지). ACCOUNTS_FILE 로 바꿀 수 있다 */
const ACCOUNTS_FILE = process.env.ACCOUNTS_FILE ?? resolve(fileURLToPath(new URL('../.data/accounts.json', import.meta.url)));
const PRODUCTION = process.env.NODE_ENV === 'production';
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
/** 게임 설정(data/*.json). 어드민이 바꾸면 다음 경기부터 새 값 (RC-037) */
const settings = new SettingsStore(Object.fromEntries(FILE_KEYS.map((f) => [f, JSON.parse(readFileSync(join(ROOT, SETTING_FILES[f]), 'utf8')) as Json])) as SettingsFiles);
const mailer = new ConsoleMailer();
// 실제 메일 서비스가 없으니, 개발 중에는 인증번호를 화면에도 보여 준다. 배포(NODE_ENV=production)에서는 보이지 않는다
const auth = new AuthService(new JsonAccountStore(ACCOUNTS_FILE), mailer, { showDevCode: !PRODUCTION, economy: () => settings.current().economy });
/** 프록시가 조용한 연결을 끊지 않게, 그리고 죽은 연결을 치우려고 주기적으로 핑을 보낸다 */
const HEARTBEAT_MS = 25_000;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg']);

/** 정적 파일 캐시: 빌드 결과는 서버가 떠 있는 동안 바뀌지 않으므로 압축본을 메모리에 둔다 */
const cache = new Map<string, { raw: Buffer; gz: Buffer | null }>();

async function loadFile(file: string): Promise<{ raw: Buffer; gz: Buffer | null }> {
  const hit = cache.get(file);
  if (hit) return hit;
  const raw = await readFile(file);
  const entry = { raw, gz: COMPRESSIBLE.has(extname(file)) && raw.length > 1024 ? gzipSync(raw) : null };
  cache.set(file, entry);
  return entry;
}

async function serveStatic(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  if (urlPath === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    return;
  }
  // 어드민 화면은 별도 페이지 (dist/admin.html)
  let file = normalize(join(DIST, urlPath === '/admin' || urlPath === '/admin/' ? '/admin.html' : urlPath));
  if (file !== DIST && !file.startsWith(DIST + sep)) {
    res.writeHead(403).end();
    return;
  }
  if ((await stat(file).catch(() => null))?.isDirectory()) file = join(file, 'index.html');
  const { raw, gz } = await loadFile(file);
  const headers: Record<string, string> = {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    // 해시가 붙은 assets/ 는 영구 캐시, index.html 은 항상 새로 받는다
    'cache-control': urlPath.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    vary: 'accept-encoding',
  };
  if (gz && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    headers['content-encoding'] = 'gzip';
    res.writeHead(200, headers).end(gz);
  } else {
    res.writeHead(200, headers).end(raw);
  }
}

const room = new Room(auth, settings);
const githubCfg = githubConfigFromEnv();
const admin = new AdminService({ settings, github: githubCfg ? new GitHubClient(githubCfg) : null, room, production: PRODUCTION, dataDir: join(ROOT, 'data'), accounts: auth });
const adminAuth = new AdminAuth(adminCredentialsFromEnv());
void admin.loadRemote();

const server = createServer((req, res) => {
  handleAdminRequest(adminAuth, admin, req, res)
    .then((done) => (done ? true : handleAuthRequest(auth, req, res)))
    .then((done) => (done ? undefined : serveStatic(req, res)))
    .catch(() => {
      if (res.headersSent) return void res.end();
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('없는 파일입니다. 클라이언트를 먼저 빌드하세요: npm run build');
    });
});

// 큰 메시지(경기 시작 때 아이템 수천 개)만 압축한다. 작은 스냅숏은 압축 비용이 더 크다
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096, perMessageDeflate: { threshold: 8192 } });
const alive = new WeakMap<WebSocket, boolean>();
wss.on('connection', (ws) => {
  alive.set(ws, true);
  ws.on('pong', () => alive.set(ws, true));
  room.connect(ws);
});
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.get(ws)) {
      ws.terminate();
      continue;
    }
    alive.set(ws, false);
    ws.ping();
  }
}, HEARTBEAT_MS);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[server] 게임 서버 실행 중: http://localhost:${PORT}`);
  console.log(
    `[admin] 어드민: http://localhost:${PORT}/admin — ${adminAuth.enabled ? (adminAuth.devDefault ? '개발용 계정 admin / admin1234 (배포에선 ADMIN_ID·ADMIN_PASSWORD 환경변수)' : '환경변수 계정') : '꺼짐(ADMIN_ID·ADMIN_PASSWORD 없음)'} · 저장: ${admin.saveMode === 'github' ? `GitHub ${githubCfg!.repo}@${githubCfg!.branch}` : admin.saveMode === 'local' ? '이 PC 의 data/*.json' : '메모리(GitHub 미설정 — 재시작 시 사라짐)'}`,
  );
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`[server] 같은 네트워크의 친구는: http://${a.address}:${PORT}`);
  }
});

// 호스팅이 재배포할 때 보내는 종료 신호: 연결을 정리하고 끝낸다
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    clearInterval(heartbeat);
    for (const ws of wss.clients) ws.close(1001, '서버 재시작');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
