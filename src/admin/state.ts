// 어드민 편집 상태: 서버 저장값(saved) · 배포된 값(deployed) · 화면에서 고치는 중인 값(draft)
import { diffJson, FILE_KEYS, type Change, type Json, type SettingFile, type SettingsFiles } from '../core/settings_scope.ts';

/** 화면에서 칸으로 고치는 파일 (두뇌 가중치는 따로 올리기·학습 결과 적용) */
export const EDIT_FILES = FILE_KEYS.filter((f) => f !== 'brain' && f !== 'typeBrains');

export const st = {
  saved: null as SettingsFiles | null,
  deployed: null as SettingsFiles | null,
  draft: null as SettingsFiles | null,
};

const listeners = new Set<() => void>();
export function onDraftChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const notify = () => {
  for (const fn of listeners) fn();
};

export function load(saved: SettingsFiles, deployed: SettingsFiles): void {
  st.saved = structuredClone(saved);
  st.deployed = structuredClone(deployed);
  st.draft = structuredClone(saved);
  notify();
}

export function getAt(root: Json | undefined, path: readonly string[]): Json | undefined {
  let v: Json | undefined = root;
  for (const k of path) {
    if (v === null || typeof v !== 'object') return undefined;
    v = Array.isArray(v) ? v[Number(k)] : (v as Record<string, Json>)[k];
  }
  return v;
}

export function setDraft(file: SettingFile, path: readonly string[], value: Json): void {
  if (!st.draft) return;
  let o = st.draft[file] as Record<string, Json> | Json[];
  for (const k of path.slice(0, -1)) o = (Array.isArray(o) ? o[Number(k)] : o[k]) as Record<string, Json>;
  const last = path[path.length - 1]!;
  if (Array.isArray(o)) o[Number(last)] = value;
  else o[last] = value;
  notify();
}

export function draftChanges(): Change[] {
  if (!st.saved || !st.draft) return [];
  return EDIT_FILES.flatMap((f) => diffJson(f, st.saved![f], st.draft![f]));
}

/** 바뀐 파일만 (저장 요청 본문) */
export function changedFiles(): Partial<SettingsFiles> {
  const out: Partial<SettingsFiles> = {};
  for (const c of draftChanges()) out[c.file] = st.draft![c.file];
  return out;
}

export function revertAll(): void {
  if (st.saved) st.draft = structuredClone(st.saved);
  notify();
}
