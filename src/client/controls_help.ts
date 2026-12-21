// 조작법 (RC-120): 키 안내 한 곳 — 설정 '조작' 탭·대기실(접는 상자)과 첫 착지 때 아래쪽 키 줄이 같이 쓴다.
// 플레이 리뷰 "파밍(F)·달리기(Shift)·앉기(C)·장전(R)·가방(Tab) 안내가 없다" → 게스트도 대기실·Esc 메뉴에서 볼 수 있게.
import { escapeHtml } from './hud.ts';
import { cameraSettings, keyLabel } from './settings.ts';
import { DATA } from '../core/data.ts';
import { flopOn } from '../core/match.ts';

/** 스스로 쓰러지기 (RC-149) 안내는 스위치를 켰을 때만 */
const flopRow = (keys: string[]): Row[] => (flopOn(DATA.match) ? [[keys, '스스로 쓰러지기 (다시 누르면 일어남)']] : []);

type Row = [keys: string[], text: string];

function pcGroups(): [title: string, rows: Row[]][] {
  const k = (c: string) => keyLabel(c);
  return [
    ['이동', [[['W', 'A', 'S', 'D'], '이동'], [['마우스'], '시점'], [['Shift'], '달리기'], [['Space'], '점프 · 수송기에서 뛰어내리기'], [['C'], '앉기'], [['Z'], '엎드리기'], ...flopRow(['G'])]],
    ['전투', [[['클릭'], '사격 · 주먹질'], [['우클릭'], '누르는 동안 견착 · 짧게 = 조준 켜고 끄기'], [['R'], '장전'], [['1', '2'], '총'], [['3'], '근접 무기 · 주먹']]],
    ['아이템', [[['F'], '줍기 · 차 타기'], [['H'], '회복'], [[k(cameraSettings.bagKey)], '가방']]],
    ['시점 · 화면', [[['V'], '1인칭 / 3인칭'], [[k(cameraSettings.shoulderKey), k(cameraSettings.shoulderRightKey)], '왼쪽 / 오른쪽 어깨 시점'], [['M'], '큰 지도'], [['Esc'], '메뉴 · 설정 · 나가기']]],
  ];
}

const touchGroups = (): [string, Row[]][] => [
  ['이동', [[['왼쪽 끌기'], '이동 (끝까지 밀면 달리기)'], [['점프'], '점프 · 뛰어내리기'], [['앉기', '엎드림'], '자세 (다시 누르면 일어섬)'], ...flopRow(['쓰러짐'])]],
  ['전투', [[['오른쪽 끌기'], '시점'], [['사격'], '누른 채 끌면 조준하며 사격'], [['조준'], '확대 켜고 끄기'], [['장전'], '장전'], [['무기'], '무기 바꾸기']]],
  ['아이템 · 화면', [[['줍기'], '줍기 · 차 타기'], [['회복'], '회복'], [['가방'], '가방'], [['지도'], '큰 지도'], [['시점'], '1인칭 / 3인칭'], [['어깨'], '카메라 좌우']]],
];

/** 키 안내 표 (분류별 줄) */
export function controlsListHtml(touch: boolean): string {
  const groups = touch ? touchGroups() : pcGroups();
  return `<div class="keys-grid">${groups
    .map(
      ([title, rows]) =>
        `<section><h4>${title}</h4>${rows
          .map(([keys, text]) => `<div class="keys-row"><span class="keys">${keys.map((x) => `<kbd>${escapeHtml(x)}</kbd>`).join('')}</span><span>${escapeHtml(text)}</span></div>`)
          .join('')}</section>`,
    )
    .join('')}</div>`;
}

/** 접는 상자 (처음엔 닫힘 — 글을 늘어놓지 않음, RC-117) */
export function controlsBoxHtml(touch: boolean, open = false): string {
  return `<details class="keys-box"${open ? ' open' : ''}><summary>조작법</summary>${controlsListHtml(touch)}</details>`;
}

const HINT_KEY = 'janky_royale.key_hint_seen';
/** 첫 착지 키 줄을 보여 줄 판 수 — 처음 몇 판만 */
const HINT_MATCHES = 2;
const HINT_SEC = 10;

/**
 * 첫 착지 키 줄 (PC): 땅에 처음 내렸을 때 오른쪽 지도 위에 핵심 키를 10초. 브라우저마다 처음 HINT_MATCHES 판만.
 * 휴대폰은 버튼에 이름이 있어서 띄우지 않는다
 */
export function showLandingKeys(): void {
  let n = 0;
  try {
    n = Number(localStorage.getItem(HINT_KEY) ?? 0) || 0;
    if (n >= HINT_MATCHES) return;
    localStorage.setItem(HINT_KEY, String(n + 1));
  } catch {
    /* 저장소를 못 쓰면 매번 */
  }
  document.getElementById('key-hint')?.remove();
  const el = document.createElement('div');
  el.id = 'key-hint';
  const items: Row[] = [
    [['W', 'A', 'S', 'D'], '이동'],
    [['Shift'], '달리기'],
    [['C'], '앉기'],
    [['Z'], '엎드리기'],
    [['F'], '줍기'],
    [['R'], '장전'],
    [[keyLabel(cameraSettings.bagKey)], '가방'],
    [['H'], '회복'],
    [['M'], '지도'],
    [['Esc'], '메뉴'],
  ];
  el.innerHTML = items.map(([keys, t]) => `<span>${keys.map((x) => `<kbd>${escapeHtml(x)}</kbd>`).join('')} ${escapeHtml(t)}</span>`).join('');
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('out'), HINT_SEC * 1000);
  setTimeout(() => el.remove(), HINT_SEC * 1000 + 700);
}

/** 키 줄을 바로 치움 (경기를 떠날 때) */
export function hideLandingKeys(): void {
  document.getElementById('key-hint')?.remove();
}
