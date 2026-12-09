/**
 * 어드민 '음악' 탭 (RC-051): 페이지마다(첫 화면·회원 메인·대기실) 나올 배경음악을 고른다.
 * 값은 data/match.json `audio.bgm` — '다음 경기' 범위라 저장하면 재배포 없이 서버가 /api/status 로 모든 접속자에게 알려 준다.
 * 미리 듣기는 게임과 같은 합성 코드(src/client/music.ts)를 이 페이지에서 바로 튼다.
 */
import { BGM_PAGES, MUSIC_TRACKS, cleanBgm, type BgmPage } from '../core/music_catalog.ts';
import { MusicPlayer } from '../client/music.ts';
import { h } from './dom.ts';
import { getAt, onDraftChange, setDraft, st } from './state.ts';

let audio: { ctx: AudioContext; out: GainNode } | null = null;
let player: MusicPlayer | null = null;

function preview(id: string | null): void {
  if (id && !audio) {
    const ctx = new AudioContext();
    const out = ctx.createGain();
    out.gain.value = 0.7;
    out.connect(ctx.destination);
    audio = { ctx, out };
  }
  if (audio?.ctx.state === 'suspended') void audio.ctx.resume();
  player ??= new MusicPlayer(() => audio);
  player.play(id);
}

export function renderMusicTab(): { el: HTMLElement; dispose: () => void } {
  const el = h('div', { class: 'music-tab' });
  const draftBgm = () => cleanBgm(getAt(st.draft?.match, ['audio', 'bgm']));
  const savedBgm = () => cleanBgm(getAt(st.saved?.match, ['audio', 'bgm']));
  const playBtns: { id: string; btn: HTMLButtonElement }[] = [];

  const refreshPlay = () => {
    for (const p of playBtns) {
      const on = player?.current === p.id;
      p.btn.textContent = on ? '■ 멈춤' : '▶ 미리 듣기';
      p.btn.setAttribute('aria-pressed', String(on));
    }
  };
  const playBtn = (getId: () => string) => {
    const btn = h('button', { type: 'button', class: 'btn ghost small', 'aria-pressed': 'false' }, '▶ 미리 듣기') as HTMLButtonElement;
    const entry = { id: '', btn };
    btn.addEventListener('click', () => {
      const id = getId();
      entry.id = id;
      preview(player?.current === id ? null : id);
      refreshPlay();
    });
    playBtns.push(entry);
    return { btn, entry };
  };

  // 페이지별 선택
  const rows = BGM_PAGES.map((page) => {
    const select = h('select', { class: 'txt', id: `bgm-${page.id}`, 'aria-label': `${page.name} 배경음악` }) as HTMLSelectElement;
    for (const t of MUSIC_TRACKS) select.append(h('option', { value: t.id }, t.name));
    select.append(h('option', { value: 'none' }, '음악 없음'));
    select.addEventListener('change', () => {
      const cur = draftBgm();
      cur[page.id as BgmPage] = select.value;
      setDraft('match', ['audio'], { bgm: cur });
    });
    const { btn, entry } = playBtn(() => select.value);
    const row = h(
      'div',
      { class: 'row' },
      h('label', { class: 'r-label', for: `bgm-${page.id}` }, h('span', { class: 'r-name' }, page.name)),
      h('div', { class: 'r-input music-pick' }, select, btn),
      h('div', { class: 'r-side' }, h('span', { class: 'chip live' }, '바로 적용')),
    );
    return { page, select, row, entry };
  });

  const sync = () => {
    const d = draftBgm();
    const s = savedBgm();
    for (const r of rows) {
      r.select.value = d[r.page.id];
      r.entry.id = d[r.page.id];
      r.row.classList.toggle('changed', d[r.page.id] !== s[r.page.id]);
    }
    refreshPlay();
  };

  // 곡 목록 (설명 + 미리 듣기)
  const list = h(
    'div',
    { class: 'music-list' },
    ...MUSIC_TRACKS.map((t) => {
      const { btn } = playBtn(() => t.id);
      return h('div', { class: 'music-item' }, h('div', {}, h('b', {}, t.name), h('p', { class: 'muted' }, t.desc)), btn);
    }),
  );

  el.append(
    h(
      'section',
      { class: 'card' },
      h('h2', {}, '페이지별 배경음악'),
      h('p', { class: 'muted' }, '저장하면 재배포 없이 모든 접속자에게 적용됩니다 — 첫 화면·회원 메인·대기실에 들어갈 때 새 선택을 받아 옵니다(게스트 첫 화면은 30초마다). 경기 중에는 음악이 나오지 않습니다. 음악은 파일이 아니라 코드로 합성합니다.'),
      ...rows.map((r) => r.row),
    ),
    h('section', { class: 'card' }, h('h2', {}, '곡 목록'), list),
  );
  sync();
  const off = onDraftChange(sync);
  return {
    el,
    dispose: () => {
      off();
      preview(null);
    },
  };
}
