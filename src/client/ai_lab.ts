/**
 * 회원 메인 화면 'AI 연구소' 탭 (RC-110, 사용자 요청: 봇에 실제 머신러닝을 썼다는 걸 게임 안에서도 보여 주기).
 * - 두뇌 체험: 실제 경기에서 봇이 겪은 상황(ai_lab_samples.json)을 지금 게임의 두뇌(DATA.brain)에 넣어 행동 확률을 바로 계산
 * - 학습 방법 3가지·성능·이력: 사실 그대로 (수치 출처는 docs/areas/bots.md §4·§5, 자세한 글은 docs/ai_bots.md)
 * 수치를 바꾸면 docs/ai_bots.md·README 'AI 봇' 과 같이 고칠 것.
 */
import { ACTION_LABELS } from '../admin/action_labels.ts';
import { BRAIN_ACTIONS, BRAIN_INPUTS, forwardAll, type BrainNet } from '../core/bot_brain.ts';
import { DATA } from '../core/data.ts';
import { escapeHtml } from './hud.ts';
import SAMPLES from './ai_lab_samples.json';

const REPO_DOC = 'https://github.com/psung616/Janky-Royale/blob/main/docs/ai_bots.md';
const IDX = Object.fromEntries(BRAIN_INPUTS.map((n, i) => [n, i])) as Record<string, number>;

/** 화면에서 바꿔 볼 수 있는 입력 (나머지는 실제 상황 그대로) */
const SLIDERS: { key: string; label: string; enemyOnly?: boolean }[] = [
  { key: 'hp', label: '내 체력' },
  { key: 'enemyHp', label: '적 체력', enemyOnly: true },
  { key: 'enemyDist', label: '적과의 거리', enemyOnly: true },
  { key: 'aggression', label: '성격: 공격성' },
  { key: 'caution', label: '성격: 신중함' },
];

/** 학습 방법 — 지금 게임에 쓰는 것과 시험만 한 것을 구분한다 */
const METHODS: { name: string; tag: string; on: boolean; text: string }[] = [
  {
    name: '지도학습 (따라 하기)',
    tag: '사용 중 — 균형형·생존형 봇 (70%)',
    on: true,
    text: '규칙으로 움직이는 봇이 상황마다 고른 행동을 정답으로 삼아, 신경망이 같은 판단을 하도록 교차 엔트로피를 줄였습니다(Adam). 기본 두뇌가 이 결과이고, 균형형·생존형 봇이 씁니다.',
  },
  {
    name: '유전 알고리즘 (진화)',
    tag: '시험 — 탈락',
    on: false,
    text: '가중치를 조금씩 바꾼 후보 8개를 세대마다 12판씩 싸우게 해 잘한 쪽을 남겼습니다(150세대). 50명 경기는 운이 커서 점수 차이가 잡음에 묻혔고, 돌격만 하거나 도망만 치는 쪽으로 흘러 채택하지 않았습니다.',
  },
  {
    name: '강화학습 PPO (PyTorch)',
    tag: '사용 중 — 공격형 봇 (30%)',
    on: true,
    text: '봇이 직접 경기하며 받은 보상으로 정책을 고치는 PPO 를 구현했습니다(Node 가 진짜 게임 규칙으로 경기를 돌리고 Python 이 학습). 보상은 평가 점수(순위·처치·피해)를 시간에 나눈 것. 기본 두뇌에서 출발해 300반복(경기 약 3,600판) 학습한 두뇌가 처음 보는 48판에서 점수 1.108 vs 0.991·판당 처치 1.06 vs 0.86 으로 이겼지만 평균 순위는 26.9 vs 25.2 로 나빠져(더 공격적), 공격형 봇에만 채택했습니다(순위는 규칙 봇보다도 나쁨). PPO 학습 5번 중 4번은 채택하지 않았습니다.',
  },
];

/** 처음 보는 24판(두뇌 봇 반·규칙 봇 반), 2026-12-11 bench */
const BENCH = { brain: { score: 1.083, place: 24.4, kills: 0.98, wins: 13 }, rule: { score: 0.875, place: 26.6, kills: 0.69, wins: 11 }, games: 24 };

const HISTORY: [string, string][] = [
  ['RC-036', '첫 두뇌 — 상황 27개 → 행동 8종. 1차 학습은 순위 위주 점수라 "보이면 도망"만 배워 실패, 처치·피해 비중을 올려 2차에 채택'],
  ['RC-073', '장비·자세 입력을 더해 상황 33개 → 행동 10종(앉아서 싸우기·엎드려 버티기), 50명 경기로 다시 학습'],
  ['RC-108', '숨은 적 기억 입력 2개(마지막 본 자리까지 거리·지난 시간) → 35개. 아직 가중치 0 — 쫓아가기는 규칙'],
  ['RC-109', 'PPO 강화학습 도구(Python+PyTorch) 구현, 첫 실험 3회 — 차이가 잡음 수준이라 채택 안 함'],
  ['RC-111', 'PPO 보상을 평가 점수와 같게 바꾸고 300반복 학습 → 공격형 봇(30%) 두뇌로 채택. 실제 게임 구성에서 공격형 점수 0.990 → 1.206, 판당 처치 0.93 → 1.19'],
];

function paramCount(net: BrainNet): number {
  return net.layers.reduce((s, L) => s + L.w.length + L.b.length, 0);
}

function softmax(v: number[]): number[] {
  const m = Math.max(...v);
  const e = v.map((x) => Math.exp(x - m));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
}

/** 체험에서 고를 수 있는 두뇌 — 기본(지도학습)과 공격형 유형 두뇌(PPO, RC-111) */
function brainChoices(): { id: string; label: string; net: BrainNet }[] {
  const out: { id: string; label: string; net: BrainNet }[] = [];
  if (DATA.brain) out.push({ id: 'base', label: '기본 두뇌 (지도학습)', net: DATA.brain });
  const ag = DATA.typeBrains.aggressive;
  if (ag) out.push({ id: 'aggressive', label: '공격형 두뇌 (PPO 강화학습)', net: ag });
  return out;
}

export function mountAiLab(pane: HTMLElement): () => void {
  const choices = brainChoices();
  let net: BrainNet | null = choices[0]?.net ?? null;
  const sizes = net ? [net.layers[0]!.inSize, ...net.layers.map((L) => L.outSize)] : [];
  pane.innerHTML = `
    <div class="ai-lab">
      <header class="pane-head"><h2>AI 연구소</h2></header>
      <section class="card ai-hero">
        <h3>이 게임의 봇은 직접 학습시킨 신경망으로 판단합니다</h3>
        <p>봇은 0.2초마다 지금 상황을 숫자 ${BRAIN_INPUTS.length}개로 바꿔 작은 신경망(MLP)에 넣고, 나온 점수가 가장 높은 행동 하나를 고릅니다. 걷기·조준·사격 같은 몸 움직임은 코드가 하고, 신경망은 <b>무엇을 할지</b>를 정합니다. 계산은 라이브러리 없이 TypeScript 로 직접 짰고, 서버와 이 화면이 같은 코드를 씁니다.</p>
        <ul class="ai-chips">
          <li><b>${sizes.join(' → ') || '—'}</b><span>층 크기</span></li>
          <li><b>${net ? paramCount(net).toLocaleString() : '—'}</b><span>학습된 숫자(가중치)</span></li>
          <li><b>${BRAIN_ACTIONS.length}</b><span>고를 수 있는 행동</span></li>
          <li><b>0.2초</b><span>판단 간격</span></li>
        </ul>
      </section>
      <section class="card ai-try">
        <h3>두뇌 체험 — 실제 경기의 상황을 넣어 보기</h3>
        <div class="ai-brains" role="group" aria-label="두뇌">${choices.map((c, i) => `<button type="button" class="ai-bb${i === 0 ? ' on' : ''}" data-b="${c.id}">${escapeHtml(c.label)}</button>`).join('')}</div>
        <div class="ai-scen" role="group" aria-label="상황"></div>
        <p class="note ai-scen-note"></p>
        <div class="ai-body">
          <div class="ai-left">
            <canvas class="ai-net" aria-label="신경망 신호 흐름"></canvas>
            <div class="ai-sliders"></div>
          </div>
          <ol class="ai-bars" aria-label="행동 확률"></ol>
        </div>
        <p class="note">확률은 두뇌 점수의 소프트맥스(봇 유형 손잡이는 빼고 계산) — 실제 게임은 가장 높은 것을 고른다. 왼쪽 그림: 입력 ${BRAIN_INPUTS.length}개 → 은닉 32 → 은닉 32 → 행동 ${BRAIN_ACTIONS.length}개. 밝은 점 = 이 상황에서 크게 켜진 뉴런, 초록 선 = 다음 뉴런을 키운 연결, 주황 선 = 줄인 연결(강한 것만).</p>
      </section>
      <section class="card">
        <h3>어떻게 학습했나 — 세 가지 방법을 같은 기준으로 비교</h3>
        <ul class="ai-methods">
          ${METHODS.map((m) => `<li class="${m.on ? 'on' : ''}"><div><b>${escapeHtml(m.name)}</b><span class="ai-tag">${escapeHtml(m.tag)}</span></div><p>${escapeHtml(m.text)}</p></li>`).join('')}
        </ul>
        <p class="note">비교 기준: 학습에 쓰지 않은 경기에서 두뇌 봇 반·규칙 봇 반으로 싸워 순위·처치·피해를 합친 점수. 지금 두뇌보다 확실히 나을 때만 바꿉니다.</p>
      </section>
      <section class="card">
        <h3>성능 — 처음 보는 ${BENCH.games}판, 기본 두뇌 봇 vs 규칙 봇</h3>
        <table class="ai-table">
          <thead><tr><th></th><th>점수</th><th>평균 순위</th><th>판당 처치</th><th>우승</th></tr></thead>
          <tbody>
            <tr class="on"><th>신경망 봇</th><td>${BENCH.brain.score.toFixed(3)}</td><td>${BENCH.brain.place}</td><td>${BENCH.brain.kills}</td><td>${BENCH.brain.wins}판</td></tr>
            <tr><th>규칙 봇</th><td>${BENCH.rule.score.toFixed(3)}</td><td>${BENCH.rule.place}</td><td>${BENCH.rule.kills}</td><td>${BENCH.rule.wins}판</td></tr>
          </tbody>
        </table>
        <p class="note">50명 경기(장비·보급상자 켬), 2026-12-11 측정. 순위는 낮을수록 좋음. 공격형 PPO 두뇌는 같은 방식 bench 에서 점수 1.131 · 순위 26.8 · 처치 1.10 (그 판의 규칙 봇 순위 24.2 — 점수·처치는 높고 순위는 나쁨).</p>
      </section>
      <section class="card">
        <h3>학습 이력</h3>
        <ol class="ai-history">${HISTORY.map(([id, t]) => `<li><b>${id}</b><span>${escapeHtml(t)}</span></li>`).join('')}</ol>
        <p class="note">자세한 과정(실패한 시도와 원인 분석 포함): <a href="${REPO_DOC}" target="_blank" rel="noopener">GitHub 문서 docs/ai_bots.md</a></p>
      </section>
    </div>`;

  const scenEl = pane.querySelector<HTMLElement>('.ai-scen')!;
  const scenNote = pane.querySelector<HTMLElement>('.ai-scen-note')!;
  const canvas = pane.querySelector<HTMLCanvasElement>('.ai-net')!;
  const slidersEl = pane.querySelector<HTMLElement>('.ai-sliders')!;
  const barsEl = pane.querySelector<HTMLOListElement>('.ai-bars')!;
  if (!net) {
    pane.querySelector('.ai-body')!.innerHTML = '<p class="note">두뇌 파일이 비어 있어 체험할 수 없습니다.</p>';
    return () => {};
  }

  const samples = SAMPLES.samples;
  let base: number[] = samples[0]!.obs.slice();
  let obs: number[] = base.slice();

  scenEl.innerHTML = samples.map((s, i) => `<button type="button" class="ai-sb${i === 0 ? ' on' : ''}" data-i="${i}">${escapeHtml(s.label)}</button>`).join('');
  barsEl.innerHTML = BRAIN_ACTIONS.map((a) => `<li data-a="${a}"><span class="ai-bl">${escapeHtml(ACTION_LABELS[a] ?? a)}</span><span class="ai-bt"><i></i></span><span class="ai-bv"></span></li>`).join('');
  slidersEl.innerHTML = SLIDERS.map(
    (s) => `<label class="ai-sl" data-k="${s.key}"><span>${escapeHtml(s.label)}</span><input type="range" min="0" max="1" step="0.01"><output></output></label>`,
  ).join('');

  const fmt = (k: string, v: number) => (k === 'hp' || k === 'enemyHp' ? String(Math.round(v * 100)) : k === 'enemyDist' ? `${Math.round(v * DATA.bots.viewRange)}m` : v.toFixed(2));

  function syncSliders(): void {
    const seen = obs[IDX.enemySeen!] === 1;
    for (const lab of slidersEl.querySelectorAll<HTMLLabelElement>('.ai-sl')) {
      const k = lab.dataset.k!;
      const def = SLIDERS.find((s) => s.key === k)!;
      const input = lab.querySelector('input')!;
      const off = def.enemyOnly === true && !seen;
      input.disabled = off;
      lab.classList.toggle('off', off);
      input.value = String(obs[IDX[k]!]);
      lab.querySelector('output')!.textContent = off ? '적 없음' : fmt(k, obs[IDX[k]!]!);
    }
  }

  function setScenario(i: number): void {
    const s = samples[i]!;
    base = s.obs.slice();
    obs = base.slice();
    for (const b of scenEl.querySelectorAll<HTMLButtonElement>('.ai-sb')) b.classList.toggle('on', b.dataset.i === String(i));
    scenNote.textContent =
      s.id === 'lost'
        ? '실제 경기에서 봇이 겪은 상황입니다. 기본 두뇌는 숨은 적을 기억하는 입력 2개가 아직 가중치 0 이라 다른 행동을 고릅니다(공격형 PPO 두뇌는 학습 중 이 입력도 받았습니다). 고른 행동이 돌아다니기·교전·돌격이면 마지막 본 자리로 쫓아가는 것은 규칙이 합니다(RC-108).'
        : `실제 경기(시드 ${SAMPLES.seed})에서 봇이 겪은 상황 그대로입니다. 아래 막대를 움직여 숫자 몇 개를 바꿔 보세요.`;
    syncSliders();
    update();
  }

  function update(): void {
    const outs = forwardAll(net!, obs);
    const p = softmax(outs[outs.length - 1]!);
    const best = p.indexOf(Math.max(...p));
    barsEl.querySelectorAll('li').forEach((li, i) => {
      li.classList.toggle('best', i === best);
      li.querySelector<HTMLElement>('.ai-bt i')!.style.width = `${(p[i]! * 100).toFixed(1)}%`;
      li.querySelector('.ai-bv')!.textContent = `${Math.round(p[i]! * 100)}%`;
    });
    drawNet(canvas, net!, obs, outs, best);
  }

  pane.querySelector('.ai-brains')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.ai-bb');
    const c = b && choices.find((x) => x.id === b.dataset.b);
    if (!c) return;
    net = c.net;
    for (const x of pane.querySelectorAll<HTMLButtonElement>('.ai-bb')) x.classList.toggle('on', x === b);
    update();
  });
  scenEl.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.ai-sb');
    if (b) setScenario(Number(b.dataset.i));
  });
  slidersEl.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    const k = input.closest<HTMLLabelElement>('.ai-sl')?.dataset.k;
    if (!k) return;
    const v = Number(input.value);
    if (k === 'enemyDist' && obs[IDX.hasGun!] === 1) {
      // 사거리 대비 거리도 같은 비율로 — observe 는 총이 있을 때 clamp(거리/사거리, 0, 2)/2, 총이 없으면 늘 1(그대로 둠)
      const r = base[IDX.enemyDist!]! > 0 ? v / base[IDX.enemyDist!]! : 1;
      obs[IDX.enemyRangeRatio!] = Math.min(1, base[IDX.enemyRangeRatio!]! * r);
    }
    obs[IDX[k]!] = v;
    input.closest('label')!.querySelector('output')!.textContent = fmt(k, v);
    update();
  });
  const onResize = () => update();
  window.addEventListener('resize', onResize);
  setScenario(0);
  return () => window.removeEventListener('resize', onResize);
}

/** 신경망 그림: 층마다 뉴런 점, 강한 연결(가중치 × 앞 뉴런 값)만 선으로 */
function drawNet(canvas: HTMLCanvasElement, net: BrainNet, input: number[], outs: number[][], best: number): void {
  const w = Math.max(240, Math.floor(canvas.clientWidth || canvas.parentElement?.clientWidth || 320));
  const h = Math.round(Math.min(320, Math.max(220, w * 0.62)));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = Math.round(w * dpr);
  const ch = Math.round(h * dpr);
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
    canvas.style.height = `${h}px`;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const acts = [input, ...outs];
  const pad = 12;
  const xs = acts.map((_, l) => pad + ((w - pad * 2 - 88) * l) / (acts.length - 1));
  const ys = acts.map((a) => a.map((_, i) => pad + ((h - pad * 2) * (i + 0.5)) / a.length));
  // 연결: 층마다 기여도가 큰 것 48개
  for (let l = 0; l < net.layers.length; l++) {
    const L = net.layers[l]!;
    const x = acts[l]!;
    const list: [number, number, number][] = [];
    for (let o = 0; o < L.outSize; o++) for (let i = 0; i < L.inSize; i++) {
      const c = L.w[o * L.inSize + i]! * x[i]!;
      if (c !== 0) list.push([c, i, o]);
    }
    list.sort((a, b) => Math.abs(b[0]) - Math.abs(a[0]));
    const top = list.slice(0, 48);
    const max = Math.abs(top[0]?.[0] ?? 1) || 1;
    for (const [c, i, o] of top) {
      const a = 0.15 + 0.7 * (Math.abs(c) / max);
      ctx.strokeStyle = c > 0 ? `rgba(143,211,174,${a.toFixed(2)})` : `rgba(240,179,126,${a.toFixed(2)})`;
      ctx.lineWidth = 0.5 + 1.8 * (Math.abs(c) / max);
      ctx.beginPath();
      ctx.moveTo(xs[l]!, ys[l]![i]!);
      ctx.lineTo(xs[l + 1]!, ys[l + 1]![o]!);
      ctx.stroke();
    }
  }
  // 뉴런
  acts.forEach((a, l) => {
    const last = l === acts.length - 1;
    const max = Math.max(1e-6, ...a.map((v) => Math.abs(v)));
    const r = Math.max(2, Math.min(5, (h - pad * 2) / a.length / 2.4));
    a.forEach((v, i) => {
      const t = last ? (i === best ? 1 : 0.25) : Math.min(1, Math.abs(v) / max);
      ctx.fillStyle = `rgba(${Math.round(70 + 185 * t)},${Math.round(80 + 160 * t)},${Math.round(70 + 130 * t)},1)`;
      ctx.beginPath();
      ctx.arc(xs[l]!, ys[l]![i]!, last && i === best ? r + 2 : r, 0, Math.PI * 2);
      ctx.fill();
    });
  });
  // 행동 이름 (오른쪽 끝)
  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const lastX = xs[xs.length - 1]!;
  BRAIN_ACTIONS.forEach((a, i) => {
    ctx.fillStyle = i === best ? '#ffe2a0' : '#9aa8b3';
    ctx.fillText(ACTION_LABELS[a] ?? a, lastX + 8, ys[ys.length - 1]![i]!);
  });
}
