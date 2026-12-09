// 현황 탭: 방·봇 상태, 저장 방식, 재배포 대기, 저장 이력, 설정 내려받기 (RC-037)
import { api, download, fmt, h, timeAgo, toast } from './dom.ts';

interface Overview {
  ok: boolean;
  saveMode: 'github' | 'local' | 'memory';
  github: { repo: string; branch: string } | null;
  remoteLoaded: string;
  room: { state: string; humans: number; matchTime: number | null; alive: number; brainBots: number; ruleBots: number; rooms?: number };
  /** 방별 현황 (RC-068) */
  rooms: { id: number; code: string | null; state: string; humans: number; names: string[]; host: string | null; countdown: number | null; matchTime: number | null; aliveHumans: number; aliveBots: number; planeOpen: boolean; bots: boolean }[];
  maxRooms: number | null;
  pendingDeploy: { path: string; to: unknown }[] | null;
  awaitingDeploy: { path: string; from: unknown; to: unknown }[];
  lastError: string | null;
  history: { at: string; changes: { path: string; from: unknown; to: unknown; scope: string }[]; result: string; commit?: { sha: string; url: string } }[];
}

const STATE_TEXT: Record<string, string> = { lobby: '대기실', match: '경기 중', post: '결과 화면' };
const mmss = (s: number) => `${Math.floor(s / 60)}분 ${s % 60}초`;
const MODE_TEXT = {
  github: (o: Overview) => `GitHub ${o.github!.repo} (${o.github!.branch}) 에 커밋합니다. 화면에 영향 없는 값은 재배포 없이, 화면 값은 경기가 끝난 뒤 커밋해 재배포합니다.`,
  local: () => '개발 모드: 이 PC 의 data/*.json 에 바로 씁니다. 커밋은 직접 하세요.',
  memory: () => 'GitHub 이 연결되지 않아 서버 메모리에만 저장됩니다. 서버가 다시 켜지면 사라지니, 저장 후 내려받아 보관하세요. Render 환경변수에 GITHUB_TOKEN·GITHUB_REPO 를 넣으면 자동 보관됩니다.',
};

export function renderOverview(): { el: HTMLElement; dispose: () => void } {
  const el = h('div', { class: 'overview' });
  let timer = 0;

  const draw = (o: Overview) => {
    const r = o.room;
    // 방별 표 (RC-068): 종류(빠른 매칭/친구 방 코드) · 상태 · 사람 · 생존 · 시간 · 사람 이름
    const roomRows = o.rooms.map((x) =>
      h(
        'tr',
        {},
        h('td', {}, `방 ${x.id}`),
        h('td', {}, x.code ? h('span', {}, '친구 ', h('code', {}, x.code), x.bots ? '' : ' · 봇 없음') : '빠른 매칭'),
        h('td', {}, STATE_TEXT[x.state] ?? x.state, x.state === 'lobby' && x.countdown !== null ? ` · ${x.countdown}초` : '', x.planeOpen ? ' · 수송기 합류 가능' : ''),
        h('td', {}, `${x.humans}명`),
        h('td', {}, x.matchTime !== null ? `사람 ${x.aliveHumans} · 봇 ${x.aliveBots}` : '—'),
        h('td', {}, x.matchTime !== null ? mmss(x.matchTime) : '—'),
        h('td', { class: 'names' }, x.names.map((n) => (n === x.host ? `👑 ${n}` : n)).join(', ')),
      ),
    );
    const roomTable = o.rooms.length
      ? h('table', { class: 'room-table' }, h('thead', {}, h('tr', {}, ...['방', '종류', '상태', '사람', '생존', '경기 시간', '접속한 사람'].map((t) => h('th', {}, t)))), h('tbody', {}, ...roomRows))
      : h('p', { class: 'empty' }, '열린 방이 없습니다 (사람이 접속하면 생깁니다)');
    const roomCard = h(
      'section',
      { class: 'card room' },
      h('h2', {}, `지금 방 — 열린 방 ${o.rooms.length}${o.maxRooms ? ` / 최대 ${o.maxRooms}` : ''}`),
      roomTable,
      h('h3', {}, '모든 방 합계'),
      h(
        'div',
        { class: 'stat-row' },
        h('div', { class: 'stat' }, h('b', {}, STATE_TEXT[r.state] ?? r.state), h('span', {}, r.matchTime !== null ? `${Math.floor(r.matchTime / 60)}분 ${r.matchTime % 60}초 진행` : '경기 없음')),
        h('div', { class: 'stat' }, h('b', {}, `${r.humans}명`), h('span', {}, '접속한 사람')),
        h('div', { class: 'stat' }, h('b', {}, `${r.alive}명`), h('span', {}, '살아 있음')),
        h('div', { class: 'stat' }, h('b', {}, `${r.brainBots} / ${r.ruleBots}`), h('span', {}, '두뇌 봇 / 규칙 봇')),
      ),
    );
    const saveCard = h('section', { class: `card save-mode mode-${o.saveMode}` }, h('h2', {}, '저장 방식'), h('p', {}, MODE_TEXT[o.saveMode](o)));
    if (o.saveMode === 'github') saveCard.append(h('p', { class: 'note' }, `서버 시작 때 저장소 설정 반영: ${o.remoteLoaded}`));
    if (o.lastError) saveCard.append(h('p', { class: 'error-text' }, o.lastError));
    saveCard.append(
      h('div', { class: 'actions' }, h('button', {
        class: 'btn ghost',
        onclick: async () => {
          const out = await api<{ ok: boolean; files: Record<string, string> }>('export');
          if (!out.ok) return toast(String(out.error), 'err');
          const all = Object.fromEntries(Object.entries(out.files).map(([k, v]) => [k, JSON.parse(v)]));
          download(`janky_royale_settings_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(all, null, 2));
        },
      }, '설정 전체 내려받기')),
    );

    const deployCard = h('section', { class: 'card deploy' }, h('h2', {}, '재배포를 기다리는 값'));
    if (o.pendingDeploy?.length) {
      deployCard.append(
        h('p', {}, `경기가 끝나면 GitHub 에 커밋하고 재배포합니다 (${o.pendingDeploy.length}개).`),
        h('ul', { class: 'plain' }, ...o.pendingDeploy.map((c) => h('li', {}, h('code', {}, c.path), ' → ', fmt(c.to)))),
        h('p', { class: 'note' }, '그동안 새 경기는 시작하지 않습니다(대기실에 안내가 뜸). 방이 여러 개라도 진행 중인 경기가 모두 끝나면 바로 커밋합니다.'),
        h('div', { class: 'actions' }, r.state === 'match'
          ? h('button', {
              class: 'btn warn',
              title: '진행 중인 경기가 끊깁니다',
              onclick: async () => {
                const n = o.rooms.filter((x) => x.state === 'match').length;
                if (!confirm(`지금 커밋하면 재배포로 서버가 다시 켜지면서 진행 중인 경기 ${n}판이 끊깁니다. 계속할까요?`)) return;
                const out = await api('commit-pending', { force: true });
                toast(out.ok ? '커밋했습니다. 곧 재배포됩니다' : String(out.error), out.ok ? 'ok' : 'err');
                void refresh();
              },
            }, '강제 커밋 (경기 끊김)')
          : h('button', {
              class: 'btn warn',
              onclick: async () => {
                const out = await api('commit-pending', {});
                toast(out.ok ? '커밋했습니다. 곧 재배포됩니다' : String(out.error), out.ok ? 'ok' : 'err');
                void refresh();
              },
            }, '지금 커밋')),
      );
    }
    if (o.awaitingDeploy.length) {
      deployCard.append(
        h('p', {}, '저장됐지만 이 서버는 아직 옛 값을 씁니다. 재배포가 끝나면 적용됩니다.'),
        h('ul', { class: 'plain' }, ...o.awaitingDeploy.map((c) => h('li', {}, h('code', {}, c.path), ` ${fmt(c.from)} → ${fmt(c.to)}`))),
      );
    }
    if (!o.pendingDeploy?.length && !o.awaitingDeploy.length) deployCard.append(h('p', { class: 'empty' }, '없음. 서버가 쓰는 값과 저장된 값이 같습니다.'));

    const histCard = h('section', { class: 'card history' }, h('h2', {}, '이 서버에서 저장한 기록'));
    if (o.history.length === 0) histCard.append(h('p', { class: 'empty' }, '아직 없습니다. 서버가 다시 켜지면 비워집니다(커밋 기록은 GitHub 에 남음).'));
    for (const rec of o.history) {
      histCard.append(
        h(
          'div',
          { class: 'hist' },
          h('div', { class: 'hist-head' }, h('time', { datetime: rec.at }, timeAgo(rec.at)), rec.commit ? h('a', { href: rec.commit.url, target: '_blank', rel: 'noopener' }, `커밋 ${rec.commit.sha.slice(0, 7)}`) : null),
          rec.changes.length ? h('ul', { class: 'plain' }, ...rec.changes.slice(0, 8).map((c) => h('li', {}, h('span', { class: `dot ${c.scope}` }), h('code', {}, c.path), ` ${fmt(c.from)} → ${fmt(c.to)}`))) : null,
          rec.changes.length > 8 ? h('p', { class: 'note' }, `외 ${rec.changes.length - 8}개`) : null,
          h('p', { class: 'note' }, rec.result),
        ),
      );
    }
    el.replaceChildren(h('div', { class: 'ov-grid' }, roomCard, saveCard, deployCard, histCard));
  };

  async function refresh() {
    const o = await api<Overview>('overview');
    if (o.ok) draw(o);
  }
  void refresh();
  timer = window.setInterval(refresh, 5000);
  return { el, dispose: () => clearInterval(timer) };
}
