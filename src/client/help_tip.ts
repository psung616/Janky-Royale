// ? 도움말 (RC-117): 설정·버튼 오른쪽 끝의 작은 ? — 누르면 설명 말풍선, 다시 누르거나 바깥을 누르면 닫힘.
// 호버가 없는 휴대폰에서도 같게 클릭으로만 연다. 말풍선은 body 에 하나(position: fixed)라 스크롤 상자에 잘리지 않는다.
import { escapeHtml } from './hud.ts';

/** ? 버튼 HTML. text 는 말풍선 글(줄바꿈 \n 가능). label 안에 넣지 말 것(체크박스가 토글됨) — 형제로 둔다 */
export function helpTip(text: string): string {
  return `<button type="button" class="help-tip" aria-label="설명 보기" aria-expanded="false" data-help="${escapeHtml(text)}">?</button>`;
}

/**
 * 체크 설정 한 줄 (RC-117): 다른 설정 줄(.sens)과 같은 칸 — 이름(왼쪽 칸) · 체크박스(값 칸) · ?(오른쪽 끝).
 * attrs 에 class 등 추가 속성
 */
export function checkRow(id: string, label: string, checked: boolean, help: string, attrs = ''): string {
  return `<div class="sens set-check"><label for="${id}">${escapeHtml(label)}</label><input type="checkbox" id="${id}" ${attrs} ${checked ? 'checked' : ''} />${helpTip(help)}</div>`;
}

/** 글 + ? 를 한 줄로 (카드 제목·체크 줄 등) */
export function withHelp(html: string, text: string, cls = ''): string {
  return `<div class="help-line${cls ? ` ${cls}` : ''}">${html}${helpTip(text)}</div>`;
}

let pop: HTMLDivElement | null = null;
let openBtn: HTMLButtonElement | null = null;
// 열린 채로 화면이 코드로 바뀌어(? 가 사라짐) 말풍선만 남지 않게 — 열려 있을 때만 지켜본다
const watch = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => {
  if (openBtn && !openBtn.isConnected) closeHelpTip();
});

export function closeHelpTip(): void {
  if (openBtn) openBtn.setAttribute('aria-expanded', 'false');
  openBtn = null;
  watch?.disconnect();
  if (pop) pop.hidden = true;
}

function place(btn: HTMLButtonElement): void {
  if (!pop) return;
  const r = btn.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  pop.style.left = '0px';
  pop.style.top = '0px';
  pop.hidden = false;
  const pw = pop.offsetWidth;
  const ph = pop.offsetHeight;
  const m = 8;
  let x = r.right - pw; // 오른쪽 끝 맞춤 (? 가 줄 오른쪽 끝에 있으므로)
  x = Math.max(m, Math.min(vw - pw - m, x));
  let y = r.bottom + 6;
  if (y + ph > vh - m) y = Math.max(m, r.top - ph - 6); // 아래가 모자라면 위로
  pop.style.left = `${Math.round(x)}px`;
  pop.style.top = `${Math.round(y)}px`;
}

/** 한 번만 부른다 (부팅 때). 문서 전체에 위임 — 새로 그린 화면의 ? 도 바로 동작 */
export function installHelpTips(): void {
  if (pop) return;
  pop = document.createElement('div');
  pop.className = 'help-pop';
  pop.setAttribute('role', 'tooltip');
  pop.hidden = true;
  document.body.appendChild(pop);
  document.addEventListener(
    'click',
    (e) => {
      const t = e.target as Element | null;
      const btn = t?.closest?.('.help-tip') as HTMLButtonElement | null;
      if (btn) {
        e.preventDefault();
        e.stopPropagation(); // 버튼 뒤의 줄·카드 클릭(체크박스 토글·탭 전환 등)으로 번지지 않게
        if (openBtn === btn) return closeHelpTip();
        closeHelpTip();
        openBtn = btn;
        btn.setAttribute('aria-expanded', 'true');
        pop!.textContent = btn.dataset.help ?? '';
        place(btn);
        watch?.observe(document.body, { childList: true, subtree: true });
        return;
      }
      if (t && pop!.contains(t)) return;
      closeHelpTip();
    },
    true,
  );
  // 스크롤·크기 바뀜·Esc → 닫기 (Esc 는 막지 않는다 — 게임의 Esc 처리는 그대로)
  window.addEventListener('resize', closeHelpTip);
  document.addEventListener('scroll', closeHelpTip, true);
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeHelpTip(), true);
}
