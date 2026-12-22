/**
 * 캐릭터 탭 (메인 화면 오른쪽 칸 — home.ts, RC-174): 얼굴·머리·남녀 11명 중 하나를 무료로 고른다. 옷은 상점에서 따로 — 누구나 모든 옷.
 * 저장은 서버(/api/shop/character), 경기에서는 명단에 실려 모두에게 보인다.
 */
import { characterOf, CHARACTERS } from '../core/characters.ts';
import { DATA } from '../core/data.ts';
import { authProfile, chooseCharacter } from './auth.ts';
import { bodyWait, photograph, Preview, wearing } from './char_preview.ts';
import { helpTip } from './help_tip.ts';
import { escapeHtml } from './hud.ts';
import { bodiesReady, newBodyOn } from './skinned_body.ts';

/** 얼굴 카드 (모두 기본 옷 — 얼굴만 비교되게). 처음 열 때 한 번 찍는다 */
let faces: ReadonlyMap<string, string> | null = null;
function facePics(): ReadonlyMap<string, string> {
  if (faces) return faces;
  const pics = photograph(Object.keys(CHARACTERS).map((id) => ({ key: id, look: wearing(DATA.economy.defaultSkin, id) })), 'face');
  if (pics.size && (!newBodyOn() || bodiesReady())) faces = pics;
  return pics;
}

/** root 안에 그린다. 돌려주는 함수를 부르면 정리한다(3D 미리보기 해제) */
export function mountCharacters(root: HTMLElement): () => void {
  const first = authProfile();
  if (!first) return () => {};
  let profile = first;
  let selected = characterOf(profile.character) ? profile.character : '';
  let busy = false;
  let mounted = true;

  root.innerHTML = `
    <div class="shop characters">
      <header class="pane-head">
        <h2>캐릭터 ${helpTip('얼굴·머리·남녀를 무료로 골라요. 능력 차이는 없어요.\n옷은 상점의 상자에서 따로 모아요. 어떤 캐릭터든 모든 옷을 입을 수 있어요.')}</h2>
      </header>
      <div class="shop-body">
        <section class="shop-preview">
          <canvas id="ch-canvas" aria-label="캐릭터 미리보기 (끌어서 돌리기)"></canvas>
          <div class="pv-info">
            <h3 id="ch-name"></h3>
            <p class="pv-desc" id="ch-desc"></p>
            <button type="button" class="primary" id="ch-action"></button>
            <p class="error shop-msg" id="ch-msg" role="alert"></p>
          </div>
        </section>
        <section class="shop-right"><div class="shop-grid" id="ch-grid"></div></section>
      </div>
    </div>`;
  const $ = (id: string) => root.querySelector<HTMLElement>(`#${id}`)!;
  const preview = new Preview($('ch-canvas') as HTMLCanvasElement);
  preview.show(wearing(profile.skin, selected));

  const say = (msg: string, ok = false) => {
    $('ch-msg').textContent = msg;
    $('ch-msg').classList.toggle('ok', ok);
  };
  const wait = bodyWait();
  let pics: ReadonlyMap<string, string> = wait ? new Map<string, string>() : facePics();

  const render = () => {
    const mine = characterOf(profile.character) ? profile.character : '';
    $('ch-grid').innerHTML = Object.entries(CHARACTERS)
      .map(([id, c]) => {
        const img = pics.get(id);
        return `<button type="button" class="skin-card face-card${id === selected ? ' sel' : ''}" data-id="${id}" aria-pressed="${id === mine}">
          ${img ? `<img src="${img}" alt="">` : ''}${id === mine ? '<b class="sk-state on">내 캐릭터</b>' : ''}<span class="sk-name">${escapeHtml(c.name)}</span></button>`;
      })
      .join('');
    for (const b of root.querySelectorAll<HTMLButtonElement>('.face-card')) {
      b.onclick = () => {
        if (busy || selected === b.dataset.id) return;
        selected = b.dataset.id!;
        say('');
        preview.show(wearing(profile.skin, selected));
        render();
      };
    }
    $('ch-name').textContent = characterOf(selected)?.name ?? '아직 고르지 않았어요';
    $('ch-desc').textContent = !selected ? '고르기 전에는 얼굴이 자동으로 정해져요' : newBodyOn() ? '' : "화질 설정의 '캐릭터 모델'이 예전이면 남녀만 바뀌어 보여요";
    const act = $('ch-action') as HTMLButtonElement;
    act.textContent = !selected ? '오른쪽에서 고르세요' : selected === mine ? '내 캐릭터' : '이 캐릭터로 하기';
    act.disabled = busy || !selected || selected === mine;
    act.onclick = async () => {
      if (busy) return;
      busy = true;
      render();
      const r = await chooseCharacter(selected);
      if (!mounted) return;
      busy = false;
      if (r.ok) profile = r.profile;
      render();
      say(r.ok ? '골랐어요. 다음 경기부터 모두에게 보여요' : r.error, r.ok);
    };
  };
  render();
  if (wait)
    void wait.then(() => {
      if (!mounted) return;
      pics = facePics();
      render();
    });

  return () => {
    mounted = false;
    preview.dispose();
  };
}
