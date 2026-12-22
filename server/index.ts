/**
 * 게임 서버: WebSocket(/ws) + 빌드된 클라이언트(dist/) 정적 파일 제공.
 *   npm start           → http://localhost:8787 (먼저 npm run build)
 *   PORT=9000 npm start → 포트 변경 (Render 같은 호스팅은 PORT 를 넣어 준다)
 */
import { cleanBgm } from '../src/core/music_catalog.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { WebSocketServer, type WebSocket } from 'ws';
import { RoomManager } from './rooms.ts';
import { perf } from './perf.ts';
import { mailerFromEnv } from './auth/mailer.ts';
import { AuthService } from './auth/service.ts';
import { JsonAccountStore, readStoreFile, type AccountStore } from './auth/store.ts';
import { PgAccountStore } from './auth/pg_store.ts';
import pg from 'pg';
import { handleAuthRequest } from './auth/http.ts';
import { AdminAuth, adminCredentialsFromEnv } from './admin/auth.ts';
import { GitHubClient, githubConfigFromEnv } from './admin/github.ts';
import { handleAdminRequest } from './admin/http.ts';
import { AdminService } from './admin/service.ts';
import { SettingsStore } from './admin/settings.ts';
import { FILE_KEYS, SETTING_FILES, type Json, type SettingsFiles } from '../src/core/settings_scope.ts';

const PORT = Number(process.env.PORT ?? 8787);
const DIST = resolve(fileURLToPath(new URL('../dist', import.meta.url)));
/** 회원 계정 저장: DATABASE_URL(Neon Postgres)이 있으면 DB, 없으면 이 JSON 파일(개발용). ACCOUNTS_FILE 로 바꿀 수 있다 */
const ACCOUNTS_FILE = process.env.ACCOUNTS_FILE ?? resolve(fileURLToPath(new URL('../.data/accounts.json', import.meta.url)));
const PRODUCTION = process.env.NODE_ENV === 'production';
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
/** 게임 설정(data/*.json). 어드민이 바꾸면 다음 경기부터 새 값 (RC-037) */
const settings = new SettingsStore(Object.fromEntries(FILE_KEYS.map((f) => [f, JSON.parse(readFileSync(join(ROOT, SETTING_FILES[f]), 'utf8')) as Json])) as SettingsFiles);
/** MAIL_PROVIDER·MAIL_API_KEY·MAIL_FROM 이 있으면 실제 메일(RC-046), 없으면 콘솔 — 개발 중에는 인증번호를 화면에도 보여 준다(배포에서는 안 보임) */
const mailer = mailerFromEnv(process.env);
/** 서버를 끌 때 DB 에 남은 것을 마저 쓴다 (DB 를 쓸 때만 채워짐) */
let closeAccountStore: () => Promise<void> = async () => {};
const accountStore = await openAccountStore();
const auth = new AuthService(accountStore, mailer, { showDevCode: !PRODUCTION, economy: () => settings.current().economy });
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
  '.glb': 'model/gltf-binary',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg', '.glb']);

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
  // 첫 화면용 서버 상태 (RC-051): 사람 수·대기실/경기·배경음악 선택. 봇·개인 정보 없음
  if (urlPath === '/api/status') {
    const st = room.stats();
    const body = JSON.stringify({ ok: true, online: st.humans, phase: st.state === 'lobby' ? 'lobby' : 'match', bgm: cleanBgm(settings.current().match.audio?.bgm), aim: settings.current().match.player.aimAssist ?? null, ...(perf.last ? { perf: perf.last } : {}) });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(body);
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
    // 해시가 붙은 assets/ 는 영구 캐시, index.html 은 항상 새로 받는다. 캐릭터 모델(약 1MB)은 일주일 — 모델을 바꾸면 주소의 ?v= 를 올린다(skinned_body.ts FILES)
    'cache-control': urlPath.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : urlPath.startsWith('/models/') ? 'public, max-age=604800' : 'no-cache',
    vary: 'accept-encoding',
  };
  if (gz && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    headers['content-encoding'] = 'gzip';
    res.writeHead(200, headers).end(gz);
  } else {
    res.writeHead(200, headers).end(raw);
  }
}

// 방 여러 개 + 빠른 매칭 (RC-066). 어드민·/api/status 는 모든 방을 합친 값
const room = new RoomManager(auth, settings);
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

// 호스팅이 재배포할 때 보내는 종료 신호: 연결을 정리하고, DB 에 못 쓴 계정을 마저 쓰고 끝낸다
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    clearInterval(heartbeat);
    for (const ws of wss.clients) ws.close(1001, '서버 재시작');
    setTimeout(() => process.exit(0), 8000).unref();
    void closeAccountStore().finally(() => server.close(() => process.exit(0)));
  });
}


/**
 * 계정 저장소 열기 (RC-041). DATABASE_URL 이 있으면 Postgres(Neon) — 다 읽기 전에는 서버를 열지 않는다
 * (빈 저장소로 열면 새 가입이 DB 의 계정 번호와 겹칠 수 있어서). 잠든 Neon 이 깨는 동안을 위해 몇 번 다시 시도한다.
 */
async function openAccountStore(): Promise<AccountStore> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    if (PRODUCTION) console.warn('[db] DATABASE_URL 이 없어 회원 계정을 임시 파일에 저장합니다 — Render 무료는 재시작 때 지워집니다');
    return new JsonAccountStore(ACCOUNTS_FILE);
  }
  // Neon 주소의 sslmode=require 는 pg 에서 verify-full 과 같다 → 경고 없이 그대로 쓰도록 이름만 바꿈
  const connectionString = url.replace(/([?&]sslmode=)(require|prefer|verify-ca)\b/, '$1verify-full');
  // 연결은 몇 개만, 놀면 10초 뒤 닫는다 → Neon 이 5분 뒤 잠들 수 있어 무료 컴퓨트 시간을 아낀다
  const pool = new pg.Pool({ connectionString, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 20_000 });
  pool.on('error', (e) => console.warn(`[db] 연결 끊김(다시 연결함): ${e.message}`));
  for (let attempt = 1; ; attempt++) {
    try {
      const store = await PgAccountStore.open(pool, { seed: readStoreFile(ACCOUNTS_FILE) });
      closeAccountStore = async () => {
        await store.close();
        await pool.end().catch(() => {});
      };
      console.log(`[db] 회원 계정 DB(Postgres) 연결 — ${store.all().length}명`);
      return store;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (attempt >= 6) throw new Error(`[db] DB 에 연결하지 못했습니다: ${msg}`);
      console.warn(`[db] DB 연결 실패 ${attempt}번째 (${msg}) — ${attempt * 2}초 뒤 다시`);
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
}
