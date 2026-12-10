/*
 * 서비스 워커: 홈 화면 앱 설치 조건을 채우고, 서버에 닿지 않을 때 안내 화면을 보여 준다.
 * 파일을 캐시하지 않는다 — 온라인 게임이라 서버 없이는 못 하고, 옛 화면이 남으면 프로토콜 버전이 어긋난다.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const OFFLINE_HTML = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Janky Royale</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:#120e0d;color:#f2f2f2;font-family:system-ui,sans-serif;text-align:center">
<div><h2>서버에 연결할 수 없습니다</h2><p>인터넷 연결을 확인한 뒤 다시 열어 주세요.</p><button onclick="location.reload()" style="font-size:18px;padding:10px 24px;border-radius:10px;border:0;background:#ffd166">다시 시도</button></div></body></html>`;

self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return; // 화면 이동만 가로챈다 (나머지는 브라우저 그대로)
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } })));
});
