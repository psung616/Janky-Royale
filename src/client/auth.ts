/**
 * 회원 화면: 로그인 · 회원가입(이메일 인증번호) · 아이디 찾기 · 비밀번호 재설정.
 * 로그인 토큰과 화면 표시용 정보는 브라우저(localStorage)에 둔다. 서버 API 는 server/auth/http.ts.
 */
import {
  CODE_LENGTH,
  checkCode,
  checkEmail,
  checkLoginId,
  checkNickname,
  checkPassword,
  type AccountProfile,
  type CodePurpose,
} from '../core/account.ts';
import { escapeHtml } from './hud.ts';

const TOKEN_KEY = 'janky_royale.session';
const PROFILE_KEY = 'janky_royale.profile';

export type AuthMode = 'login' | CodePurpose;

// ---- 로그인 상태 ----
export function authToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function authProfile(): AccountProfile | null {
  if (!authToken()) return null;
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? 'null') as AccountProfile | null;
    return p && typeof p.nickname === 'string' ? p : null;
  } catch {
    return null;
  }
}

function saveSession(token: string, profile: AccountProfile): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
}

function clearSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(PROFILE_KEY);
}

type ApiResult = { ok: true; [k: string]: unknown } | { ok: false; error: string };

async function api(path: string, body?: object, base = 'auth'): Promise<ApiResult> {
  const token = authToken();
  try {
    const res = await fetch(`./api/${base}/${path}`, {
      method: body ? 'POST' : path === 'logout' ? 'POST' : 'GET',
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = (await res.json()) as ApiResult;
    if (res.status === 401 && path === 'me') return { ok: false, error: 'expired' };
    return data;
  } catch {
    return { ok: false, error: '서버에 연결할 수 없습니다' };
  }
}

/** 저장된 토큰이 아직 유효한지 서버에 묻고 정보를 새로 받는다. 만료면 로그아웃 상태로 */
export async function refreshProfile(): Promise<AccountProfile | null> {
  if (!authToken()) return null;
  const r = await api('me');
  if (r.ok) {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(r.profile));
    return r.profile as AccountProfile;
  }
  if (r.error === 'expired') clearSession();
  return authProfile(); // 서버에 못 닿으면 기존 정보로
}

/** 서버가 보낸 새 정보로 바꾼다 (경기 보상 등) */
export function patchProfile(patch: Partial<AccountProfile>): void {
  const p = authProfile();
  if (p) localStorage.setItem(PROFILE_KEY, JSON.stringify({ ...p, ...patch }));
}

/** 상점: 스킨 장착. 성공하면 새 프로필을 저장하고 돌려준다 */
export async function equipSkin(skin: string): Promise<{ ok: true; profile: AccountProfile } | { ok: false; error: string }> {
  const token = authToken();
  const r = await api('equip', { skin }, 'shop');
  if (!r.ok) return r;
  const profile = r.profile as AccountProfile;
  if (authToken() === token) localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  return { ok: true, profile };
}

/** 캐릭터 고르기 (RC-174). 성공하면 새 프로필을 저장하고 돌려준다 */
export async function chooseCharacter(character: string): Promise<{ ok: true; profile: AccountProfile } | { ok: false; error: string }> {
  const token = authToken();
  const r = await api('character', { character }, 'shop');
  if (!r.ok) return r;
  const profile = r.profile as AccountProfile;
  if (authToken() === token) localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  return { ok: true, profile };
}

/** 랜덤 상자 열기 (RC-171): 결과는 서버가 정한다. price = 화면에 보인 값(서버 값과 다르면 서버가 거절) */
export async function openBox(price: number): Promise<{ ok: true; profile: AccountProfile; skin: string; duplicate: boolean; refund: number } | { ok: false; error: string }> {
  const token = authToken();
  const r = await api('box', { price }, 'shop');
  if (!r.ok) return r;
  const profile = r.profile as AccountProfile;
  // 기다리는 사이 로그아웃했으면 저장하지 않는다
  if (authToken() === token) localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  return { ok: true, profile, skin: String(r.skin), duplicate: r.duplicate === true, refund: Number(r.refund) || 0 };
}

export async function logout(): Promise<void> {
  await api('logout');
  clearSession();
}

// ---- 화면 ----
const TITLES: Record<AuthMode, string> = { login: '로그인', signup: '회원가입', 'find-id': '아이디 찾기', 'reset-pw': '비밀번호 찾기' };
const EMAIL_HELP: Record<CodePurpose, string> = {
  signup: '가입할 이메일로 인증번호를 보냅니다. 이메일 하나로 한 번만 가입할 수 있습니다.',
  'find-id': '가입한 이메일로 인증번호를 보냅니다. 인증하면 아이디를 알려 드립니다.',
  'reset-pw': '가입한 이메일로 인증번호를 보냅니다. 인증하면 새 비밀번호를 정할 수 있습니다.',
};

let timer = 0;

/**
 * 회원 화면을 root 에 그린다. done 은 '돌아가기'·로그인 성공·가입 완료 때 부른다.
 * resetTicket: 관리자가 보낸 비밀번호 재설정 링크(?reset=...)로 들어왔을 때 — 바로 새 비밀번호 단계 (RC-040)
 */
export function showAuthScreen(root: HTMLElement, mode: AuthMode, done: () => void, prefillId = '', resetTicket = ''): void {
  const st = { email: '', ticket: resetTicket, devCode: '', resendAt: 0, expiresAt: 0, busy: false };

  const frame = (body: string, msg = '') => {
    clearInterval(timer);
    root.innerHTML = `
      <div class="panel auth">
        <h2>${TITLES[mode]}</h2>
        ${body}
        <p class="error auth-msg" role="alert">${escapeHtml(msg)}</p>
        <div class="auth-links">
          ${mode !== 'login' ? '<button type="button" class="link" data-go="login">로그인</button>' : ''}
          ${mode !== 'signup' ? '<button type="button" class="link" data-go="signup">회원가입</button>' : ''}
          ${mode !== 'find-id' ? '<button type="button" class="link" data-go="find-id">아이디 찾기</button>' : ''}
          ${mode !== 'reset-pw' ? '<button type="button" class="link" data-go="reset-pw">비밀번호 찾기</button>' : ''}
          <button type="button" class="link" data-go="back">← 돌아가기</button>
        </div>
      </div>`;
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-go]')) {
      b.onclick = () => {
        clearInterval(timer);
        const go = b.dataset.go as AuthMode | 'back';
        if (go === 'back') done();
        else showAuthScreen(root, go, done);
      };
    }
    // 입력칸의 키가 게임 조작으로 가지 않게
    root.querySelector('.panel')!.addEventListener('keydown', (e) => e.stopPropagation());
    root.querySelector<HTMLInputElement>('input')?.focus();
  };
  const field = (id: string) => root.querySelector<HTMLInputElement>(`#${id}`)!;
  const say = (msg: string, ok = false) => {
    const el = root.querySelector<HTMLElement>('.auth-msg');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('ok', ok);
  };
  /** form 제출(Enter 포함) → 검사 → 서버 요청. 요청 중엔 버튼을 잠근다 */
  const onSubmit = (run: () => Promise<void>) => {
    const form = root.querySelector('form')!;
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (st.busy) return;
      st.busy = true;
      const btn = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
      btn.disabled = true;
      try {
        await run();
      } finally {
        st.busy = false;
        if (btn.isConnected) btn.disabled = false;
      }
    };
  };

  // 로그인
  const loginStep = (msg = '') => {
    frame(
      `<form autocomplete="on">
        <label><span>아이디</span><input id="a-id" autocomplete="username" placeholder="아이디 또는 이메일" value="${escapeHtml(prefillId)}" maxlength="254" /></label>
        <label><span>비밀번호</span><input id="a-pw" type="password" autocomplete="current-password" maxlength="64" /></label>
        <button type="submit" class="primary">로그인</button>
      </form>`,
      msg,
    );
    if (prefillId) field('a-pw').focus();
    onSubmit(async () => {
      const id = field('a-id').value.trim();
      const pw = field('a-pw').value;
      if (!id || !pw) return say('아이디(또는 이메일)와 비밀번호를 입력하세요');
      const r = await api('login', { id, password: pw });
      if (!r.ok) return say(r.error);
      saveSession(r.token as string, r.profile as AccountProfile);
      done();
    });
  };

  // 1단계: 이메일
  const emailStep = (purpose: CodePurpose, msg = '') => {
    frame(
      `<p class="sub">${EMAIL_HELP[purpose]}</p>
      <form>
        <label><span>이메일</span><input id="a-email" type="email" autocomplete="email" inputmode="email" maxlength="254" value="${escapeHtml(st.email)}" placeholder="name@example.com" /></label>
        <button type="submit" class="primary">인증번호 받기</button>
      </form>`,
      msg,
    );
    onSubmit(async () => {
      const email = field('a-email').value.trim();
      const bad = checkEmail(email);
      if (bad) return say(bad);
      const r = await api('code', { email, purpose });
      if (!r.ok) return say(r.error);
      st.email = email;
      st.devCode = typeof r.devCode === 'string' ? r.devCode : '';
      st.resendAt = Date.now() + Number(r.resendSec ?? 60) * 1000;
      st.expiresAt = Date.now() + 10 * 60_000;
      codeStep(purpose);
    });
  };

  // 2단계: 인증번호
  const codeStep = (purpose: CodePurpose, msg = '') => {
    frame(
      `<p class="sub"><b>${escapeHtml(st.email)}</b> 로 보낸 ${CODE_LENGTH}자리 인증번호를 입력하세요.<br/>메일이 안 보이면 스팸함도 확인하세요.</p>
      ${st.devCode ? `<p class="dev-code">테스트 모드 (실제 메일 발송 전) — 인증번호 <b>${st.devCode}</b></p>` : ''}
      <form>
        <div class="code-boxes" role="group" aria-label="인증번호 ${CODE_LENGTH}자리">
          ${Array.from({ length: CODE_LENGTH }, (_, i) => `<input class="code-box" inputmode="numeric" pattern="[0-9]*" maxlength="${i === 0 ? CODE_LENGTH : 1}" aria-label="${i + 1}번째 숫자" autocomplete="${i === 0 ? 'one-time-code' : 'off'}" />`).join('')}
        </div>
        <p class="auth-timer"></p>
        <div class="row">
          <button type="submit" class="primary">확인</button>
          <button type="button" class="ghost" id="a-resend">다시 받기</button>
          <button type="button" class="ghost" id="a-change">이메일 바꾸기</button>
        </div>
      </form>`,
      msg,
    );
    const resend = root.querySelector<HTMLButtonElement>('#a-resend')!;
    const tEl = root.querySelector<HTMLElement>('.auth-timer')!;
    const tickTimer = () => {
      const left = Math.max(0, Math.ceil((st.expiresAt - Date.now()) / 1000));
      const wait = Math.max(0, Math.ceil((st.resendAt - Date.now()) / 1000));
      tEl.textContent = left > 0 ? `남은 시간 ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '인증번호가 만료됐습니다. 다시 받으세요';
      resend.disabled = wait > 0;
      resend.textContent = wait > 0 ? `다시 받기 (${wait})` : '다시 받기';
    };
    tickTimer();
    timer = window.setInterval(tickTimer, 500);
    resend.onclick = async () => {
      const r = await api('code', { email: st.email, purpose });
      if (!r.ok) return say(r.error);
      st.devCode = typeof r.devCode === 'string' ? r.devCode : '';
      st.resendAt = Date.now() + Number(r.resendSec ?? 60) * 1000;
      st.expiresAt = Date.now() + 10 * 60_000;
      codeStep(purpose, '');
      say('인증번호를 다시 보냈습니다', true);
    };
    root.querySelector<HTMLButtonElement>('#a-change')!.onclick = () => emailStep(purpose);
    // 숫자 말고는 지운다 (붙여넣기 포함)
    const boxes = [...root.querySelectorAll<HTMLInputElement>('.code-box')];
    const form = root.querySelector('form')!;
    const readCode = () => boxes.map((b) => b.value).join('');
    /** i 번째 칸부터 숫자들을 차례로 채운다 (붙여넣기·휴대폰 자동 입력은 여러 자리가 한꺼번에 온다). 다 차면 바로 확인 */
    const fillFrom = (i: number, digits: string) => {
      let k = i;
      for (const d of digits) {
        if (k >= boxes.length) break;
        boxes[k]!.value = d;
        k++;
      }
      const filled = boxes.every((b) => b.value !== '');
      boxes[filled ? boxes.length - 1 : Math.min(k, boxes.length - 1)]!.focus();
      if (filled) form.requestSubmit();
    };
    boxes.forEach((box, i) => {
      box.addEventListener('focus', () => box.select());
      box.addEventListener('input', () => {
        const digits = box.value.replace(/\D/g, '');
        box.value = '';
        if (digits) fillFrom(i, digits);
      });
      box.addEventListener('paste', (e) => {
        e.preventDefault();
        const digits = (e.clipboardData?.getData('text') ?? '').replace(/\D/g, '').slice(0, CODE_LENGTH);
        if (!digits) return;
        // 6자리를 통째로 붙이면 첫 칸부터, 일부만이면 지금 칸부터
        fillFrom(digits.length >= CODE_LENGTH ? 0 : i, digits);
      });
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && box.value === '' && i > 0) {
          e.preventDefault();
          boxes[i - 1]!.value = '';
          boxes[i - 1]!.focus();
        } else if (e.key === 'ArrowLeft' && i > 0) {
          e.preventDefault();
          boxes[i - 1]!.focus();
        } else if (e.key === 'ArrowRight' && i < boxes.length - 1) {
          e.preventDefault();
          boxes[i + 1]!.focus();
        }
      });
    });
    onSubmit(async () => {
      const code = readCode();
      const bad = checkCode(code);
      if (bad) return say(bad);
      const r = await api('verify', { email: st.email, purpose, code });
      if (!r.ok) {
        // 틀리면 칸을 비우고 첫 칸부터 다시
        for (const b of boxes) b.value = '';
        boxes[0]!.focus();
        return say(r.error);
      }
      st.ticket = String(r.ticket ?? '');
      if (purpose === 'signup') signupStep();
      else if (purpose === 'reset-pw') resetStep();
      else foundIdStep(String(r.loginId ?? ''));
    });
  };

  // 3단계(가입): 아이디·비밀번호·닉네임
  const signupStep = (msg = '') => {
    frame(
      `<p class="sub">이메일 인증 완료 · ${escapeHtml(st.email)}</p>
      <form autocomplete="on">
        <label><span>아이디</span><input id="a-id" autocomplete="username" maxlength="16" placeholder="영문 소문자·숫자·_ 4~16자" /></label>
        <label><span>비밀번호</span><input id="a-pw" type="password" autocomplete="new-password" maxlength="64" placeholder="영문+숫자 8자 이상" /></label>
        <label><span>비밀번호 확인</span><input id="a-pw2" type="password" autocomplete="new-password" maxlength="64" /></label>
        <label><span>닉네임</span><input id="a-nick" maxlength="12" placeholder="게임에 보일 이름 2~12자" /></label>
        <button type="submit" class="primary">가입하기</button>
      </form>`,
      msg,
    );
    onSubmit(async () => {
      const loginId = field('a-id').value.trim().toLowerCase();
      const pw = field('a-pw').value;
      const nickname = field('a-nick').value.trim();
      const bad = checkLoginId(loginId) ?? checkPassword(pw) ?? (pw !== field('a-pw2').value ? '비밀번호 확인이 다릅니다' : null) ?? checkNickname(nickname);
      if (bad) return say(bad);
      const r = await api('signup', { ticket: st.ticket, loginId, password: pw, nickname });
      if (!r.ok) return say(r.error);
      saveSession(r.token as string, r.profile as AccountProfile);
      done();
    });
  };

  // 3단계(아이디 찾기): 결과
  const foundIdStep = (loginId: string) => {
    frame(`<p class="sub">${escapeHtml(st.email)} 로 가입한 아이디</p>
      <p class="found-id">${escapeHtml(loginId)}</p>
      <div class="row">
        <button type="button" class="primary" id="a-tologin">이 아이디로 로그인</button>
        <button type="button" class="ghost" id="a-toreset">비밀번호 찾기</button>
      </div>`);
    root.querySelector<HTMLButtonElement>('#a-tologin')!.onclick = () => showAuthScreen(root, 'login', done, loginId);
    root.querySelector<HTMLButtonElement>('#a-toreset')!.onclick = () => showAuthScreen(root, 'reset-pw', done);
  };

  // 3단계(비밀번호 찾기): 새 비밀번호
  const resetStep = (msg = '') => {
    frame(
      `<p class="sub">${resetTicket ? '재설정 링크로 들어왔어요 · 새 비밀번호를 정하세요' : '이메일 인증 완료 · 새 비밀번호를 정하세요'}</p>
      <form>
        <label><span>새 비밀번호</span><input id="a-pw" type="password" autocomplete="new-password" maxlength="64" placeholder="영문+숫자 8자 이상" /></label>
        <label><span>비밀번호 확인</span><input id="a-pw2" type="password" autocomplete="new-password" maxlength="64" /></label>
        <button type="submit" class="primary">비밀번호 바꾸기</button>
      </form>`,
      msg,
    );
    onSubmit(async () => {
      const pw = field('a-pw').value;
      const bad = checkPassword(pw) ?? (pw !== field('a-pw2').value ? '비밀번호 확인이 다릅니다' : null);
      if (bad) return say(bad);
      const r = await api('reset', { ticket: st.ticket, password: pw });
      if (!r.ok) return say(r.error);
      clearSession(); // 이 기기도 새 비밀번호로 다시 로그인
      showAuthScreen(root, 'login', done);
      say('비밀번호를 바꿨습니다. 새 비밀번호로 로그인하세요', true);
    });
  };

  if (mode === 'login') loginStep();
  else if (mode === 'reset-pw' && resetTicket) resetStep();
  else emailStep(mode);
}
