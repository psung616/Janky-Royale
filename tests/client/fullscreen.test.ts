import { beforeEach, describe, expect, it, vi } from 'vitest';

/** 브라우저 없이 fullscreen.ts 를 돌리려고 document·navigator 등을 흉내 낸다 */
function fakeBrowser(opts: { ua: string; enabled: boolean; touch: boolean; stored?: string | null }) {
  const store = new Map<string, string>();
  if (opts.stored != null) store.set('janky_royale.fullscreen_auto', opts.stored);
  const requests: unknown[] = [];
  const doc = {
    fullscreenEnabled: opts.enabled,
    fullscreenElement: null as unknown,
    documentElement: { requestFullscreen: (o: unknown) => (requests.push(o), Promise.resolve()) },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('navigator', { userAgent: opts.ua, platform: 'x', maxTouchPoints: opts.touch ? 5 : 0 });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: opts.touch ? q === '(pointer: coarse)' : q === '(any-pointer: fine)' }));
  vi.stubGlobal('document', doc);
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  return { doc, requests, store };
}

describe('전체 화면 (RC-061)', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('안드로이드: 자동 전체 화면 기본 켬, 경기 들어갈 때 요청', async () => {
    const b = fakeBrowser({ ua: 'Mozilla/5.0 (Linux; Android 14) Chrome/130', enabled: true, touch: true });
    const fs = await import('../../src/client/fullscreen.ts');
    expect(fs.fsSupported()).toBe(true);
    expect(fs.loadAutoFullscreen()).toBe(true);
    fs.enterAutoFullscreen();
    expect(b.requests).toEqual([{ navigationUI: 'hide' }]);
  });

  it('PC: 자동은 기본 끔, 버튼으로는 켜짐, 끄기 설정이 저장된다', async () => {
    const b = fakeBrowser({ ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130', enabled: true, touch: false });
    const fs = await import('../../src/client/fullscreen.ts');
    expect(fs.loadAutoFullscreen()).toBe(false);
    fs.enterAutoFullscreen();
    expect(b.requests).toHaveLength(0);
    fs.toggleFullscreen();
    expect(b.requests).toHaveLength(1);
    fs.saveAutoFullscreen(true);
    expect(b.store.get('janky_royale.fullscreen_auto')).toBe('1');
    expect(fs.loadAutoFullscreen()).toBe(true);
  });

  it('아이폰 Safari: 지원 안 함 → 홈 화면에 추가 안내, 설정 칸엔 자동 체크 대신 안내', async () => {
    fakeBrowser({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari', enabled: false, touch: true });
    const fs = await import('../../src/client/fullscreen.ts');
    expect(fs.fsSupported()).toBe(false);
    expect(fs.isIos).toBe(true);
    expect(fs.enterFullscreen()).toBe(false);
    expect(fs.fullscreenGuideText()).toContain('홈 화면에 추가');
    const html = fs.fullscreenControlsHtml();
    expect(html).not.toContain('fs-auto-check');
    expect(html).toContain('fs-note');
  });

  it('이미 전체 화면이면 버튼 글자는 끄기', async () => {
    const b = fakeBrowser({ ua: 'Chrome', enabled: true, touch: false });
    const fs = await import('../../src/client/fullscreen.ts');
    expect(fs.fullscreenButtonLabel()).toBe('전체 화면');
    b.doc.fullscreenElement = {};
    expect(fs.isFullscreen()).toBe(true);
    expect(fs.fullscreenButtonLabel()).toBe('전체 화면 끄기');
  });
});
