/**
 * 링크 공유 미리보기 그림(OG, 1200×630)을 만든다 (RC-051): 전장 그림 + 로고를 HTML 로 합성해 헤드리스 Chrome 으로 찍는다.
 *   node scripts/make_og.mjs            → public/images/og.png
 * 새 의존성 없음 — 이 PC 에 설치된 Chrome 을 쓴다 (경로가 다르면 CHROME=경로).
 * 결과 파일은 저장소에 커밋한다(배포 서버는 Chrome 없이 그 파일만 제공). 로고·그림을 바꾸면 다시 실행.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const img = pathToFileURL(join(root, 'public/images/splash_battle.webp')).href;
const out = join(root, 'public/images/og.png');
const candidates = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
const chrome = candidates.find((p) => p && existsSync(p));
if (!chrome) throw new Error('Chrome 을 찾지 못했습니다. CHROME=크롬경로 node scripts/make_og.mjs');

// 첫 화면과 같은 로고 모양(RC-049): 굵고 좁은 대문자 + 아래 금색 막대, 왼쪽 어둡게
const html = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;width:1200px;height:630px;overflow:hidden;background:#0d0709}
.bg{position:absolute;inset:0;background:url('${img}') center 40%/cover}
.shade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(8,6,6,.86) 0%,rgba(8,6,6,.6) 34%,rgba(8,6,6,0) 64%),radial-gradient(ellipse at center,rgba(0,0,0,0) 45%,rgba(0,0,0,.5) 100%)}
.box{position:absolute;left:84px;top:50%;transform:translateY(-50%);color:#f1ebde;font-family:'Bahnschrift','DIN Condensed','Roboto Condensed','Liberation Sans Narrow','Arial Narrow',sans-serif}
h1{margin:0;font-size:104px;line-height:1;font-weight:700;letter-spacing:.06em;font-stretch:75%;text-shadow:0 3px 0 #14110e,0 14px 34px rgba(0,0,0,.75)}
h1::after{content:'';display:block;width:40%;height:7px;margin-top:14px;background:#e3a83e;clip-path:polygon(3% 0,100% 0,97% 100%,0 100%)}
p{margin:22px 0 0;font:700 30px 'Noto Sans CJK KR','Noto Sans CJK JP','Malgun Gothic',sans-serif;letter-spacing:.28em;color:#e6dccb;text-shadow:0 2px 8px rgba(0,0,0,.9)}
</style><div class="bg"></div><div class="shade"></div><div class="box"><h1>JANKY ROYALE</h1><p>최후의 1인이 될 때까지</p></div>`;

const dir = mkdtempSync(join(tmpdir(), 'jr_og_'));
const page = join(dir, 'og.html');
writeFileSync(page, html);
execFileSync(chrome, ['--headless=new', '--no-sandbox', '--hide-scrollbars', '--disable-gpu', '--allow-file-access-from-files', `--screenshot=${out}`, '--window-size=1200,630', '--virtual-time-budget=3000', pathToFileURL(page).href], { stdio: 'inherit' });
console.log('만듦:', out);
