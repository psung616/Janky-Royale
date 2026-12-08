// 어드민 화면 공용: 요소 만들기·API·알림·확인 창 (RC-037)

type Attrs = Record<string, string | number | boolean | ((e: Event) => void) | undefined>;

/** 요소 만들기. on* 속성은 이벤트, false/undefined 는 생략 */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

const TOKEN_KEY = 'janky_royale.admin';
export const session = {
  get token(): string | null {
    try {
      return sessionStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set token(v: string | null) {
    try {
      if (v) sessionStorage.setItem(TOKEN_KEY, v);
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      /* 저장 못 해도 이번 화면에선 동작 */
    }
  },
};

/** 로그인이 풀렸을 때 (main.ts 가 로그인 화면으로) */
export let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn;
}

export interface ApiResult {
  ok: boolean;
  error?: string;
  errors?: string[];
  [k: string]: unknown;
}

export async function api<T extends object = ApiResult>(path: string, body?: unknown): Promise<T & ApiResult> {
  type R = T & ApiResult;
  const res = await fetch(`/api/admin/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(session.token ? { authorization: `Bearer ${session.token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
  if (!res) return { ok: false, error: '서버에 연결할 수 없습니다' } as R;
  const out = (await res.json().catch(() => ({ ok: false, error: `서버 응답 오류 (${res.status})` }))) as R;
  if (res.status === 401 && path !== 'login') {
    session.token = null;
    onUnauthorized();
  }
  return out;
}

let toastTimer = 0;
export function toast(text: string, kind: 'ok' | 'warn' | 'err' = 'ok'): void {
  let el = document.querySelector<HTMLElement>('.toast');
  if (!el) {
    el = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(el);
  }
  el.textContent = text;
  el.dataset.kind = kind;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('show'), kind === 'err' ? 9000 : 5000);
}

/** 확인 창. 확인 = true */
export function confirmDialog(title: string, body: Node, okText: string, danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dlg' });
    const close = (v: boolean) => {
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    dlg.append(
      h('h2', {}, title),
      h('div', { class: 'dlg-body' }, body),
      h('div', { class: 'dlg-actions' }, h('button', { class: 'btn ghost', onclick: () => close(false) }, '취소'), h('button', { class: danger ? 'btn warn' : 'btn primary', onclick: () => close(true) }, okText)),
    );
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      close(false);
    });
    document.body.append(dlg);
    dlg.showModal();
  });
}

export function download(name: string, text: string): void {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 0);
}

export const fmt = (v: unknown): string => (v === undefined ? '없음' : typeof v === 'string' ? v : JSON.stringify(v));
export const timeAgo = (iso: string): string => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return new Date(iso).toLocaleString('ko-KR');
};
