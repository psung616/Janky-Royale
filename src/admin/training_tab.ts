/**
 * 봇 유형·학습 탭 (RC-039).
 * - 유형 카드: 이름·비율·학습 목표·행동 성향·성격 영향 (bots.json types — 아래 저장 막대로 저장)
 * - 학습: 고른 유형을 GitHub Actions 에서 학습(공개 저장소라 무료). 저장된 설정(main)으로 돈다
 * - 실행 목록: 대기/진행/완료, 유형별 작업 상태. 끝나면 결과 비교(이전 두뇌 vs 새 두뇌) · 노드 그래프 · 적용
 */
import { BRAIN_ACTIONS, combineTuning, type BotType, type BrainNet, type BrainTuning, type TrainGoal } from '../core/bot_brain.ts';
import type { Json } from '../core/settings_scope.ts';
import { createBrainGraph } from './brain_graph.ts';
import { api, confirmDialog, h, timeAgo, toast } from './dom.ts';
import { ACTION_LABELS, GOAL_FIELDS, TRAIT_LABELS } from './schema.ts';
import { draftChanges, getAt, onDraftChange, setDraft, st } from './state.ts';

interface RunJob {
  type: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  step: string | null;
  url: string;
}
interface Run {
  id: number;
  requestId: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
  startedAt: string;
  updatedAt: string;
  url: string;
  jobs: RunJob[];
}
interface Stats {
  score: number;
  place: number;
  kills: number;
  damage: number;
  wins: number;
  zoneDeaths: number;
  engage: number;
  bots: number;
}
interface Report {
  kind: 'type' | 'default';
  typeId: string | null;
  typeName: string;
  goal: TrainGoal;
  settings: { gens: number; pop: number; matches: number };
  durationSec: number;
  before: Stats;
  after: Stats;
  improved: boolean;
  note: string;
  net: BrainNet;
}

const types = (): BotType[] => (getAt(st.draft!.bots, ['types']) as unknown as BotType[]) ?? [];
const savedTypes = (): BotType[] => (getAt(st.saved!.bots, ['types']) as unknown as BotType[]) ?? [];
const setTypes = (list: BotType[]) => setDraft('bots', ['types'], list as unknown as Json);

function runState(r: Run): { text: string; kind: 'wait' | 'run' | 'ok' | 'fail' } {
  if (r.status !== 'completed') return r.status === 'in_progress' ? { text: '학습 중', kind: 'run' } : { text: '대기 중', kind: 'wait' };
  return r.conclusion === 'success' ? { text: '완료', kind: 'ok' } : { text: r.conclusion === 'cancelled' ? '취소됨' : '실패', kind: 'fail' };
}

const mmss = (sec: number) => `${Math.floor(sec / 60)}분 ${Math.round(sec % 60)}초`;

export function renderTrainingTab(): { el: HTMLElement; dispose: () => void } {
  const el = h('div', { class: 'training' });
  const disposers: (() => void)[] = [];
  let samples: number[][] = [];
  let typeBrains: Record<string, { note: string | null }> = {};
  let available = true;
  let reason = '';
  let runs: Run[] = [];
  const openResults = new Map<string, Report[] | 'loading' | string>();
  let timer = 0;
  /** 카드의 칸을 움직여 바뀐 것이면 카드를 다시 그리지 않는다 (끌고 있는 슬라이더가 끊기지 않게) */
  let selfEdit = false;

  // ---------------- 유형 카드 ----------------
  const cards = h('div', { class: 'type-cards' });
  const slider = (label: string, help: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, fmt: (v: number) => string, savedVal: () => number | undefined) => {
    const id = `t-${Math.random().toString(36).slice(2, 9)}`;
    const input = h('input', { type: 'range', class: 'range', id, min, max, step });
    const out = h('output', { class: 'r-out', for: id });
    const row = h('div', { class: 'mini-row' }, h('label', { for: id, title: help }, label), input, out);
    input.value = String(get());
    out.textContent = fmt(get());
    if (savedVal() !== undefined && savedVal() !== get()) row.classList.add('changed');
    input.addEventListener('input', () => {
      set(Number(input.value));
      out.textContent = fmt(Number(input.value));
      row.classList.toggle('changed', savedVal() !== Number(input.value));
    });
    return row;
  };

  function renderCards() {
    const list = types();
    const total = list.reduce((s, t) => s + Math.max(0, t.share), 0) || 1;
    const savedList = savedTypes();
    cards.replaceChildren();
    list.forEach((t, idx) => {
      const saved = savedList.find((s) => s.id === t.id);
      const update = (fn: (x: BotType) => void) => {
        const next = structuredClone(types());
        fn(next[idx]!);
        selfEdit = true;
        setTypes(next);
      };
      const name = h('input', { type: 'text', class: 'txt type-name', value: t.name, maxlength: 16, 'aria-label': '유형 이름' });
      name.addEventListener('change', () => update((x) => (x.name = name.value.trim() || x.name)));
      const brain = typeBrains[t.id];
      const isNew = !saved;
      const card = h(
        'section',
        { class: 'card type-card' },
        h(
          'header',
          { class: 'tc-head' },
          name,
          h('code', {}, t.id),
          h('button', {
            class: 'link',
            title: '이 유형 지우기',
            onclick: async () => {
              if (await confirmDialog(`'${t.name}' 유형을 지울까요?`, h('p', {}, '저장하면 이 유형 봇은 다른 유형으로 나뉩니다. 학습된 두뇌는 따로 남습니다.'), '지우기', true)) setTypes(types().filter((_, i) => i !== idx));
            },
          }, '지우기'),
        ),
        h(
          'p',
          { class: 'note tc-brain' },
          isNew ? '새 유형 — 저장하면 기본 두뇌로 시작하고, 학습하면 자기 두뇌가 생깁니다.' : brain ? `학습된 자기 두뇌: ${brain.note ?? ''}` : '아직 자기 두뇌가 없어 기본 두뇌 + 아래 성향으로 움직입니다.',
          brain
            ? h('button', {
                class: 'link',
                onclick: async () => {
                  if (!(await confirmDialog(`'${t.name}'을 기본 두뇌로 되돌릴까요?`, h('p', {}, '학습된 이 유형 두뇌를 지우고 다음 경기부터 기본 두뇌를 씁니다.'), '되돌리기', true))) return;
                  const out = await api('training/reset', { type: t.id });
                  toast(out.ok ? String(out.message ?? '되돌렸습니다') : String(out.error), out.ok ? 'ok' : 'err');
                  void loadBrains();
                },
              }, ' 기본 두뇌로 되돌리기')
            : null,
        ),
        h('h3', {}, '비율', h('span', { class: 'h3-note' }, `지금 두뇌 봇의 ${Math.round((Math.max(0, t.share) / total) * 100)}%`)),
        slider('상대 비율', '유형끼리 비율. 합이 100 이 아니어도 됨', 0, 1, 0.05, () => t.share, (v) => update((x) => (x.share = v)), (v) => v.toFixed(2), () => saved?.share),
        h('h3', {}, '학습 목표', h('span', { class: 'h3-note' }, '학습할 때 무엇을 잘하면 점수를 줄지')),
        ...GOAL_FIELDS.map((g) => slider(g.label, g.help, 0, g.max, g.step, () => t.goal[g.key], (v) => update((x) => (x.goal[g.key] = v)), g.fmt, () => saved?.goal[g.key])),
        h('details', { class: 'tc-tuning' },
          h('summary', {}, '행동 성향·성격 영향 (학습 없이 바로)'),
          ...BRAIN_ACTIONS.map((a) =>
            slider(ACTION_LABELS[a] ?? a, '두뇌 점수에 더함', -15, 15, 0.5, () => t.tuning?.actionBias?.[a] ?? 0, (v) => update((x) => {
              x.tuning ??= {};
              x.tuning.actionBias = { ...(x.tuning.actionBias ?? {}), [a]: v };
            }), (v) => (v === 0 ? '그대로' : `${v > 0 ? '+' : ''}${v}`), () => saved?.tuning?.actionBias?.[a] ?? 0),
          ),
          ...(['aggression', 'caution'] as const).map((k) =>
            slider(`성격 영향: ${TRAIT_LABELS[k]}`, '전체 설정에 더함', 0, 15, 0.5, () => t.tuning?.personaStrength?.[k] ?? 0, (v) => update((x) => {
              x.tuning ??= {};
              x.tuning.personaStrength = { aggression: 0, caution: 0, ...(x.tuning.personaStrength ?? {}), [k]: v };
            }), (v) => String(v), () => saved?.tuning?.personaStrength?.[k] ?? 0),
          ),
        ),
      );
      cards.append(card);
    });
    const addBtn = h('button', {
      class: 'btn ghost add-type',
      onclick: () => {
        const n = types().length + 1;
        let id = `type${n}`;
        while (types().some((t) => t.id === id)) id += 'x';
        setTypes([...types(), { id, name: `새 유형 ${n}`, share: 0.2, tuning: { actionBias: {} }, goal: { placement: 0.4, kills: 0.4, damage: 0.004, zoneDeath: 0.3, minEngage: 0.3 } }]);
      },
    }, '+ 유형 추가');
    cards.append(h('div', { class: 'add-wrap' }, addBtn, h('p', { class: 'note' }, '유형을 고친 뒤 아래 저장 막대에서 저장하면 다음 경기부터 적용됩니다. 학습은 저장된 설정으로 돕니다.')));
  }

  // ---------------- 학습 시작 ----------------
  const trainBox = h('section', { class: 'card train-box' });
  function renderTrainBox() {
    const tr = (getAt(st.draft!.bots, ['training']) as { gens: number; pop: number; matches: number }) ?? { gens: 150, pop: 16, matches: 6 };
    const dirty = draftChanges().length > 0;
    const picks = new Map<string, HTMLInputElement>();
    const num = (label: string, key: 'gens' | 'pop' | 'matches', min: number, max: number) => {
      const inp = h('input', { type: 'number', class: 'num small', min, max, step: 1, value: tr[key] });
      inp.addEventListener('change', () => {
        const v = Math.round(Number(inp.value));
        if (v >= min && v <= max) setDraft('bots', ['training', key], v);
      });
      return h('label', { class: 'tb-num' }, label, inp);
    };
    // 대략 걸리는 시간: GitHub 기본 러너 4코어, 한 판 약 2초 (유형마다 동시에)
    const est = Math.round((tr.gens * tr.matches * 2) / 4 / 60 + 1.5);
    const kids: (Node | null)[] = [
      h('h2', {}, 'GitHub 에서 학습하기'),
      h('p', { class: 'note' }, '고른 유형마다 GitHub Actions 무료 서버가 동시에 학습합니다(공개 저장소라 무료). 게임 서버에는 영향이 없고, 끝나면 아래 목록에서 결과를 비교해 적용합니다.'),
      !available ? h('p', { class: 'warn-text' }, reason) : null,
      h('div', { class: 'tb-types' }, ...savedTypes().map((t) => {
        const cb = h('input', { type: 'checkbox', checked: true });
        picks.set(t.id, cb);
        return h('label', { class: 'chk-light' }, cb, t.name);
      })),
      h('div', { class: 'tb-nums' }, num('세대', 'gens', 1, 2000), num('개체', 'pop', 4, 64), num('세대당 판', 'matches', 1, 20), h('span', { class: 'note' }, `예상 약 ${est}분`)),
      h('div', { class: 'actions' },
        h('button', {
          class: 'btn primary',
          disabled: !available || dirty,
          title: dirty ? '바뀐 값을 먼저 저장하세요 (학습은 저장된 설정으로 돕니다)' : '',
          onclick: async () => {
            const list = [...picks].filter(([, cb]) => cb.checked).map(([id]) => id);
            if (list.length === 0) return toast('학습할 유형을 고르세요', 'warn');
            const names = savedTypes().filter((t) => list.includes(t.id)).map((t) => t.name).join(', ');
            if (!(await confirmDialog('학습을 시작할까요?', h('p', {}, `${names} — 세대 ${tr.gens}, 개체 ${tr.pop}, 세대당 ${tr.matches}판, 약 ${est}분. 저장된 설정으로 GitHub Actions 에서 돕니다.`), '학습 시작'))) return;
            const out = await api<{ requestId?: string }>('training/start', { types: list, gens: tr.gens, pop: tr.pop, matches: tr.matches });
            toast(out.ok ? `학습을 요청했습니다 (${out.requestId}). 몇 초 뒤 목록에 나타납니다` : String(out.error), out.ok ? 'ok' : 'err');
            setTimeout(() => void refreshRuns(), 4000);
          },
        }, '학습 시작'),
        dirty ? h('span', { class: 'note' }, '바뀐 값을 먼저 저장하세요') : null,
      ),
    ];
    trainBox.replaceChildren(...kids.filter((x): x is Node => x !== null));
  }

  // ---------------- 실행 목록·결과 ----------------
  const runsBox = h('section', { class: 'card runs-box' });
  function renderRuns() {
    runsBox.replaceChildren(h('h2', {}, '학습 기록'));
    if (!available) {
      runsBox.append(h('p', { class: 'empty' }, '학습을 쓸 수 없습니다.'));
      return;
    }
    if (runs.length === 0) {
      runsBox.append(h('p', { class: 'empty' }, '아직 없습니다. 위에서 학습을 시작하세요.'));
      return;
    }
    const nameOf = (id: string) => savedTypes().find((t) => t.id === id)?.name ?? id;
    for (const r of runs) {
      const s = runState(r);
      const elapsed = (new Date(r.status === 'completed' ? r.updatedAt : Date.now()).getTime() - new Date(r.startedAt).getTime()) / 1000;
      const row = h(
        'div',
        { class: 'run-row' },
        h('div', { class: 'run-head' },
          h('span', { class: `state ${s.kind}` }, s.text),
          h('b', {}, r.requestId),
          h('time', { datetime: r.createdAt }, timeAgo(r.createdAt)),
          h('span', { class: 'note' }, r.status === 'queued' ? '' : mmss(elapsed)),
          h('a', { href: r.url, target: '_blank', rel: 'noopener' }, 'GitHub 에서 보기'),
        ),
        r.jobs.length
          ? h('ul', { class: 'run-jobs' }, ...r.jobs.map((j) => h('li', {},
              h('span', { class: `dot-state is-${j.status === 'completed' ? (j.conclusion === 'success' ? 'ok' : 'fail') : j.status === 'in_progress' ? 'run' : 'wait'}` }),
              nameOf(j.type),
              h('span', { class: 'note' }, j.status === 'completed' ? (j.conclusion === 'success' ? ' 끝' : ' 실패') : j.step ? (j.step.startsWith('학습') ? ' 학습 중' : ` 준비 중 (${j.step})`) : ' 대기'),
            )))
          : null,
      );
      if (s.kind === 'ok') {
        const res = openResults.get(r.requestId);
        row.append(h('button', {
          class: 'btn ghost small',
          onclick: async () => {
            if (openResults.has(r.requestId)) openResults.delete(r.requestId);
            else {
              openResults.set(r.requestId, 'loading');
              renderRuns();
              const out = await api<{ reports?: Report[] }>(`training/results?id=${encodeURIComponent(r.requestId)}`);
              openResults.set(r.requestId, out.ok ? (out.reports ?? []) : String(out.error));
            }
            renderRuns();
          },
        }, res ? '결과 닫기' : '결과 보기'));
        if (res === 'loading') row.append(h('p', { class: 'note' }, '결과를 가져오는 중…'));
        else if (typeof res === 'string') row.append(h('p', { class: 'error-text' }, res));
        else if (res) row.append(renderReports(r.requestId, res));
      }
      runsBox.append(row);
    }
  }

  function renderReports(requestId: string, reports: Report[]): HTMLElement {
    if (reports.length === 0) return h('p', { class: 'empty' }, '결과 파일이 없습니다 (학습 중 오류일 수 있음 — GitHub 에서 기록을 보세요).');
    const box = h('div', { class: 'reports' });
    for (const rep of reports) {
      const rows: [string, (s: Stats) => string, (a: Stats, b: Stats) => number][] = [
        ['학습 점수', (s) => s.score.toFixed(3), (a, b) => b.score - a.score],
        ['평균 순위', (s) => s.place.toFixed(1), (a, b) => a.place - b.place],
        ['처치', (s) => s.kills.toFixed(2), (a, b) => b.kills - a.kills],
        ['딜', (s) => s.damage.toFixed(0), (a, b) => b.damage - a.damage],
        ['우승', (s) => String(s.wins), (a, b) => b.wins - a.wins],
        ['자기장 사망', (s) => `${(s.zoneDeaths * 100).toFixed(0)}%`, (a, b) => a.zoneDeaths - b.zoneDeaths],
        ['적이 보일 때 교전', (s) => `${(s.engage * 100).toFixed(0)}%`, () => 0],
      ];
      const table = h('table', { class: 'cmp' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, '지금 두뇌'), h('th', {}, '새 두뇌'))),
        h('tbody', {}, ...rows.map(([label, f, better]) => {
          const d = better(rep.before, rep.after);
          return h('tr', {}, h('th', {}, label), h('td', {}, f(rep.before)), h('td', { class: d > 1e-9 ? 'up' : d < -1e-9 ? 'down' : '' }, f(rep.after)));
        })),
      );
      const typeId = rep.typeId ?? 'default';
      const t = savedTypes().find((x) => x.id === rep.typeId);
      box.append(h('div', { class: 'report' },
        h('h3', {}, rep.typeName, h('span', { class: `badge ${rep.improved ? 'up' : 'same'}` }, rep.improved ? '나아짐' : '나아지지 않음')),
        h('p', { class: 'note' }, `세대 ${rep.settings.gens} · 개체 ${rep.settings.pop} · ${mmss(rep.durationSec)} · 처음 보는 맵 12판에서 같은 자리를 지금 두뇌/새 두뇌로 각각 맡겨 비교`),
        table,
        h('div', { class: 'actions' },
          h('button', { class: 'btn ghost small', onclick: () => showGraph(rep, t) }, '노드 그래프로 보기'),
          h('button', {
            class: rep.improved ? 'btn primary small' : 'btn ghost small',
            onclick: async () => {
              const body = h('div', {}, h('p', {}, `${rep.typeName} 봇이 다음 경기부터 새 두뇌로 판단합니다.`), !rep.improved ? h('p', { class: 'warn-text' }, '지금 두뇌보다 나아지지 않은 결과입니다. 그래도 적용할까요?') : null);
              if (!(await confirmDialog('새 두뇌를 적용할까요?', body, '적용', !rep.improved))) return;
              const out = await api('training/apply', { id: requestId, type: typeId });
              toast(out.ok ? String(out.message ?? '적용했습니다') : `${out.error}${out.errors ? ` — ${out.errors.join(', ')}` : ''}`, out.ok ? 'ok' : 'err');
              if (out.ok) void loadBrains();
            },
          }, '적용'),
        ),
      ));
    }
    return box;
  }

  function showGraph(rep: Report, t: BotType | undefined) {
    const graph = createBrainGraph();
    const base = getAt(st.saved!.bots, ['brainTuning']) as unknown as BrainTuning | undefined;
    graph.setTuning(combineTuning(base, t?.tuning));
    const dlg = h('dialog', { class: 'dlg wide' }, h('h2', {}, `${rep.typeName} 새 두뇌`), graph.el, h('div', { class: 'dlg-actions' }, h('button', { class: 'btn primary', onclick: () => close() }, '닫기')));
    const close = () => {
      graph.dispose();
      dlg.close();
      dlg.remove();
    };
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      close();
    });
    document.body.append(dlg);
    dlg.showModal();
    graph.setData(rep.net, samples);
  }

  async function refreshRuns() {
    const out = await api<{ available: boolean; reason?: string; runs: Run[] }>('training');
    if (!out.ok) return;
    available = out.available;
    reason = out.reason ?? '';
    runs = out.runs ?? [];
    renderTrainBox();
    renderRuns();
  }

  async function loadBrains() {
    const out = await api<{ brains: Record<string, { note: string | null }> }>('training/brains');
    if (out.ok) typeBrains = out.brains;
    renderCards();
  }

  el.append(
    h('p', { class: 'lead' }, '봇을 유형으로 나눠 유형마다 성향과 학습 목표를 정합니다. 학습은 GitHub 의 무료 서버에서 돌고, 결과를 비교한 뒤 마음에 들 때만 적용합니다.'),
    cards,
    trainBox,
    runsBox,
  );
  renderCards();
  renderTrainBox();
  renderRuns();
  void loadBrains();
  void refreshRuns();
  void api<{ samples: number[][] }>('brain/samples').then((s) => {
    if (s.ok) samples = s.samples;
  });
  // 되돌리기·저장·유형 추가/삭제 때 카드를 다시 그린다
  disposers.push(
    onDraftChange(() => {
      if (selfEdit) selfEdit = false;
      else renderCards();
      renderTrainBox();
    }),
  );
  timer = window.setInterval(() => {
    if (runs.some((r) => r.status !== 'completed') || runs.length === 0) void refreshRuns();
  }, 10_000);
  disposers.push(() => clearInterval(timer));
  return { el, dispose: () => disposers.forEach((d) => d()) };
}
