/**
 * 봇 두뇌(MLP) 탭 (RC-037): 두뇌 봇 비율·실력 폭, 행동 성향 손잡이, 성격 영향, 두뇌 정보·가중치 교체.
 * '예상 행동' 막대는 서버가 최근 경기에서 모은 실제 봇 상황(입력 표본)에 지금 손잡이를 적용해 브라우저에서 바로 계산한다.
 * 새 손잡이: core bot_brain.ts 의 BrainTuning·applyTuning 에 더하면 아래 '그 밖의 손잡이'에 자동으로 입력칸이 생긴다.
 */
import { applyTuning, argmax, BRAIN_ACTIONS, BRAIN_INPUTS, forward, type BrainNet, type BrainTuning, type Persona } from '../core/bot_brain.ts';
import type { Json } from '../core/settings_scope.ts';
import { createBrainGraph } from './brain_graph.ts';
import { api, confirmDialog, download, h, toast } from './dom.ts';
import { renderEditor, scopeChip } from './editor.ts';
import { ACTION_HELP, ACTION_LABELS, TRAIT_LABELS } from './schema.ts';
import { getAt, onDraftChange, setDraft, st } from './state.ts';

interface BrainInfo {
  ok: boolean;
  loaded: boolean;
  note: string | null;
  layers: { inSize: number; outSize: number; meanAbsW: number }[];
  params: number;
  inputs: string[];
  actions: string[];
  personaEffects: Record<string, Record<string, number>>;
  net: BrainNet | null;
  stats: { state: string; matchTime: number | null; brainBots: number; ruleBots: number; actions: Record<string, number>; actionsSeen: Record<string, number>; samples: number };
}

const IDX = {
  seen: BRAIN_INPUTS.indexOf('enemySeen'),
  aggression: BRAIN_INPUTS.indexOf('aggression'),
  caution: BRAIN_INPUTS.indexOf('caution'),
  skill: BRAIN_INPUTS.indexOf('skill'),
};
const BIAS_RANGE = 15;

const tuningOf = (files: typeof st.saved): BrainTuning => (getAt(files!.bots, ['brainTuning']) as unknown as BrainTuning) ?? { actionBias: {}, personaStrength: { aggression: 0, caution: 0 } };

/** 표본에 손잡이를 적용한 행동 분포 (전체 · 적이 보일 때) */
function distribution(net: BrainNet, samples: number[][], tuning: BrainTuning) {
  const all = new Array<number>(BRAIN_ACTIONS.length).fill(0);
  const seen = new Array<number>(BRAIN_ACTIONS.length).fill(0);
  let nSeen = 0;
  for (const obs of samples) {
    const persona: Persona = { aggression: obs[IDX.aggression]!, caution: obs[IDX.caution]!, skill: obs[IDX.skill]! };
    const a = argmax(applyTuning(forward(net, obs), tuning, persona));
    all[a]!++;
    if (obs[IDX.seen] === 1) {
      seen[a]!++;
      nSeen++;
    }
  }
  const pct = (v: number[], n: number) => v.map((x) => (n > 0 ? (x / n) * 100 : 0));
  return { all: pct(all, samples.length), seen: pct(seen, nSeen), nSeen };
}

function slider(opts: { label: string; help?: string; min: number; max: number; step: number; get: () => number; set: (v: number) => void; format: (v: number) => string; path: string[] }) {
  const id = `s-${opts.path.join('-')}`;
  const input = h('input', { type: 'range', id, min: opts.min, max: opts.max, step: opts.step, class: 'range' });
  const out = h('output', { for: id, class: 'r-out' });
  const was = h('span', { class: 'was' });
  const row = h(
    'div',
    { class: 'row slider-row' },
    h('label', { class: 'r-label', for: id }, h('span', { class: 'r-name' }, opts.label), opts.help ? h('span', { class: 'r-help' }, opts.help) : null),
    h('div', { class: 'control' }, input, out),
    h('div', { class: 'r-side' }, scopeChip('bots', opts.path)),
    h('div', { class: 'r-was' }, was),
  );
  input.addEventListener('input', () => opts.set(Number(input.value)));
  const update = () => {
    const v = opts.get();
    if (document.activeElement !== input) input.value = String(v);
    out.textContent = opts.format(v);
    const orig = getAt(st.saved!.bots, opts.path);
    const changed = JSON.stringify(orig) !== JSON.stringify(getAt(st.draft!.bots, opts.path));
    row.classList.toggle('changed', changed);
    was.textContent = changed ? `저장된 값 ${opts.format(Number(orig ?? 0))}` : '';
  };
  return { row, update };
}

export function renderBrainTab(): { el: HTMLElement; dispose: () => void } {
  const el = h('div', { class: 'brain' });
  const updaters: (() => void)[] = [];
  const disposers: (() => void)[] = [];
  let info: BrainInfo | null = null;
  let samples: number[][] = [];
  const graph = createBrainGraph();
  disposers.push(() => graph.dispose());
  updaters.push(() => graph.setTuning(tuningOf(st.draft)));

  // ---------- 예상 행동 (이 탭의 주인공) ----------
  const forecast = h('section', { class: 'forecast', 'aria-live': 'polite' });
  const renderForecast = () => {
    forecast.replaceChildren();
    forecast.append(h('h2', {}, '예상 행동'));
    if (!info?.net) {
      forecast.append(h('p', { class: 'empty' }, '학습된 두뇌가 없어 모든 봇이 규칙 AI 로 움직입니다. 아래에서 학습한 가중치 파일을 올리세요.'));
      return;
    }
    if (samples.length < 50) {
      forecast.append(h('p', { class: 'empty' }, '아직 표본이 없습니다. 경기가 한 판 진행되면 실제 봇 상황으로 손잡이 효과를 미리 계산해 보여 줍니다.'));
      return;
    }
    const before = distribution(info.net, samples, tuningOf(st.saved));
    const after = distribution(info.net, samples, tuningOf(st.draft));
    const block = (title: string, b: number[], a: number[], n: number) => {
      const list = h('div', { class: 'bars' });
      BRAIN_ACTIONS.forEach((act, i) => {
        const diff = a[i]! - b[i]!;
        list.append(
          h(
            'div',
            { class: 'bar', title: ACTION_HELP[act] },
            h('span', { class: 'b-name' }, ACTION_LABELS[act] ?? act),
            h('span', { class: 'b-track' }, h('i', { class: 'b-before', style: `width:${b[i]!.toFixed(1)}%` }), h('i', { class: 'b-after', style: `width:${a[i]!.toFixed(1)}%` })),
            h('span', { class: 'b-val' }, `${a[i]!.toFixed(0)}%`),
            h('span', { class: `b-diff ${Math.abs(diff) < 0.5 ? 'same' : diff > 0 ? 'up' : 'down'}` }, Math.abs(diff) < 0.5 ? '' : `${diff > 0 ? '+' : ''}${diff.toFixed(0)}`),
          ),
        );
      });
      return h('div', { class: 'fc-block' }, h('h3', {}, title, h('span', { class: 'fc-n' }, `상황 ${n.toLocaleString()}개`)), list);
    };
    forecast.append(
      h('p', { class: 'fc-lead' }, '최근 경기에서 두뇌 봇이 실제로 마주친 상황에 지금 손잡이를 적용했을 때 고르는 행동입니다. 옅은 막대는 저장된 값, 진한 막대는 지금 고친 값.'),
      h('div', { class: 'fc-grid' }, block('적이 보일 때', before.seen, after.seen, before.nSeen), block('전체', before.all, after.all, samples.length)),
    );
  };
  updaters.push(renderForecast);

  // ---------- 비율·실력 ----------
  const share = slider({
    label: '두뇌 봇 비율',
    help: '나머지는 예전 규칙 AI. 0% = 전부 규칙 AI',
    min: 0,
    max: 1,
    step: 0.05,
    path: ['brainShare'],
    get: () => Number(getAt(st.draft!.bots, ['brainShare']) ?? 1),
    set: (v) => setDraft('bots', ['brainShare'], v),
    format: (v) => `${Math.round(v * 100)}%`,
  });
  const spread = slider({
    label: '실력 폭',
    help: '두뇌 봇마다 조준 오차·반응 시간을 ×(1−폭)~×(1+폭)로 다르게. 평균 난이도는 같다',
    min: 0,
    max: 0.9,
    step: 0.05,
    path: ['skillAimSpread'],
    get: () => Number(getAt(st.draft!.bots, ['skillAimSpread']) ?? 0),
    set: (v) => setDraft('bots', ['skillAimSpread'], v),
    format: (v) => `±${Math.round(v * 100)}%`,
  });
  updaters.push(share.update, spread.update);

  // ---------- 행동 성향 ----------
  const biasRows = BRAIN_ACTIONS.map((act) => {
    const path = ['brainTuning', 'actionBias', act];
    const s = slider({
      label: ACTION_LABELS[act] ?? act,
      help: ACTION_HELP[act],
      min: -BIAS_RANGE,
      max: BIAS_RANGE,
      step: 0.5,
      path,
      get: () => Number(getAt(st.draft!.bots, path) ?? 0),
      set: (v) => setDraft('bots', path, v),
      format: (v) => (v === 0 ? '그대로' : `${v > 0 ? '+' : ''}${v}`),
    });
    updaters.push(s.update);
    return s.row;
  });

  // ---------- 성격 영향 ----------
  const traitRows = (['aggression', 'caution'] as const).map((trait) => {
    const path = ['brainTuning', 'personaStrength', trait];
    const s = slider({
      label: TRAIT_LABELS[trait]!,
      help: '',
      min: 0,
      max: BIAS_RANGE,
      step: 0.5,
      path,
      get: () => Number(getAt(st.draft!.bots, path) ?? 0),
      set: (v) => setDraft('bots', path, v),
      format: (v) => (v === 0 ? '배운 그대로' : `${v}`),
    });
    updaters.push(s.update);
    return { trait, row: s.row };
  });
  const traitHelp = h('p', { class: 'note' });

  // ---------- 그 밖의 손잡이 (나중에 늘어날 자리) ----------
  const extra = h('div', { class: 'extra' });
  const renderExtra = () => {
    const tuning = getAt(st.draft!.bots, ['brainTuning']);
    const keys = tuning && typeof tuning === 'object' && !Array.isArray(tuning) ? Object.keys(tuning).filter((k) => k !== 'actionBias' && k !== 'personaStrength') : [];
    extra.replaceChildren();
    if (keys.length === 0) return;
    extra.append(h('h3', {}, '그 밖의 손잡이'));
    for (const k of keys) {
      const ed = renderEditor('bots', ['brainTuning', k]);
      disposers.push(ed.dispose);
      extra.append(h('div', { class: 'extra-item' }, h('code', {}, k), ed.el));
    }
  };

  // ---------- 두뇌 정보 ----------
  const infoBox = h('section', { class: 'card info' });
  const renderInfo = () => {
    infoBox.replaceChildren(h('h2', {}, '지금 두뇌'));
    if (!info) return;
    if (!info.loaded) infoBox.append(h('p', { class: 'empty' }, '학습된 가중치가 없습니다.'));
    else {
      const shape = [info.layers[0]?.inSize ?? 0, ...info.layers.map((l) => l.outSize)].join(' → ');
      infoBox.append(
        h(
          'dl',
          { class: 'facts' },
          h('dt', {}, '구조'),
          h('dd', {}, `${shape} (입력 → 은닉 → 행동)`),
          h('dt', {}, '가중치'),
          h('dd', {}, `${info.params.toLocaleString()}개`),
          h('dt', {}, '학습 기록'),
          h('dd', { class: 'note-text' }, info.note ?? '없음'),
        ),
      );
    }
    const s = info.stats;
    const total = Object.values(s.actions).reduce((a, b) => a + b, 0);
    infoBox.append(
      h('h3', {}, s.state === 'match' ? `진행 중인 경기 (${s.matchTime ?? 0}초)` : '지난 경기'),
      total === 0
        ? h('p', { class: 'empty' }, '아직 기록이 없습니다.')
        : h(
            'p',
            { class: 'live-mix' },
            `살아 있는 두뇌 봇 ${s.brainBots}명, 규칙 봇 ${s.ruleBots}명. 고른 행동: `,
            ...BRAIN_ACTIONS.filter((a) => s.actions[a]).map((a) => h('span', { class: 'mix' }, `${ACTION_LABELS[a]} ${((s.actions[a]! / total) * 100).toFixed(0)}%`)),
          ),
    );
    const file = h('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', id: 'brain-file' });
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      if (!f) return;
      let json: unknown;
      try {
        json = JSON.parse(await f.text());
      } catch {
        toast('JSON 파일이 아닙니다', 'err');
        return;
      }
      const net = json as BrainNet;
      const ok = await confirmDialog(
        '두뇌 가중치를 바꿀까요?',
        h('div', {}, h('p', {}, `${f.name} (${Math.round(f.size / 1024)}KB)`), h('p', { class: 'note-text' }, net?.note ?? '학습 기록 없음'), h('p', {}, '다음 경기부터 모든 두뇌 봇이 이 가중치로 판단합니다.')),
        '바꾸기',
      );
      file.value = '';
      if (!ok) return;
      const out = await api('brain', { net: json });
      toast(out.ok ? String(out.message ?? '바꿨습니다') : `${out.error}${out.errors ? ` — ${out.errors.join(', ')}` : ''}`, out.ok ? 'ok' : 'err');
      if (out.ok) await reload();
    });
    infoBox.append(
      h(
        'div',
        { class: 'actions' },
        h('label', { class: 'btn ghost', for: 'brain-file', tabindex: 0, onkeydown: (e: Event) => (e as KeyboardEvent).key === 'Enter' && file.click() }, '학습한 가중치 올리기'),
        file,
        h('button', {
          class: 'btn ghost',
          disabled: !info.loaded,
          onclick: async () => {
            const out = await api<{ ok: boolean; files: Record<string, string> }>('export');
            if (out.ok) download('bot_brain.json', out.files['data/bot_brain.json']!);
          },
        }, '지금 가중치 내려받기'),
      ),
      h('p', { class: 'note' }, '학습은 서버가 아니라 PC 에서 합니다: npm run train:bots → 만들어진 data/bot_brain.json 을 여기서 올리기.'),
    );
  };

  const updateTraitHelp = () => {
    const eff = info?.personaEffects ?? {};
    const say = (trait: string) =>
      `${TRAIT_LABELS[trait]}이 높은 봇은 ${Object.entries(eff[trait] ?? {})
        .map(([a, d]) => `${ACTION_LABELS[a]} ${d > 0 ? '↑' : '↓'}`)
        .join(', ')}, 낮은 봇은 반대`;
    traitHelp.textContent = `${say('aggression')}. ${say('caution')}. 값이 클수록 봇마다 차이가 커집니다.`;
  };

  el.append(
    graph.el,
    h(
      'div',
      { class: 'brain-grid' },
      forecast,
      h(
        'div',
        { class: 'brain-controls' },
        h('section', { class: 'card' }, h('h2', {}, '비율과 실력'), share.row, spread.row),
        h('section', { class: 'card' }, h('h2', {}, '행동 성향'), h('p', { class: 'note' }, '두뇌가 매긴 행동 점수에 더합니다. 점수 차이는 보통 5 안팎이라 ±5 면 눈에 띄게 바뀝니다. 학습을 다시 하지 않아도 됩니다.'), ...biasRows),
        h('section', { class: 'card' }, h('h2', {}, '성격 영향'), traitHelp, ...traitRows.map((t) => t.row), extra),
        infoBox,
      ),
    ),
  );

  const refresh = () => updaters.forEach((u) => u());
  disposers.push(onDraftChange(refresh));

  async function reload() {
    const [i, s] = await Promise.all([api<BrainInfo & { ok: boolean }>('brain'), api<{ ok: boolean; samples: number[][] }>('brain/samples')]);
    if (i.ok) info = i;
    if (s.ok) samples = s.samples;
    graph.setData(info?.net ?? null, samples);
    renderInfo();
    renderExtra();
    updateTraitHelp();
    refresh();
  }
  void reload();
  return { el, dispose: () => disposers.forEach((d) => d()) };
}

