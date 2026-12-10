/**
 * 설정 편집기: JSON 을 그대로 훑어 입력칸을 만든다 (RC-037).
 * 이름·범위는 schema.ts 에서, 없으면 키 이름. 값마다 '다음 경기' / '재배포' 표시, 바뀐 칸은 원래 값과 되돌리기.
 */
import { scopeOf, type Json, type SettingFile } from '../core/settings_scope.ts';
import { fmt, h } from './dom.ts';
import { metaFor } from './schema.ts';
import { getAt, onDraftChange, setDraft, st } from './state.ts';

const isObj = (v: unknown): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i;

export function scopeChip(file: SettingFile, path: string[]): HTMLElement {
  const s = scopeOf(file, path);
  return h(
    'span',
    { class: `chip ${s}`, title: s === 'live' ? '서버만 쓰는 값 — 저장하면 다음 경기부터' : '게임 화면에도 들어가는 값 — 저장 후 재배포(서버 1~2분 재시작)되어야 적용' },
    s === 'live' ? '다음 경기' : '재배포',
  );
}

/** 파일 하나(또는 그 안의 한 묶음)를 편집 화면으로 */
export function renderEditor(file: SettingFile, basePath: string[] = []): { el: HTMLElement; dispose: () => void } {
  const root = h('div', { class: 'editor' });
  const rows: (() => void)[] = [];
  const value = getAt(st.draft![file], basePath);
  if (isObj(value)) for (const [k, v] of Object.entries(value)) renderNode(file, [...basePath, k], v, root, rows, 0);
  const dispose = onDraftChange(() => rows.forEach((r) => r()));
  return { el: root, dispose };
}

function labelOf(file: SettingFile, path: string[]): string {
  const meta = metaFor([file, ...path]);
  if (meta) return meta.label;
  const last = path[path.length - 1]!;
  return /^\d+$/.test(last) ? `${Number(last) + 1}번째` : last;
}

function renderNode(file: SettingFile, path: string[], value: Json, parent: HTMLElement, rows: (() => void)[], depth: number): void {
  const meta = metaFor([file, ...path]);
  if (meta?.hidden) return;
  const isList = Array.isArray(value) && value.some((x) => isObj(x));
  if (isObj(value) || isList) {
    const group = h('details', { class: `group d${Math.min(depth, 2)}`, open: !meta?.collapsed });
    // 이름표가 없는 묶음(무기 id 등)은 안의 name 값으로 (예: rifle → 돌격소총)
    const inner = isObj(value) && typeof value.name === 'string' && !meta ? value.name : null;
    const title = inner ?? labelOf(file, path);
    const key = path[path.length - 1]!;
    group.append(
      h(
        'summary',
        {},
        h('span', { class: 'g-title' }, title),
        title !== key && !/^\d+$/.test(key) ? h('code', { class: 'g-key' }, key) : null,
        meta?.help ? h('span', { class: 'g-help' }, meta.help) : null,
      ),
    );
    const body = h('div', { class: 'g-body' });
    const entries: [string, Json][] = Array.isArray(value) ? value.map((v, i) => [String(i), v]) : Object.entries(value as Record<string, Json>);
    for (const [k, v] of entries) renderNode(file, [...path, k], v, body, rows, depth + 1);
    group.append(body);
    parent.append(group);
    return;
  }
  parent.append(renderRow(file, path, value, rows));
}

function renderRow(file: SettingFile, path: string[], initial: Json, rows: (() => void)[]): HTMLElement {
  const meta = metaFor([file, ...path]);
  const key = path[path.length - 1]!;
  const label = labelOf(file, path);
  const row = h('div', { class: 'row' });
  const was = h('span', { class: 'was' });
  const reset = h('button', { class: 'link', type: 'button', title: '저장된 값으로 되돌리기', onclick: () => setDraft(file, path, structuredClone(getAt(st.saved![file], path)) ?? null) }, '되돌리기');
  const id = `f-${file}-${path.join('-')}`;
  const control = h('div', { class: 'control' });

  const set = (v: Json) => setDraft(file, path, v);
  let sync: (v: Json | undefined) => void;

  if (Array.isArray(initial)) {
    // 숫자 몇 개짜리 배열 (예: [최소, 최대]) — 글자 배열(예: 뒷자리 총 id)은 글자 칸 (RC-087)
    const text = initial.some((x) => typeof x === 'string');
    const inputs = initial.map((_, i) => {
      const inp = h('input', { type: text ? 'text' : 'number', ...(text ? {} : { step: 'any' }), class: 'num small', 'aria-label': `${label} ${i + 1}` });
      inp.addEventListener('input', () => {
        const arr = structuredClone(getAt(st.draft![file], path)) as Json[];
        if (text) {
          if (inp.value.trim() !== '') {
            arr[i] = inp.value.trim();
            set(arr);
          }
          return;
        }
        const n = Number(inp.value);
        if (inp.value !== '' && Number.isFinite(n)) {
          arr[i] = n;
          set(arr);
        }
      });
      control.append(inp);
      return inp;
    });
    sync = (v) => (v as Json[] | undefined)?.forEach((x, i) => {
      if (document.activeElement !== inputs[i]) inputs[i]!.value = String(x);
    });
  } else if (typeof initial === 'boolean') {
    const inp = h('input', { type: 'checkbox', class: 'switch', id });
    inp.addEventListener('change', () => set(inp.checked));
    control.append(inp);
    sync = (v) => (inp.checked = v === true);
  } else if (typeof initial === 'number') {
    const integer = Number.isInteger(initial) && (meta?.step === undefined || Number.isInteger(meta.step));
    const inp = h('input', { type: 'number', class: 'num', id, step: String(meta?.step ?? (integer ? 1 : 'any')), ...(meta?.min !== undefined ? { min: meta.min } : {}), ...(meta?.max !== undefined ? { max: meta.max } : {}) });
    inp.addEventListener('input', () => {
      const n = Number(inp.value);
      const bad = inp.value === '' || !Number.isFinite(n) || (meta?.min !== undefined && n < meta.min) || (meta?.max !== undefined && n > meta.max);
      inp.classList.toggle('bad', bad);
      if (!bad) set(n);
    });
    control.append(inp);
    if (meta?.unit) control.append(h('span', { class: 'unit' }, meta.unit));
    sync = (v) => {
      if (document.activeElement !== inp) inp.value = String(v);
    };
  } else if (typeof initial === 'string' && HEX.test(initial)) {
    const color = h('input', { type: 'color', class: 'color', 'aria-label': label });
    const text = h('input', { type: 'text', class: 'txt small', id, maxlength: 7 });
    color.addEventListener('input', () => set(color.value));
    text.addEventListener('input', () => {
      if (HEX.test(text.value)) set(text.value);
    });
    control.append(color, text);
    sync = (v) => {
      color.value = String(v);
      if (document.activeElement !== text) text.value = String(v);
    };
  } else {
    const inp = h('input', { type: 'text', class: 'txt', id });
    inp.addEventListener('input', () => set(inp.value));
    control.append(inp);
    sync = (v) => {
      if (document.activeElement !== inp) inp.value = v === null || v === undefined ? '' : String(v);
    };
  }

  row.append(
    h(
      'label',
      { class: 'r-label', for: id },
      h('span', { class: 'r-name' }, label),
      label !== key && !/^\d+$/.test(key) ? h('code', { class: 'r-key' }, key) : null,
      meta?.help ? h('span', { class: 'r-help' }, meta.help) : null,
    ),
    control,
    h('div', { class: 'r-side' }, scopeChip(file, path)),
    h('div', { class: 'r-was' }, was, reset),
  );

  const update = () => {
    const cur = getAt(st.draft![file], path);
    const orig = getAt(st.saved![file], path);
    const changed = JSON.stringify(cur) !== JSON.stringify(orig);
    row.classList.toggle('changed', changed);
    was.textContent = changed ? `저장된 값 ${fmt(orig)}` : '';
    reset.hidden = !changed;
    sync(cur);
  };
  rows.push(update);
  update();
  return row;
}
