/**
 * 봇 두뇌(MLP) 노드 그래프 (RC-038). 입력 27 → 은닉 32 → 은닉 32 → 행동 8 을 노드와 연결선으로 그린다.
 * - 신호 흐름: 최근 경기에서 실제 봇이 겪은 상황 하나를 넣어, 각 연결이 결과에 준 기여(가중치 × 앞 노드 값)를 굵기·밝기로.
 *   상황을 바꾸면 신호가 층을 따라 한 번 흘러간다 (움직임은 이것 하나)
 * - 가중치: 학습된 연결 세기 자체
 * - 초록 = 다음 노드를 키움(+), 주황 = 줄임(−). 노드에 마우스를 올리면 그 노드의 연결만 강조
 * 연결선이 2천 개가 넘어 캔버스로 그린다. 행동 점수에는 어드민에서 고치는 중인 손잡이를 반영한다.
 */
import { applyTuning, argmax, BRAIN_ACTIONS, BRAIN_INPUTS, forwardAll, type BrainNet, type BrainTuning, type Persona } from '../core/bot_brain.ts';
import { h } from './dom.ts';
import { ACTION_LABELS, INPUT_LABELS } from './schema.ts';

const C = {
  pos: [143, 211, 174] as const, // 초록: 키움
  neg: [240, 179, 126] as const, // 주황: 줄임
  node: [58, 76, 66] as const,
  lit: [218, 244, 228] as const,
  text: '#dfe8e2',
  dim: '#8fa699',
  chosen: '#8fd3ae',
};
const IDX = { seen: BRAIN_INPUTS.indexOf('enemySeen'), aggression: BRAIN_INPUTS.indexOf('aggression'), caution: BRAIN_INPUTS.indexOf('caution'), skill: BRAIN_INPUTS.indexOf('skill') };
const REVEAL_MS = 1100;

interface NodePos {
  layer: number;
  index: number;
  x: number;
  y: number;
  r: number;
}

const rgba = (c: readonly number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;
const mix = (a: readonly number[], b: readonly number[], t: number) => a.map((v, i) => Math.round(v + (b[i]! - v) * t));
const softmax = (v: number[]) => {
  const m = Math.max(...v);
  const e = v.map((x) => Math.exp(x - m));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
};
const fmtIn = (name: string, v: number) => {
  if (['hasGun', 'hasMelee', 'canHeal', 'enemySeen', 'enemyHasGun', 'hurt', 'busy', 'indoor'].includes(name)) return v >= 0.5 ? '예' : '아니오';
  if (name === 'hp' || name === 'enemyHp') return String(Math.round(v * 100));
  if (name === 'myPose' || name === 'enemyPose') return ['서기', '앉기', '엎드리기'][Math.round(v * 2)] ?? v.toFixed(2);
  return v.toFixed(2);
};

export interface BrainGraph {
  el: HTMLElement;
  setData(net: BrainNet | null, samples: number[][]): void;
  setTuning(t: BrainTuning | undefined): void;
  dispose(): void;
}

export function createBrainGraph(): BrainGraph {
  let net: BrainNet | null = null;
  let samples: number[][] = [];
  let tuning: BrainTuning | undefined;
  let obs: number[] | null = null;
  let sampleNo = -1;
  let mode: 'signal' | 'weight' = 'signal';
  let strongOnly = true;
  let seenOnly = true;
  let hover: NodePos | null = null;
  let reveal = 3; // 0~3: 몇 번째 층 연결까지 신호가 왔나
  let raf = 0;
  let nodes: NodePos[][] = [];
  let width = 0;
  let height = 0;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const canvas = h('canvas', { class: 'bg-canvas', role: 'img' });
  const tip = h('div', { class: 'bg-tip', hidden: true });
  const caption = h('p', { class: 'bg-caption' });
  const modeSignal = h('button', { class: 'seg', 'aria-pressed': 'true', onclick: () => setMode('signal') }, '신호 흐름');
  const modeWeight = h('button', { class: 'seg', 'aria-pressed': 'false', onclick: () => setMode('weight') }, '연결 세기');
  const next = h('button', { class: 'btn ghost small', onclick: () => pick() }, '다른 상황');
  const seenBox = h('input', { type: 'checkbox', id: 'bg-seen', checked: true });
  const strongBox = h('input', { type: 'checkbox', id: 'bg-strong', checked: true });
  seenBox.addEventListener('change', () => {
    seenOnly = seenBox.checked;
    pick();
  });
  strongBox.addEventListener('change', () => {
    strongOnly = strongBox.checked;
    draw();
  });

  const wrap = h('div', { class: 'bg-wrap' }, canvas, tip);
  const el = h(
    'section',
    { class: 'brain-graph' },
    h(
      'div',
      { class: 'bg-head' },
      h('div', {}, h('h2', {}, '두뇌 들여다보기'), caption),
      h(
        'div',
        { class: 'bg-controls' },
        h('div', { class: 'segs', role: 'group', 'aria-label': '보기' }, modeSignal, modeWeight),
        h('label', { class: 'chk', for: 'bg-seen' }, seenBox, '적이 보이는 상황만'),
        h('label', { class: 'chk', for: 'bg-strong' }, strongBox, '강한 연결만'),
        next,
      ),
    ),
    wrap,
    h(
      'p',
      { class: 'bg-legend' },
      h('span', { class: 'lg pos' }, '다음 노드를 키우는 연결'),
      h('span', { class: 'lg neg' }, '줄이는 연결'),
      h('span', {}, '노드가 밝을수록 그 상황에서 크게 켜짐 · 노드에 마우스를 올리면 그 연결만 보임'),
    ),
  );

  function setMode(m: 'signal' | 'weight') {
    mode = m;
    modeSignal.setAttribute('aria-pressed', String(m === 'signal'));
    modeWeight.setAttribute('aria-pressed', String(m === 'weight'));
    draw();
  }

  /** 표본에서 상황 하나를 고른다 (적이 보이는 것만 고를 수도) */
  function pick() {
    if (samples.length === 0) {
      obs = null;
      updateCaption();
      draw();
      return;
    }
    const pool = seenOnly ? samples.map((s, i) => [s, i] as const).filter(([s]) => s[IDX.seen] === 1) : samples.map((s, i) => [s, i] as const);
    const list = pool.length > 0 ? pool : samples.map((s, i) => [s, i] as const);
    const [s, i] = list[Math.floor(Math.random() * list.length)]!;
    obs = s;
    sampleNo = i;
    updateCaption();
    animate();
  }

  function updateCaption() {
    if (!net) caption.textContent = '학습된 두뇌가 없습니다.';
    else if (!obs) caption.textContent = '실제 경기 상황이 아직 없어 연결 세기만 보여 줍니다. 경기가 한 판 진행되면 신호 흐름을 볼 수 있습니다.';
    else {
      const p = personaOf(obs);
      caption.textContent = `최근 경기의 실제 상황 ${sampleNo + 1}번 — 이 봇은 공격성 ${p.aggression.toFixed(2)}, 신중함 ${p.caution.toFixed(2)}. 왼쪽 막대가 봇이 본 상황, 오른쪽이 고른 행동입니다.`;
    }
    canvas.setAttribute('aria-label', caption.textContent ?? '');
  }

  const personaOf = (o: number[]): Persona => ({ aggression: o[IDX.aggression]!, caution: o[IDX.caution]!, skill: o[IDX.skill]! });

  function animate() {
    cancelAnimationFrame(raf);
    if (reduceMotion || mode === 'weight') {
      reveal = 3;
      draw();
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      reveal = Math.min(3, ((now - t0) / REVEAL_MS) * 3);
      draw();
      if (reveal < 3) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }

  function layout() {
    const rect = wrap.getBoundingClientRect();
    width = Math.max(760, rect.width);
    const sizes = net ? [net.layers[0]!.inSize, ...net.layers.map((l) => l.outSize)] : [BRAIN_INPUTS.length, 32, 32, BRAIN_ACTIONS.length];
    height = Math.max(520, sizes[0]! * 21 + 40);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.getContext('2d')!.setTransform(dpr, 0, 0, dpr, 0, 0);
    const left = 190;
    const right = width - 240;
    const xs = sizes.map((_, i) => left + ((right - left) * i) / (sizes.length - 1));
    nodes = sizes.map((n, li) => {
      const top = 22;
      const span = height - 44;
      // 행동(8개)은 가운데에 넓게, 나머지는 꽉 채워서
      const gap = li === sizes.length - 1 ? Math.min(span / n, 54) : span / n;
      const start = top + (span - gap * n) / 2 + gap / 2;
      return Array.from({ length: n }, (_, i) => ({ layer: li, index: i, x: xs[li]!, y: start + gap * i, r: li === sizes.length - 1 ? 8 : li === 0 ? 4.5 : 5 }));
    });
  }

  function draw() {
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, width, height);
    if (!net || nodes.length === 0) return;
    const acts = obs ? forwardAll(net, obs) : null;
    const values: number[][] = [obs ?? new Array(BRAIN_INPUTS.length).fill(0), ...(acts ?? net.layers.map((l) => new Array(l.outSize).fill(0)))];
    const signal = mode === 'signal' && obs !== null;
    const outLayer = values.length - 1;
    const tuned = acts ? applyTuning([...acts[acts.length - 1]!], tuning, personaOf(obs!)) : null;
    const chosen = tuned ? argmax(tuned) : -1;

    // ---- 연결선 ----
    net.layers.forEach((L, li) => {
      const src = values[li]!;
      let max = 1e-9;
      // 마우스를 올린 노드는 그 상황에서 꺼져 있어도 배선이 보이게 학습된 세기 그대로
      const bySignal = signal && !hover;
      const strength = (o: number, i: number) => Math.abs(L.w[o * L.inSize + i]! * (bySignal ? src[i]! : 1));
      for (let o = 0; o < L.outSize; o++) for (let i = 0; i < L.inSize; i++) max = Math.max(max, strength(o, i));
      const layerReveal = signal ? Math.max(0, Math.min(1, reveal - li)) : 1;
      if (layerReveal <= 0) return;
      const floor = strongOnly ? (signal ? 0.12 : 0.35) : 0.02;
      const lines: { a: number; o: number; i: number; pos: boolean }[] = [];
      for (let o = 0; o < L.outSize; o++) {
        for (let i = 0; i < L.inSize; i++) {
          let a = strength(o, i) / max;
          if (hover) {
            const touches = (hover.layer === li && hover.index === i) || (hover.layer === li + 1 && hover.index === o);
            if (!touches) continue;
            a = 0.2 + 0.8 * a;
          } else if (a < floor) continue;
          const w = L.w[o * L.inSize + i]! * (bySignal ? Math.sign(src[i]!) || 1 : 1);
          lines.push({ a, o, i, pos: w >= 0 });
        }
      }
      lines.sort((p, q) => p.a - q.a);
      for (const ln of lines) {
        const s = nodes[li]![ln.i]!;
        const t = nodes[li + 1]![ln.o]!;
        const ex = s.x + (t.x - s.x) * layerReveal;
        const ey = s.y + (t.y - s.y) * layerReveal;
        ctx.strokeStyle = rgba(ln.pos ? C.pos : C.neg, 0.08 + 0.75 * ln.a);
        ctx.lineWidth = 0.5 + 2.2 * ln.a;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        // 살짝 휜 선 (가로로 흐르는 느낌)
        const mx = (s.x + ex) / 2;
        ctx.bezierCurveTo(mx, s.y, mx, ey, ex, ey);
        ctx.stroke();
      }
    });

    // ---- 노드 ----
    ctx.textBaseline = 'middle';
    nodes.forEach((layer, li) => {
      const v = values[li]!;
      const maxV = Math.max(1e-9, ...v.map(Math.abs));
      const on = !signal || reveal >= li;
      layer.forEach((n, i) => {
        const raw = li === outLayer && tuned ? tuned[i]! : v[i]!;
        const t = signal && on ? (li === 0 ? Math.min(1, Math.abs(raw)) : li === outLayer ? (i === chosen ? 1 : 0.25) : Math.abs(raw) / maxV) : 0.15;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r + (hover === n ? 2 : 0), 0, Math.PI * 2);
        ctx.fillStyle = rgba(mix(C.node, C.lit, t), 1);
        ctx.fill();
        if (t > 0.6 && signal) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r + 5, 0, Math.PI * 2);
          ctx.fillStyle = rgba(C.lit, 0.12 * t);
          ctx.fill();
        }
      });
    });

    // ---- 왼쪽: 입력 이름 + 값 막대 ----
    ctx.font = '12px "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';
    nodes[0]!.forEach((n, i) => {
      const name = net!.inputs[i] ?? `입력 ${i + 1}`;
      const val = values[0]![i]!;
      ctx.textAlign = 'right';
      ctx.fillStyle = hover?.layer === 0 && hover.index === i ? '#fff' : C.text;
      ctx.fillText(INPUT_LABELS[name] ?? name, n.x - 64, n.y);
      if (obs) {
        // 값 막대 (−1~1 은 가운데 기준)
        const bx = n.x - 56;
        const bw = 40;
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(bx, n.y - 3, bw, 6);
        ctx.fillStyle = rgba(val >= 0 ? C.pos : C.neg, 0.9);
        const len = Math.min(1, Math.abs(val)) * bw;
        ctx.fillRect(val >= 0 ? bx : bx + bw - len, n.y - 3, len, 6);
      }
    });

    // ---- 가운데: 층 이름 ----
    ctx.textAlign = 'center';
    ctx.fillStyle = C.dim;
    const names = ['', '은닉 1층', '은닉 2층', ''];
    nodes.forEach((layer, li) => {
      if (names[li]) ctx.fillText(`${names[li]} · ${layer.length}개`, layer[0]!.x, 10);
    });

    // ---- 오른쪽: 행동 + 확률 ----
    const probs = tuned ? softmax(tuned) : null;
    nodes[outLayer]!.forEach((n, i) => {
      const act = net!.actions[i] ?? BRAIN_ACTIONS[i]!;
      const isChosen = i === chosen && (!signal || reveal >= 3);
      ctx.textAlign = 'left';
      ctx.font = `${isChosen ? '700 14px' : '13px'} "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif`;
      ctx.fillStyle = isChosen ? C.chosen : C.text;
      ctx.fillText(ACTION_LABELS[act] ?? act, n.x + 16, n.y - (probs ? 7 : 0));
      if (probs && (!signal || reveal >= 3)) {
        const bw = 120;
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(n.x + 16, n.y + 4, bw, 5);
        ctx.fillStyle = isChosen ? C.chosen : 'rgba(223,232,226,0.45)';
        ctx.fillRect(n.x + 16, n.y + 4, bw * probs[i]!, 5);
        ctx.font = '11px "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
        ctx.fillStyle = C.dim;
        ctx.fillText(`${(probs[i]! * 100).toFixed(0)}%${isChosen ? '  ← 고른 행동' : ''}`, n.x + 16 + bw + 6, n.y + 6);
      }
    });
  }

  function nodeAt(x: number, y: number): NodePos | null {
    let best: NodePos | null = null;
    let bd = 12 * 12;
    for (const layer of nodes)
      for (const n of layer) {
        const d = (n.x - x) ** 2 + (n.y - y) ** 2;
        if (d < bd) {
          bd = d;
          best = n;
        }
      }
    // 입력·행동은 이름 글자 위에서도 잡히게
    if (!best && nodes.length) {
      for (const n of [...nodes[0]!, ...nodes[nodes.length - 1]!]) {
        const onLabel = n.layer === 0 ? x > n.x - 180 && x < n.x && Math.abs(y - n.y) < 9 : x > n.x && x < n.x + 190 && Math.abs(y - n.y) < 14;
        if (onLabel) return n;
      }
    }
    return best;
  }

  function tipText(n: NodePos): string {
    if (!net) return '';
    const last = nodes.length - 1;
    if (n.layer === 0) {
      const name = net.inputs[n.index]!;
      return `${INPUT_LABELS[name] ?? name}${obs ? ` = ${fmtIn(name, obs[n.index]!)}` : ''}`;
    }
    const acts = obs ? forwardAll(net, obs) : null;
    if (n.layer === last) {
      const act = net.actions[n.index]!;
      const raw = acts ? acts[acts.length - 1]![n.index]! : null;
      const tuned = acts ? applyTuning([...acts[acts.length - 1]!], tuning, personaOf(obs!))[n.index]! : null;
      return `${ACTION_LABELS[act] ?? act}${raw !== null ? ` · 두뇌 점수 ${raw.toFixed(2)}${tuned !== null && Math.abs(tuned - raw) > 1e-6 ? ` → 손잡이 적용 ${tuned.toFixed(2)}` : ''}` : ''}`;
    }
    const v = acts ? acts[n.layer - 1]![n.index]! : null;
    return `은닉 ${n.layer}층 ${n.index + 1}번 노드${v !== null ? ` · 켜짐 ${v.toFixed(2)}` : ''}`;
  }

  canvas.addEventListener('mousemove', (e) => {
    const r = canvas.getBoundingClientRect();
    const n = nodeAt(e.clientX - r.left, e.clientY - r.top);
    if (n !== hover) {
      hover = n;
      draw();
    }
    if (n) {
      tip.hidden = false;
      tip.textContent = tipText(n);
      const wr = wrap.getBoundingClientRect();
      tip.style.left = `${Math.min(e.clientX - wr.left + wrap.scrollLeft + 14, wrap.scrollWidth - 260)}px`;
      tip.style.top = `${e.clientY - wr.top + 14}px`;
    } else tip.hidden = true;
  });
  canvas.addEventListener('mouseleave', () => {
    hover = null;
    tip.hidden = true;
    draw();
  });

  const ro = new ResizeObserver(() => {
    layout();
    draw();
  });
  ro.observe(wrap);

  return {
    el,
    setData(n, s) {
      net = n;
      samples = s;
      layout();
      if (!obs || !samples.includes(obs)) pick();
      else draw();
      updateCaption();
    },
    setTuning(t) {
      tuning = t;
      draw();
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
    },
  };
}
