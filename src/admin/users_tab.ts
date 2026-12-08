/**
 * 회원 탭 (RC-040): 이메일로 가입한 회원 목록·경기 기록, 회원 상세(최근 경기), 비밀번호 초기화.
 * 비밀번호(해시 포함)는 서버가 보내지 않는다. 초기화하면 사용자가 재설정 링크로 새 비밀번호를 정한다.
 */
import type { AccountStats, MatchRecord } from '../core/account.ts';
import { api, confirmDialog, h, timeAgo, toast } from './dom.ts';

interface User {
  id: number;
  loginId: string;
  nickname: string;
  email: string;
  createdAt: number;
  lastLoginAt: number;
  coins: number;
  skins: number;
  stats: AccountStats;
  pwReset: boolean;
  pwResetAt: number;
  sessions: number;
}
interface StoreInfo {
  kind: 'postgres' | 'file' | 'memory';
  pending?: number;
  lastError?: string;
}

/** 저장 위치 안내 (RC-041): DB 면 조용한 안내, 임시 파일·메모리면 경고 */
function storageNote(s: StoreInfo | undefined): HTMLElement {
  if (s?.kind === 'postgres') {
    if (s.lastError) return h('p', { class: 'warn-text users-note' }, `DB 저장이 잠시 실패해 다시 시도하고 있습니다 (밀린 ${s.pending ?? 0}건, 서버가 켜져 있는 동안은 기록이 남아 있음): ${s.lastError}`);
    return h('p', { class: 'muted users-note' }, '회원 정보·기록은 DB(Postgres)에 저장됩니다. 서버가 다시 켜져도 남아 있습니다.');
  }
  return h('p', { class: 'warn-text users-note' }, s?.kind === 'memory'
    ? '회원 정보·기록이 메모리에만 있습니다. 서버를 끄면 사라집니다.'
    : '회원 정보·기록이 게임 서버의 임시 파일에 저장됩니다. Render 무료 서버는 다시 켜질 때(재배포·잠들기) 파일이 지워지므로 회원과 기록이 사라질 수 있습니다. Render 환경변수 DATABASE_URL 에 Neon 주소를 넣으면 DB 에 저장됩니다.');
}

interface UserDetail extends User {
  skin: string;
  recent: MatchRecord[];
}

type SortKey = 'nickname' | 'createdAt' | 'lastLoginAt' | 'games' | 'wins' | 'rate' | 'kills' | 'coins';
const COLS: { key: SortKey | null; label: string; num?: boolean }[] = [
  { key: 'nickname', label: '닉네임' },
  { key: null, label: '아이디 · 이메일' },
  { key: 'createdAt', label: '가입' },
  { key: 'lastLoginAt', label: '최근 로그인' },
  { key: 'games', label: '판수', num: true },
  { key: 'wins', label: '1등', num: true },
  { key: 'rate', label: '승률', num: true },
  { key: 'kills', label: '처치', num: true },
  { key: 'coins', label: '코인', num: true },
];

const day = (ms: number) => (ms ? new Date(ms).toLocaleDateString('ko-KR') : '—');
const ago = (ms: number) => (ms ? timeAgo(new Date(ms).toISOString()) : '없음');
const rate = (s: AccountStats) => (s.games ? s.wins / s.games : 0);
const sortVal = (u: User, k: SortKey): number | string =>
  k === 'nickname' ? u.nickname.toLowerCase() : k === 'createdAt' ? u.createdAt : k === 'lastLoginAt' ? u.lastLoginAt : k === 'coins' ? u.coins : k === 'rate' ? rate(u.stats) : u.stats[k];

export function renderUsersTab(): { el: HTMLElement; dispose: () => void } {
  const el = h('div', { class: 'users' });
  let users: User[] = [];
  let query = '';
  let sort: { key: SortKey; desc: boolean } = { key: 'lastLoginAt', desc: true };

  const summary = h('div', { class: 'stat-row users-summary' });
  const search = h('input', { type: 'search', class: 'txt users-search', placeholder: '닉네임·아이디·이메일 찾기', 'aria-label': '회원 찾기' });
  search.addEventListener('input', () => {
    query = search.value.trim().toLowerCase();
    drawTable();
  });
  const tableWrap = h('div', { class: 'table-wrap' });

  function drawSummary() {
    const dayAgo = Date.now() - 86400_000;
    const games = users.reduce((s, u) => s + u.stats.games, 0);
    summary.replaceChildren(
      h('div', { class: 'stat' }, h('b', {}, `${users.length}명`), h('span', {}, '가입한 회원')),
      h('div', { class: 'stat' }, h('b', {}, `${users.filter((u) => u.lastLoginAt > dayAgo).length}명`), h('span', {}, '24시간 안 로그인')),
      h('div', { class: 'stat' }, h('b', {}, `${games}판`), h('span', {}, '회원 경기 합')),
      h('div', { class: 'stat' }, h('b', {}, `${users.filter((u) => u.pwReset).length}명`), h('span', {}, '비밀번호 초기화 대기')),
    );
  }

  function drawTable() {
    const list = users
      .filter((u) => !query || u.nickname.toLowerCase().includes(query) || u.loginId.includes(query) || u.email.toLowerCase().includes(query))
      .sort((a, b) => {
        const x = sortVal(a, sort.key);
        const y = sortVal(b, sort.key);
        const c = typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number);
        return sort.desc ? -c : c;
      });
    if (users.length === 0) {
      tableWrap.replaceChildren(h('p', { class: 'empty' }, '아직 가입한 회원이 없습니다.'));
      return;
    }
    const head = h(
      'tr',
      {},
      ...COLS.map((c) =>
        h(
          'th',
          { class: c.num ? 'n' : '', 'aria-sort': c.key && sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined },
          c.key
            ? h('button', {
                class: 'sort',
                onclick: () => {
                  sort = sort.key === c.key ? { key: c.key, desc: !sort.desc } : { key: c.key!, desc: c.key !== 'nickname' };
                  drawTable();
                },
              }, c.label, sort.key === c.key ? (sort.desc ? ' ↓' : ' ↑') : '')
            : c.label,
        ),
      ),
    );
    const rows = list.map((u) =>
      h(
        'tr',
        { tabindex: 0, onclick: () => void openUser(u.id), onkeydown: (e: Event) => (e as KeyboardEvent).key === 'Enter' && void openUser(u.id) },
        h('td', {}, h('b', {}, u.nickname), u.pwReset ? h('span', { class: 'chip deploy small-chip' }, '초기화됨') : null),
        h('td', { class: 'ids' }, h('span', {}, u.loginId), h('span', { class: 'email' }, u.email)),
        h('td', {}, day(u.createdAt)),
        h('td', {}, ago(u.lastLoginAt)),
        h('td', { class: 'n' }, String(u.stats.games)),
        h('td', { class: 'n' }, String(u.stats.wins)),
        h('td', { class: 'n' }, u.stats.games ? `${Math.round(rate(u.stats) * 100)}%` : '—'),
        h('td', { class: 'n' }, String(u.stats.kills)),
        h('td', { class: 'n' }, u.coins.toLocaleString()),
      ),
    );
    tableWrap.replaceChildren(
      list.length === 0 ? h('p', { class: 'empty' }, `'${query}' 에 맞는 회원이 없습니다.`) : h('table', { class: 'users-table' }, h('thead', {}, head), h('tbody', {}, ...rows)),
    );
  }

  async function openUser(id: number) {
    const out = await api<{ user?: UserDetail }>(`users/${id}`);
    if (!out.ok || !out.user) return toast(String(out.error ?? '회원을 불러오지 못했습니다'), 'err');
    const u = out.user;
    const s = u.stats;
    const linkBox = h('div', { class: 'reset-result' });
    const resetBtn = h('button', {
      class: 'btn warn',
      onclick: async () => {
        const ok = await confirmDialog(
          `${u.nickname} 비밀번호를 초기화할까요?`,
          h(
            'div',
            {},
            h('ul', { class: 'plain' },
              h('li', {}, '지금 비밀번호로는 더 이상 로그인할 수 없습니다.'),
              h('li', {}, `로그인된 기기 ${u.sessions}곳이 모두 로그아웃됩니다.`),
              h('li', {}, '사용자가 24시간 안에 재설정 링크로 새 비밀번호를 정합니다. 관리자는 비밀번호를 볼 수 없습니다.'),
            ),
          ),
          '초기화',
          true,
        );
        if (!ok) return;
        const r = await api<{ mailed?: boolean; link?: string; expiresAt?: number }>(`users/${u.id}/reset-password`, {});
        if (!r.ok) return toast(String(r.error), 'err');
        resetBtn.disabled = true;
        if (r.mailed) {
          linkBox.replaceChildren(h('p', { class: 'ok-text' }, `${u.email} 로 재설정 링크를 보냈습니다.`));
        } else if (r.link) {
          const input = h('input', { type: 'text', class: 'txt link-field', value: r.link, readonly: true, 'aria-label': '재설정 링크' });
          linkBox.replaceChildren(
            h('p', {}, '메일 서비스가 아직 없어 링크를 직접 전달해야 합니다. 이 링크는 지금 한 번만 보여요.'),
            h('div', { class: 'link-row' }, input, h('button', {
              class: 'btn ghost small',
              onclick: async () => {
                input.select();
                try {
                  await navigator.clipboard.writeText(r.link!);
                  toast('링크를 복사했습니다');
                } catch {
                  toast('복사하지 못했습니다 — 칸을 선택해 직접 복사하세요', 'warn');
                }
              },
            }, '복사')),
            h('p', { class: 'note' }, `${r.expiresAt ? new Date(r.expiresAt).toLocaleString('ko-KR') : '24시간 뒤'}까지 쓸 수 있습니다. 링크를 연 사람이 새 비밀번호를 정하니 본인에게만 보내세요.`),
          );
          input.select();
        }
        linkBox.scrollIntoView({ block: 'nearest' });
        void reload();
      },
    }, '비밀번호 초기화');
    const dlg = h(
      'dialog',
      { class: 'dlg user-dlg' },
      h('h2', {}, u.nickname, u.pwReset ? h('span', { class: 'chip deploy small-chip' }, '비밀번호 초기화됨') : null),
      h(
        'div',
        { class: 'dlg-body' },
        h('dl', { class: 'facts' },
          h('dt', {}, '아이디'), h('dd', {}, u.loginId),
          h('dt', {}, '이메일'), h('dd', {}, u.email),
          h('dt', {}, '가입'), h('dd', {}, new Date(u.createdAt).toLocaleString('ko-KR')),
          h('dt', {}, '최근 로그인'), h('dd', {}, u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString('ko-KR') : '없음'),
          h('dt', {}, '로그인된 기기'), h('dd', {}, `${u.sessions}곳`),
          h('dt', {}, '코인 · 스킨'), h('dd', {}, `${u.coins.toLocaleString()} · ${u.skins}개`),
          h('dt', {}, '비밀번호'), h('dd', { class: 'muted' }, '보이지 않음 (암호화 저장)'),
        ),
        h('h3', {}, '경기 기록'),
        s.games === 0
          ? h('p', { class: 'empty' }, '아직 경기 기록이 없습니다.')
          : h('div', { class: 'stat-row mini-stats' },
              h('div', { class: 'stat' }, h('b', {}, `${s.games}`), h('span', {}, '판수')),
              h('div', { class: 'stat' }, h('b', {}, `${s.wins}`), h('span', {}, `1등 (${Math.round(rate(s) * 100)}%)`)),
              h('div', { class: 'stat' }, h('b', {}, `${s.top10}`), h('span', {}, '10위 안')),
              h('div', { class: 'stat' }, h('b', {}, `${s.kills}`), h('span', {}, `처치 (판당 ${(s.kills / s.games).toFixed(1)})`)),
              h('div', { class: 'stat' }, h('b', {}, `${s.bestPlacement}위`), h('span', {}, '최고 순위')),
              h('div', { class: 'stat' }, h('b', {}, `${Math.round(s.playSec / 60)}분`), h('span', {}, '살아 있던 시간')),
              h('div', { class: 'stat' }, h('b', {}, s.damage.toLocaleString()), h('span', {}, '딜 합')),
              h('div', { class: 'stat' }, h('b', {}, s.coinsEarned.toLocaleString()), h('span', {}, '보상 코인 합')),
            ),
        u.recent.length
          ? h('table', { class: 'cmp recent' },
              h('thead', {}, h('tr', {}, h('th', {}, '언제'), h('th', {}, '순위'), h('th', {}, '처치'), h('th', {}, '딜'), h('th', {}, '생존'), h('th', {}, '코인'))),
              h('tbody', {}, ...u.recent.map((r) => h('tr', {},
                h('th', {}, ago(r.at)),
                h('td', { class: r.placement === 1 ? 'up' : '' }, `${r.placement} / ${r.players}`),
                h('td', {}, String(r.kills)),
                h('td', {}, String(r.damage)),
                h('td', {}, `${Math.floor(r.survivedSec / 60)}:${String(r.survivedSec % 60).padStart(2, '0')}`),
                h('td', {}, `+${r.coins}`),
              ))),
            )
          : null,
        h('h3', {}, '비밀번호'),
        h('p', { class: 'note' }, '비밀번호는 암호화돼 있어 관리자도 볼 수 없습니다. 잊어버렸다는 회원은 초기화해서 재설정 링크를 보내세요.'),
        resetBtn,
        linkBox,
      ),
      h('div', { class: 'dlg-actions' }, h('button', { class: 'btn primary', onclick: () => close() }, '닫기')),
    );
    const close = () => {
      dlg.close();
      dlg.remove();
    };
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      close();
    });
    document.body.append(dlg);
    dlg.showModal();
  }

  let note: HTMLElement = h('p', { class: 'muted users-note' }, '');

  async function reload() {
    const out = await api<{ users?: User[]; storage?: StoreInfo }>('users');
    if (!out.ok) {
      tableWrap.replaceChildren(h('p', { class: 'error-text' }, String(out.error ?? '회원 목록을 불러오지 못했습니다')));
      return;
    }
    users = out.users ?? [];
    const n = storageNote(out.storage);
    note.replaceWith(n);
    note = n;
    drawSummary();
    drawTable();
  }

  el.append(
    h('section', { class: 'card' }, summary),
    note,
    h('div', { class: 'users-tools' }, search, h('button', { class: 'btn ghost small', onclick: () => void reload() }, '새로고침')),
    tableWrap,
  );
  void reload();
  return { el, dispose: () => {} };
}
