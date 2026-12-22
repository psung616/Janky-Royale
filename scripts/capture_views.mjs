/**
 * 같은 자리·같은 각도로 화면을 찍는다 (RC-176, 비주얼 대개편 — 그림을 고치기 전과 후를 나란히 비교하려고).
 * 개발 서버(npm run dev 또는 npx vite)의 측정 모드 `?bench=화질&mute` 를 헤드리스 Chrome 으로 연다 — 시드가 고정이고 로그인·게임 서버가 필요 없다.
 *
 *   node scripts/capture_views.mjs <저장할 폴더> [--url http://localhost:5173] [--only high,medium,low,phone] [--views ridge_a,town] [--query style=classic]
 *   node scripts/capture_views.mjs --compare <전 폴더> <후 폴더> <결과.jpg> --pairs high/ridge_a,medium/town    # 전후를 한 장으로 (300KB 이하)
 *
 * 의존성 없음: Chrome 의 DevTools 프로토콜을 Node 내장 WebSocket 으로 부른다. Chrome 자리가 다르면 CHROME 환경변수.
 * 화면은 Page.captureScreenshot 으로 찍는다 — canvas.toDataURL 은 알파까지 담아 낮음·중간의 풀이 까맣게 나온다(실제 화면은 정상).
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
/** 화질별 창 크기. 390px 폭은 --window-size 로 안 돼서 setDeviceMetricsOverride 로 준다 */
const SCREENS = {
  high: { q: 'bench=high', w: 1920, h: 1080 },
  medium: { q: 'bench=medium', w: 1920, h: 1080 },
  low: { q: 'bench=low', w: 1920, h: 1080 },
  phone: { q: 'bench=low&touch', w: 390, h: 844, mobile: true },
};
/** 카메라 자리: x, z, yaw, pitch — 높이는 땅 + 1.85m, 세로 시야각 55° */
const VIEWS = {
  ridge_a: [310, 150, 0, -0.03],
  ridge_b: [310, 150, 3.14, -0.03],
  town: [-55, -234, 0, 0],
  city: [-350, -252, 0, 0.05],
};
/** 사람·차·수송기·UFO·1인칭 팔·상점 카드(옷 11벌)는 자리를 화면 안에서 계산한다 */
const SPECIAL = ['char_front', 'char_back', 'char_fade', 'vehicle', 'plane', 'ufo', 'first_person', 'shop'];
const EYE = 1.85;
const FOV = 55;

const argv = process.argv.slice(2);
const opt = (name, d) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv.splice(i, 2)[1] : d;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 헤드리스 Chrome 하나를 띄워 fn 에 명령 함수를 준다. 끝나면 닫고 임시 프로필을 지운다 */
async function withChrome(fn) {
  const prof = mkdtempSync(join(tmpdir(), 'jr_capture_'));
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run', '--mute-audio', '--hide-scrollbars', '--allow-file-access-from-files', '--use-angle=d3d11', '--ignore-gpu-blocklist', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  try {
    const port = await new Promise((ok, no) => {
      let log = '';
      chrome.stderr.on('data', (d) => {
        log += d;
        const m = /ws:\/\/127\.0\.0\.1:(\d+)\//.exec(log);
        if (m) ok(m[1]);
      });
      chrome.on('error', no);
      setTimeout(() => no(new Error('Chrome 이 열리지 않음')), 20000).unref();
    });
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0;
    const wait = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      wait.get(m.id)?.(m);
      wait.delete(m.id);
    };
    // 연결이 끊기거나 답이 없으면 멈춰 있지 않고 실패로 알린다
    ws.onclose = () => { for (const f of wait.values()) f({ error: { message: 'Chrome 연결이 끊김' } }); };
    const cmd = (method, params = {}) => new Promise((ok, no) => {
      const late = setTimeout(() => no(new Error(`${method}: 30초 동안 답이 없음`)), 30000);
      wait.set(++id, (m) => { clearTimeout(late); if (m.error) no(new Error(`${method}: ${m.error.message}`)); else ok(m); });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const run = async (expression) => {
      const { result } = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    };
    await cmd('Page.enable');
    await fn({ cmd, run });
    await cmd('Browser.close').catch(() => {});
  } finally {
    if (chrome.exitCode === null) await Promise.race([new Promise((r) => chrome.on('exit', r)), sleep(3000)]);
    chrome.kill();
    // Windows 에서는 Chrome 이 파일을 늦게 놓아 임시 폴더를 못 지울 때가 있다 — 그림은 이미 다 찍었으니 실패로 치지 않는다
    try {
      rmSync(prof, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
      console.warn(`임시 폴더를 지우지 못함: ${prof}`);
    }
  }
}

/** 화면 안에서 도는 코드: 게임 반복을 멈추고 카메라 자리를 잡는 함수 __shot 을 만든다 */
const SETUP = `(async () => {
  const { terrainAt, isBlocked } = await import('/src/core/map.ts');
  const { forward } = await import('/src/client/camera_rig.ts');
  const { Humanoid } = await import('/src/client/humanoid.ts');
  const { preloadBodies } = await import('/src/client/skinned_body.ts');
  await preloadBodies();
  // 게임 반복을 멈춘다. 이미 예약된 프레임이 카메라를 수송기로 되돌리지 않게 두 프레임 흘려보낸 뒤에 찍는다
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = () => 0;
  await new Promise((r) => raf(() => raf(r)));
  const view = document.getElementById('view');
  for (const e of document.body.querySelectorAll('*')) if (e !== view && !e.contains(view)) e.style.visibility = 'hidden';
  const { state, world, localNet } = window.__game;
  const map = state.map;
  let man = null;
  const place = (x, y, z, yaw, pitch, sx = x, sy = y - ${EYE}, sz = z) => {
    const f = forward(yaw, pitch);
    world.camera.fov = ${FOV};
    world.camera.updateProjectionMatrix();
    world.camera.position.set(x, y, z);
    world.camera.lookAt(x + f.x, y + f.y, z + f.z);
    world.camera.updateMatrixWorld();
    world.placeSun(sx, sy, sz);
  };
  window.__shot = async (name, at) => {
    if (man) man.root.visible = false;
    world.setViewModel(false, null);
    document.getElementById('cap_shop')?.remove();
    if (at) place(at[0], terrainAt(map, at[0], at[1]) + ${EYE}, at[1], at[2], at[3]);
    else if (name.startsWith('char')) {
      // (100, 40) 에서 가장 가까운 빈 땅 (앞뒤 카메라 자리까지)
      let p = null;
      for (let r = 0; r < 60 && !p; r += 3) for (let a = 0; a < 12 && !p; a++) {
        const x = 100 + Math.cos(a / 12 * Math.PI * 2) * r, z = 40 + Math.sin(a / 12 * Math.PI * 2) * r;
        if ([-3, 0, 3].every((d) => !isBlocked(map, x, z + d, 1.5))) p = { x, z };
      }
      const y = terrainAt(map, p.x, p.z);
      if (!man) {
        man = new Humanoid(0, 0x3a8dff);
        man.setLod(0);
        man.setOutline(world.olMode !== 'off');
        for (let i = 0; i < 60; i++) man.animate(0.03, 0, 'ground');
        world.scene.add(man.root);
      }
      man.root.visible = true;
      man.setOpacity(name === 'char_fade' ? 0.35 : 1); // 카메라가 가까울 때 비켜 주는 모습
      man.root.position.set(p.x, y, p.z);
      const s = name === 'char_back' ? -1 : 1;
      place(p.x, y + 1.25, p.z + 2.9 * s, s > 0 ? Math.PI : 0, -0.06, p.x, y, p.z);
    } else if (name === 'vehicle') {
      // 먼 차는 숨겨져 있으므로 카메라가 옆에 있는 것처럼 한 번 맞춘다
      const list = localNet.match.vehicles.map((v) => ({ id: v.id, kind: v.kind, x: v.x, y: v.y ?? v.alt ?? terrainAt(map, v.x, v.z), z: v.z, yaw: v.yaw, speed: 0 }));
      const v = list[0];
      world.vehicles.sync(list, 0, v.x, v.z);
      place(v.x + 2.2, v.y + 1.7, v.z - 2.8, Math.atan2(-2.2, 2.8), -0.3, v.x, v.y, v.z);
    } else if (name === 'ufo') {
      const y = terrainAt(map, 100, 40);
      world.ufos.add({ id: 9999, x: 100, z: 40, y, fromX: 0, fromZ: 0, h: 14, t0: 0, t1: 1, t2: 1e6, t3: 2e6, landed: false });
      world.ufos.update(5, 100, 40);
      place(100, y + 3, 40 - 24, 0, 0.32, 100, y, 40);
    } else if (name === 'first_person') {
      const gun = Object.values(localNet.match.data.items.weapons)[0];
      world.setViewModel(true, { kind: 'gun', id: gun.id, color: gun.color ?? '#5a5a56' });
      const y = terrainAt(map, -55, -234);
      for (let i = 0; i < 60; i++) world.updateFirstPerson(-55, -234, y, 0, 0, 0.03, 0, false);
    } else if (name === 'shop') {
      const { photograph, wearing } = await import('/src/client/char_preview.ts');
      const { DATA } = await import('/src/core/data.ts');
      const pics = photograph(Object.keys(DATA.economy.skins).map((key) => ({ key, look: wearing(key, '') })), 'body');
      const box = document.createElement('div');
      box.id = 'cap_shop';
      box.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#2b3440;display:flex;flex-wrap:wrap;align-content:center;justify-content:center;gap:12px';
      for (const src of pics.values()) box.append(Object.assign(new Image(), { src, height: innerWidth < 600 ? 180 : 460 }));
      document.body.append(box);
    } else {
      const q = world.plane.position;
      place(q.x + 22, q.y + 9, q.z - 26, Math.atan2(-22, 26), -0.24, q.x, q.y, q.z);
    }
    world.trees?.fade(null, null);
    world.render();
    world.render();
    const i = world.renderer.info.render;
    return 'draw ' + i.calls + ' · tri ' + Math.round(i.triangles / 1000) + 'k';
  };
  const gl = world.renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '?';
})()`;

async function capture(out) {
  const url = opt('url', 'http://localhost:5173').replace(/\/$/, '');
  const only = opt('only', Object.keys(SCREENS).join(',')).split(',');
  const names = opt('views', [...Object.keys(VIEWS), ...SPECIAL].join(',')).split(',');
  const extra = opt('query', '');
  // 화질마다 Chrome 하나씩 나란히 (그림만 찍으니 서로 느려져도 결과는 같다)
  await Promise.all(only.map((key) => withChrome(async ({ cmd, run }) => {
    const s = SCREENS[key];
    await cmd('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: 1, mobile: !!s.mobile });
    await cmd('Page.navigate', { url: `${url}/?${s.q}&mute${extra ? `&${extra}` : ''}` });
    const t0 = Date.now();
    while (!(await run('!!window.__game?.state && window.__game.state.warming === false').catch(() => false))) {
      if (Date.now() - t0 > 60000) throw new Error(`${key}: 경기가 시작되지 않음 (개발 서버가 켜져 있나?)`);
      await sleep(300);
    }
    await sleep(1500); // 후처리 파일(post.ts)·지평선 그림이 올 때까지
    const lines = [`[${key}] ${await run(SETUP)}`];
    mkdirSync(join(out, key), { recursive: true });
    for (const name of names) {
      const info = await run(`window.__shot(${JSON.stringify(name)}, ${JSON.stringify(VIEWS[name] ?? null)})`);
      await sleep(120);
      const { result } = await cmd('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(out, key, `${name}.png`), Buffer.from(result.data, 'base64'));
      lines.push(`  ${name}: ${info}`);
    }
    console.log(lines.join('\n'));
  })));
}

/** 전후 그림을 한 장으로: 줄마다 전(왼쪽)·후(오른쪽). 300KB 안에 들어올 때까지 JPG 품질을 낮춘다 */
async function compare(before, after, out, pairs) {
  const W = 800;
  const html = `<body style="margin:0;background:#111;color:#fff;font:600 20px 'Malgun Gothic',sans-serif;width:${W * 2 + 6}px">${pairs
    .map((p) => `<div style="display:flex;gap:6px;margin-bottom:6px">${[[before, '전'], [after, '후']]
      .map(([dir, t]) => `<div style="position:relative;width:${W}px"><img src="${pathToFileURL(resolve(dir, `${p}.png`))}" style="width:100%;display:block"><span style="position:absolute;left:0;top:0;background:#000b;padding:4px 10px">${t} · ${p}</span></div>`)
      .join('')}</div>`)
    .join('')}</body>`;
  const dir = mkdtempSync(join(tmpdir(), 'jr_compare_'));
  writeFileSync(join(dir, 'c.html'), `<!doctype html><meta charset="utf-8">${html}`);
  await withChrome(async ({ cmd, run }) => {
    await cmd('Emulation.setDeviceMetricsOverride', { width: W * 2 + 6, height: 900, deviceScaleFactor: 1, mobile: false });
    await cmd('Page.navigate', { url: String(pathToFileURL(join(dir, 'c.html'))) });
    for (let i = 0; i < 100 && !(await run(`document.images.length === ${pairs.length * 2} && [...document.images].every((i) => i.complete && i.naturalWidth)`).catch(() => false)); i++) await sleep(100);
    const height = await run('document.body.scrollHeight');
    for (let q = 88; q >= 30; q -= 6) {
      const { result } = await cmd('Page.captureScreenshot', { format: 'jpeg', quality: q, captureBeyondViewport: true, clip: { x: 0, y: 0, width: W * 2 + 6, height, scale: 1 } });
      const buf = Buffer.from(result.data, 'base64');
      if (buf.length > 300 * 1024 && q > 34) continue;
      writeFileSync(out, buf);
      console.log(`${out} — ${Math.round(buf.length / 1024)}KB (품질 ${q})`);
      break;
    }
  });
  rmSync(dir, { recursive: true, force: true });
}

if (argv[0] === '--compare') {
  const pairs = opt('pairs', 'high/ridge_a').split(',');
  await compare(argv[1], argv[2], argv[3], pairs);
} else if (argv[0] && !argv[0].startsWith('--')) await capture(argv[0]);
else console.log('쓰는 법은 이 파일 맨 위를 볼 것');
