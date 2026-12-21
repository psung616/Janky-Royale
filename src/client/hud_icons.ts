/**
 * 킬로그 무기 아이콘 (RC-030): 코드로 그린 작은 실루엣(인라인 SVG, 이미지 파일 없음 — D-005).
 * viewBox 40×14, 색은 글자색(currentColor)을 따른다.
 */

const PATHS: Record<string, string> = {
  pistol: '<path d="M8 3h17v4h-9l-1.5 1v4h-4.5l1.5-5H8z"/>',
  smg: '<path d="M4 4h24v3h-6v5h-3l-1-4h-4v3h-3l1-3H4z"/><path d="M28 5h6v1.5h-6z"/>',
  rifle: '<path d="M1 5h6l2-1h20v3h-8l-1 2h-3V7h-3l-2 4H8l2-4H1z"/><path d="M29 5h9v1.5h-9z"/>',
  shotgun: '<path d="M2 6h8l2-1h26v2.2H14l-3 4H6l2-3H2z"/>',
  sniper: '<path d="M1 6h7l2-1h28v1.6H14l-3 4H6l2-3H1z"/><path d="M15 2h8v2.2h-8z"/>',
  fists: '<path d="M13 3h11a3 3 0 0 1 3 3v3a3 3 0 0 1-3 3H15a2 2 0 0 1-2-2z"/><path d="M10 5h2.4v5H10z"/>',
  melee: '<path d="M3 8.5l21-4.5 11-1.2v4.4L24 8 3 10.5z"/>',
  zone: '<circle cx="20" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="20" cy="7" r="1.6"/>',
  leave: '<path d="M9 6h14V3l7 4-7 4V8H9z"/>',
  barrel: '<path d="M15 2h10v1.5h-10zM14 4h12v8h-12z"/><path d="M23 1l3-1 1 2-3 1z"/>',
};

/** 근접 무기 id → 아이콘 종류 (주먹만 따로) */
const MELEE_IDS = new Set(['pipe', 'bat', 'machete']);

/** 아이콘 종류 정하기: 총 id 는 그대로, 근접 무기는 melee, 모르면 fists 대신 범용(rifle 아님 — 빈 아이콘) */
export function iconKind(id: string | null | undefined): string {
  if (!id) return 'zone';
  if (PATHS[id]) return id;
  if (MELEE_IDS.has(id)) return 'melee';
  return '';
}

/** 아이콘 SVG (모르는 무기는 빈 문자열 → 호출하는 쪽이 글자로) */
export function weaponIcon(id: string | null | undefined, title = ''): string {
  const k = iconKind(id);
  const body = PATHS[k];
  if (!body) return '';
  return `<svg class="wicon" viewBox="0 0 40 14" fill="currentColor" role="img" aria-label="${title}"><title>${title}</title>${body}</svg>`;
}
