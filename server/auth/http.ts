/**
 * 회원 기능 HTTP API (JSON). 모두 /api/auth/ 아래:
 *   POST code   {email, purpose}            인증번호 보내기 (purpose: signup | find-id | reset-pw)
 *   POST verify {email, purpose, code}      인증번호 확인 → {ticket} (아이디 찾기는 {loginId})
 *   POST signup {ticket, loginId, password, nickname} → {token, profile}
 *   POST reset  {ticket, password}          비밀번호 재설정
 *   POST login  {id, password}              id = 아이디 또는 이메일 → {token, profile}
 *   GET  me     (Authorization: Bearer 토큰) → {profile}
 *   POST logout (Authorization: Bearer 토큰)
 * 상점(/api/shop/, 토큰 필요): POST box {price: 화면에 보인 값} → {profile, skin, duplicate, refund} · POST equip {skin} → {profile} · POST character {character: id 또는 ''} → {profile}
 * 토큰은 헤더로만 주고받는다(쿠키 없음 → 다른 사이트가 대신 요청을 보내는 공격에 안전).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CODE_PURPOSES, type CodePurpose } from '../../src/core/account.ts';
import { profileOf, type AuthService } from './service.ts';

const MAX_BODY = 4096;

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

const str = (v: unknown, max = 256) => (typeof v === 'string' ? v.slice(0, max) : '');

export function clientIp(req: IncomingMessage): string {
  // 프록시(Render 등) 뒤에서만 X-Forwarded-For 를 믿는다 — 아니면 누구나 꾸밀 수 있다
  if (process.env.TRUST_PROXY === '1') {
    const f = String(req.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim();
    if (f) return f;
  }
  return req.socket.remoteAddress ?? '?';
}

function bearer(req: IncomingMessage): string {
  return /^Bearer ([0-9a-f]{64})$/.exec(String(req.headers.authorization ?? ''))?.[1] ?? '';
}

/** /api/auth/ 요청이면 처리하고 true */
export async function handleAuthRequest(auth: AuthService, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  if (path.startsWith('/api/shop/')) {
    const action = path.slice('/api/shop/'.length);
    const b = req.method === 'POST' ? await readJson(req) : null;
    // 골라 사기는 없어짐 (RC-171) — 옛 화면을 열어 둔 사람에게
    if (action === 'buy') {
      send(res, 400, { ok: false, error: '상점이 랜덤 상자로 바뀌었습니다. 새로고침해 주세요' });
      return true;
    }
    if (!b || (action !== 'box' && action !== 'equip' && (action !== 'character' || typeof b.character !== 'string'))) {
      send(res, 400, { ok: false, error: '잘못된 요청입니다' });
      return true;
    }
    const out = action === 'box' ? auth.openBox(bearer(req), b.price) : action === 'character' ? auth.chooseCharacter(bearer(req), str(b.character, 32)) : auth.equipSkin(bearer(req), str(b.skin, 32));
    send(res, out.ok ? 200 : 400, out);
    return true;
  }
  if (!path.startsWith('/api/auth/')) return false;
  const action = path.slice('/api/auth/'.length);
  if (action === 'me' && req.method === 'GET') {
    const a = auth.accountFor(bearer(req));
    send(res, a ? 200 : 401, a ? { ok: true, profile: profileOf(a) } : { ok: false, error: '로그인이 필요합니다' });
    return true;
  }
  if (req.method !== 'POST') {
    send(res, 405, { ok: false, error: 'POST 만 됩니다' });
    return true;
  }
  if (action === 'logout') {
    auth.logout(bearer(req));
    send(res, 200, { ok: true });
    return true;
  }
  const b = await readJson(req);
  if (!b) {
    send(res, 400, { ok: false, error: '잘못된 요청입니다' });
    return true;
  }
  const purpose = CODE_PURPOSES.includes(b.purpose as CodePurpose) ? (b.purpose as CodePurpose) : null;
  let out: { ok: boolean; error?: string };
  switch (action) {
    case 'code':
      out = purpose ? await auth.requestCode(str(b.email), purpose, clientIp(req)) : { ok: false, error: '잘못된 요청입니다' };
      break;
    case 'verify':
      out = purpose ? auth.verifyCode(str(b.email), purpose, str(b.code, 16)) : { ok: false, error: '잘못된 요청입니다' };
      break;
    case 'signup':
      out = await auth.signup(str(b.ticket, 64), str(b.loginId, 32), str(b.password, 128), str(b.nickname, 32));
      break;
    case 'reset':
      out = await auth.resetPassword(str(b.ticket, 64), str(b.password, 128));
      break;
    case 'login':
      out = await auth.login(str(b.id, 254), str(b.password, 128), clientIp(req));
      break;
    default:
      send(res, 404, { ok: false, error: '없는 주소입니다' });
      return true;
  }
  send(res, out.ok ? 200 : 400, out);
  return true;
}
