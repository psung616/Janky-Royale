/**
 * 어드민 HTTP API (JSON, /api/admin/ 아래, RC-037). 로그인 말고는 모두 Authorization: Bearer 관리자 토큰.
 *   GET  session                       {enabled, devDefault} — 로그인 화면용(토큰 불필요)
 *   POST login  {id, password}         → {token, expiresAt}
 *   POST logout
 *   GET  overview                      저장 방식·방 현황·재배포 대기·저장 이력
 *   GET  settings                      {files, deployed} (두뇌 가중치 제외)
 *   POST preview {files}               검사 + 바뀐 값 목록 (저장 안 함)
 *   POST save    {files, confirmDeploy} 저장 → 다음 경기부터 (+ GitHub 커밋)
 *   POST commit-pending                경기 끝을 기다리는 재배포 커밋을 지금
 *   GET  export                        저장값 전체 JSON (파일 경로 → 내용)
 *   GET  brain                         두뇌 정보·가중치·통계 / GET brain/samples 입력 표본
 *   POST brain {net}                   가중치 파일 교체
 *   GET  training                      학습 실행 목록·진행 (RC-039) / GET training/results?id= 결과 보고서 / GET training/brains 유형 두뇌
 *   POST training/start {types, gens, pop, matches} · training/apply {id, type} · training/reset {type}
 *   GET  users                         회원 목록(비밀번호 없음, RC-040) / GET users/<id> 상세·최근 경기
 *   POST users/<id>/reset-password     비밀번호 초기화 → {mailed, link?} (링크는 메일이 없을 때만)
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { clientIp } from '../auth/http.ts';
import type { AdminAuth } from './auth.ts';
import type { AdminService } from './service.ts';

/** 설정 파일 전체·가중치 파일을 받으니 회원 API(4KB)보다 크게 */
const MAX_BODY = 1024 * 1024;

function send(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  if (!String(req.headers['content-type'] ?? '').includes('application/json')) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > MAX_BODY) return null;
    chunks.push(c);
  }
  try {
    const o: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return typeof o === 'object' && o !== null && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 재설정 링크에 쓸 사이트 주소: PUBLIC_URL 이 있으면 그것, 없으면 요청 주소 (프록시 뒤면 X-Forwarded-Proto) */
function siteOrigin(req: IncomingMessage): string {
  const fixed = process.env.PUBLIC_URL?.trim();
  if (fixed) return fixed.replace(/\/$/, '');
  const proto = process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-proto'] ?? 'https').split(',')[0]!.trim() : 'http';
  const host = String(req.headers.host ?? 'localhost').replace(/[^\w.:-]/g, '');
  return `${proto}://${host}`;
}

const bearer = (req: IncomingMessage) => /^Bearer ([0-9a-f]{64})$/.exec(String(req.headers.authorization ?? ''))?.[1] ?? '';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** /api/admin/ 요청이면 처리하고 true */
export async function handleAdminRequest(auth: AdminAuth, admin: AdminService, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  if (!path.startsWith('/api/admin/')) return false;
  const action = path.slice('/api/admin/'.length);
  const method = req.method ?? 'GET';

  if (action === 'session' && method === 'GET') {
    send(res, 200, { ok: true, enabled: auth.enabled, devDefault: auth.devDefault, temporary: auth.temporary, saveMode: admin.saveMode });
    return true;
  }
  if (action === 'login' && method === 'POST') {
    const b = await readJson(req);
    const id = typeof b?.id === 'string' ? b.id.slice(0, 64) : '';
    const pw = typeof b?.password === 'string' ? b.password.slice(0, 256) : '';
    const out = auth.login(id, pw, clientIp(req));
    if (out.ok) console.log(`[admin] 로그인 (${clientIp(req)})`);
    send(res, out.ok ? 200 : 401, out);
    return true;
  }
  const token = bearer(req);
  if (!auth.check(token)) {
    send(res, 401, { ok: false, error: '관리자 로그인이 필요합니다' });
    return true;
  }
  if (action === 'logout' && method === 'POST') {
    auth.logout(token);
    send(res, 200, { ok: true });
    return true;
  }

  // ---- 회원 (RC-040) ----
  const userMatch = /^users\/(\d+)(\/reset-password)?$/.exec(action);
  if (action === 'users' || userMatch) {
    const accounts = admin.accounts;
    if (!accounts) {
      send(res, 404, { ok: false, error: '회원 기능이 꺼져 있습니다' });
      return true;
    }
    if (action === 'users' && method === 'GET') {
      send(res, 200, { ok: true, users: accounts.listUsers(), storage: accounts.storage() });
      return true;
    }
    const id = Number(userMatch?.[1]);
    if (userMatch && !userMatch[2] && method === 'GET') {
      const u = accounts.userDetail(id);
      send(res, u ? 200 : 404, u ? { ok: true, user: u } : { ok: false, error: '없는 회원입니다' });
      return true;
    }
    if (userMatch?.[2] && method === 'POST') {
      const out = await accounts.adminResetPassword(id, siteOrigin(req));
      if (out.ok) console.log(`[admin] 회원 ${id} 비밀번호 초기화`);
      send(res, out.ok ? 200 : 400, out);
      return true;
    }
    send(res, 405, { ok: false, error: '지원하지 않는 방식입니다' });
    return true;
  }

  if (method === 'GET') {
    switch (action) {
      case 'overview':
        send(res, 200, { ok: true, ...admin.overview() });
        return true;
      case 'settings':
        send(res, 200, { ok: true, ...admin.settingsView() });
        return true;
      case 'export':
        send(res, 200, { ok: true, files: admin.exportFiles() });
        return true;
      case 'brain':
        send(res, 200, { ok: true, ...admin.brainInfo() });
        return true;
      case 'brain/samples':
        send(res, 200, { ok: true, ...admin.brainSamples() });
        return true;
      case 'training':
        send(res, 200, { ok: true, ...(await admin.trainingStatus()) });
        return true;
      case 'training/brains':
        send(res, 200, { ok: true, brains: admin.typeBrainInfo() });
        return true;
      case 'training/results': {
        const out = await admin.trainingResults(new URL(req.url ?? '/', 'http://x').searchParams.get('id') ?? '');
        send(res, out.ok ? 200 : 400, out);
        return true;
      }
    }
    send(res, 404, { ok: false, error: '없는 주소입니다' });
    return true;
  }
  if (method !== 'POST') {
    send(res, 405, { ok: false, error: '지원하지 않는 방식입니다' });
    return true;
  }
  if (action === 'commit-pending') {
    const body = await readJson(req);
    const out = await admin.flushPending(body?.force === true);
    send(res, out.ok ? 200 : 400, out);
    return true;
  }
  const b = await readJson(req);
  if (!b) {
    send(res, 400, { ok: false, error: '잘못된 요청입니다 (JSON, 1MB 이하)' });
    return true;
  }
  switch (action) {
    case 'preview':
      send(res, 200, isRecord(b.files) ? admin.preview(b.files) : { ok: false, error: 'files 가 없습니다' });
      return true;
    case 'save': {
      if (!isRecord(b.files)) {
        send(res, 400, { ok: false, error: 'files 가 없습니다' });
        return true;
      }
      const out = await admin.save(b.files, b.confirmDeploy === true);
      if (out.ok) console.log(`[admin] 설정 저장: ${out.changes.length}개 — ${out.message}`);
      send(res, out.ok ? 200 : 400, out);
      return true;
    }
    case 'training/start': {
      const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
      const out = await admin.startTraining(Array.isArray(b.types) ? b.types.filter((t): t is string => typeof t === 'string') : [], { gens: num(b.gens), pop: num(b.pop), matches: num(b.matches) });
      if (out.ok) console.log(`[admin] 봇 학습 시작 ${out.requestId}`);
      send(res, out.ok ? 200 : 400, out);
      return true;
    }
    case 'training/apply': {
      const out = await admin.applyTraining(String(b.id ?? ''), String(b.type ?? ''));
      send(res, out.ok ? 200 : 400, out);
      return true;
    }
    case 'training/reset': {
      const out = await admin.resetTypeBrain(String(b.type ?? ''));
      send(res, out.ok ? 200 : 400, out);
      return true;
    }
    case 'brain': {
      const out = await admin.uploadBrain(b.net);
      if (out.ok) console.log('[admin] 봇 두뇌 가중치 교체');
      send(res, out.ok ? 200 : 400, out);
      return true;
    }
  }
  send(res, 404, { ok: false, error: '없는 주소입니다' });
  return true;
}
