/**
 * 어드민 화면 (/admin, RC-037·D-017). 게임과 별도 페이지·별도 로그인(서버 환경변수 관리자 계정).
 * 탭: 현황 · 경기 · 무기·아이템 · 봇 · 봇 두뇌 · 경제·스킨. 저장하면 다음 경기부터 적용.
 */
import './admin.css';
import { GAME_TITLE } from '../branding.ts';
import type { Change, SettingFile, SettingsFiles } from '../core/settings_scope.ts';
import { renderBrainTab } from './brain_tab.ts';
import { api, confirmDialog, fmt, h, session, setUnauthorizedHandler, toast } from './dom.ts';
import { renderEditor } from './editor.ts';
import { renderOverview } from './overview_tab.ts';
import { renderTrainingTab } from './training_tab.ts';
import { renderUsersTab } from './users_tab.ts';
import { renderMusicTab } from './music_tab.ts';
import { changedFiles, draftChanges, load, onDraftChange, revertAll } from './state.ts';

const app = document.getElementById('app')!;

interface Tab {
  id: string;
  label: string;
  hint: string;
  render: () => { el: HTMLElement; dispose: () => void };
}
const fileTab = (id: string, label: string, hint: string, file: SettingFile): Tab => ({ id, label, hint, render: () => renderEditor(file) });
const TABS: Tab[] = [
  { id: 'overview', label: '현황', hint: '방 상태와 저장 기록', render: renderOverview },
  fileTab('match', '경기', '인원·대기 시간·자기장·이동', 'match'),
  fileTab('items', '무기·아이템', '피해·연사·사거리·나오는 비율', 'items'),
  fileTab('gear', '병맛 장비', '특성 이름·등급·확률·효과, 파밍 꾸러미', 'gear'),
  fileTab('bots', '봇', '시야·반응·조준·회복', 'bots'),
  { id: 'brain', label: '봇 두뇌', hint: 'MLP 성향·성격·가중치', render: renderBrainTab },
  { id: 'training', label: '봇 유형·학습', hint: '유형별 성향·학습 목표, GitHub 무료 학습', render: renderTrainingTab },
  fileTab('economy', '경제·스킨', '보상·가입 코인·스킨', 'economy'),
  { id: 'music', label: '음악', hint: '페이지별 배경음악 (바로 적용)', render: renderMusicTab },
  { id: 'users', label: '회원', hint: '가입한 회원·경기 기록·비밀번호 초기화', render: renderUsersTab },
];

// ---------------- 로그인 ----------------
async function showLogin(message = ''): Promise<void> {
  const s = await api<{ ok: boolean; enabled: boolean; devDefault: boolean; temporary?: boolean }>('session');
  const err = h('p', { class: 'error-text', role: 'alert' }, message);
  const id = h('input', { type: 'text', id: 'l-id', autocomplete: 'username', required: true });
  const pw = h('input', { type: 'password', id: 'l-pw', autocomplete: 'current-password', required: true });
  const btn = h('button', { class: 'btn primary wide', type: 'submit' }, '로그인');
  const form = h(
    'form',
    { class: 'login-card' },
    h('h1', {}, GAME_TITLE, h('span', {}, '관리')),
    h('label', { for: 'l-id' }, '관리자 아이디'),
    id,
    h('label', { for: 'l-pw' }, '비밀번호'),
    pw,
    btn,
    err,
    s.enabled === false ? h('p', { class: 'note' }, '이 서버에는 관리자 계정이 없습니다. Render → Environment 에 ADMIN_ID 와 ADMIN_PASSWORD(10자 이상)를 넣고 다시 배포하세요.') : null,
    s.devDefault ? h('p', { class: 'note' }, '개발 서버 기본 계정: admin / admin1234') : null,
    s.temporary === true ? h('p', { class: 'note' }, '임시 관리자 계정을 쓰는 중입니다. 안전하게 쓰려면 Render → Environment 에 ADMIN_ID·ADMIN_PASSWORD(10자 이상)를 넣으세요.') : null,
    h('p', { class: 'note' }, h('a', { href: './' }, '게임으로 돌아가기')),
  );
  if (s.enabled === false) btn.disabled = true;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    const out = await api<{ ok: boolean; token?: string; error?: string }>('login', { id: id.value, password: pw.value });
    btn.disabled = false;
    if (!out.ok || !out.token) {
      err.textContent = out.error ?? '로그인하지 못했습니다';
      pw.select();
      return;
    }
    session.token = out.token;
    void showConsole();
  });
  app.replaceChildren(h('main', { class: 'login' }, form));
  id.focus();
}

// ---------------- 콘솔 ----------------
let current: { dispose: () => void } | null = null;

async function loadSettings(): Promise<boolean> {
  const out = await api<{ ok: boolean; files: SettingsFiles; deployed: SettingsFiles }>('settings');
  if (!out.ok) return false;
  load(out.files, out.deployed);
  return true;
}

async function showConsole(): Promise<void> {
  if (!(await loadSettings())) return;
  const nav = h('nav', { class: 'rail', 'aria-label': '설정 분류' });
  const main = h('main', { class: 'pane', id: 'pane' });
  const bar = renderSaveBar();
  const select = (tab: Tab) => {
    current?.dispose();
    for (const b of nav.querySelectorAll('button')) b.setAttribute('aria-current', String(b.dataset.id === tab.id));
    const view = tab.render();
    current = view;
    main.replaceChildren(h('header', { class: 'pane-head' }, h('h1', {}, tab.label), h('p', {}, tab.hint)), view.el);
    history.replaceState(null, '', `#${tab.id}`);
    main.focus({ preventScroll: true });
  };
  nav.append(
    h('div', { class: 'brand' }, GAME_TITLE, h('span', {}, '관리')),
    ...TABS.map((t) => h('button', { 'data-id': t.id, onclick: () => select(t) }, t.label)),
    h('div', { class: 'rail-foot' }, h('a', { href: './', target: '_blank', rel: 'noopener' }, '게임 열기'), h('button', {
      class: 'link',
      onclick: async () => {
        await api('logout', {});
        session.token = null;
        void showLogin();
      },
    }, '로그아웃')),
  );
  main.tabIndex = -1;
  app.replaceChildren(h('div', { class: 'console' }, nav, main, bar));
  select(TABS.find((t) => `#${t.id}` === location.hash) ?? TABS[0]!);
}

function changeList(changes: Change[]): HTMLElement {
  return h(
    'ul',
    { class: 'change-list' },
    ...changes.map((c) =>
      h('li', { class: c.scope }, h('span', { class: `chip ${c.scope}` }, c.scope === 'live' ? '다음 경기' : '재배포'), h('code', {}, `${c.file}.${c.path.join('.')}`), h('span', { class: 'from-to' }, `${fmt(c.from)} → ${fmt(c.to)}`)),
    ),
  );
}

function renderSaveBar(): HTMLElement {
  const count = h('span', { class: 'sb-count' });
  const revert = h('button', { class: 'btn ghost', onclick: () => revertAll() }, '모두 되돌리기');
  const save = h('button', { class: 'btn primary', onclick: () => void doSave() }, '저장');
  const bar = h('div', { class: 'savebar', role: 'region', 'aria-label': '저장' }, count, h('div', { class: 'sb-actions' }, revert, save));
  const update = () => {
    const ch = draftChanges();
    const dep = ch.filter((c) => c.scope === 'deploy').length;
    bar.classList.toggle('dirty', ch.length > 0);
    count.textContent = ch.length === 0 ? '바뀐 값 없음' : `바뀐 값 ${ch.length}개${dep ? ` (재배포 필요 ${dep}개)` : ''}`;
    revert.disabled = save.disabled = ch.length === 0;
  };
  onDraftChange(update);
  update();
  return bar;
}

async function doSave(): Promise<void> {
  const changes = draftChanges();
  if (changes.length === 0) return;
  const files = changedFiles();
  const pre = await api<{ ok: boolean; errors: string[]; changes: Change[] }>('preview', { files });
  if (!pre.ok) {
    await confirmDialog('저장할 수 없습니다', h('div', {}, h('p', {}, '아래 문제를 고친 뒤 다시 저장하세요.'), h('ul', { class: 'plain error-text' }, ...(pre.errors ?? [String(pre.error)]).map((e) => h('li', {}, e)))), '확인');
    return;
  }
  const dep = pre.changes.filter((c) => c.scope === 'deploy');
  const body = h(
    'div',
    {},
    changeList(pre.changes),
    dep.length
      ? h('p', { class: 'warn-text' }, `재배포가 필요한 값 ${dep.length}개: 게임 화면에도 들어 있는 값이라, 저장하면 진행 중인 경기가 끝난 뒤 GitHub 에 커밋하고 Render 가 다시 배포합니다(서버 1~2분 재시작). 그 전까지 이 서버는 옛 값을 씁니다.`)
      : h('p', {}, '모두 서버만 쓰는 값이라 다음 경기부터 바로 적용됩니다. 재배포하지 않습니다.'),
  );
  if (!(await confirmDialog(`${pre.changes.length}개 저장`, body, dep.length ? '저장하고 재배포' : '저장', dep.length > 0))) return;
  const out = await api<{ ok: boolean; message?: string; error?: string; errors?: string[] }>('save', { files, confirmDeploy: dep.length > 0 });
  if (!out.ok) {
    toast(`${out.error}${out.errors ? ` — ${out.errors.join(', ')}` : ''}`, 'err');
    if (String(out.error).includes('보관 실패')) await loadSettings();
    return;
  }
  toast(out.message ?? '저장했습니다', 'ok');
  await loadSettings();
}

setUnauthorizedHandler(() => void showLogin('로그인이 끝났습니다. 다시 로그인하세요.'));
window.addEventListener('beforeunload', (e) => {
  if (draftChanges().length > 0) e.preventDefault();
});
if (session.token) void showConsole();
else void showLogin();
