/**
 * 접속 환경 판별: 웹(브라우저 탭) / 앱(홈 화면에 추가한 PWA), PC / 모바일(터치).
 * 서버에 hello 와 함께 보내 접속 기록에 남긴다 (클라이언트가 스스로 알리는 값이라 표시·통계용).
 */
import type { ClientInfo } from '../core/protocol.ts';

const query = new URLSearchParams(location.search);
const mq = (q: string): boolean => typeof matchMedia === 'function' && matchMedia(q).matches;

/** 홈 화면 앱으로 실행 중인가 (Android·PC Chrome 은 display-mode, iOS Safari 는 navigator.standalone) */
export const isApp: boolean =
  mq('(display-mode: fullscreen)') || mq('(display-mode: standalone)') || mq('(display-mode: minimal-ui)') || (navigator as { standalone?: boolean }).standalone === true;

/**
 * 터치 조작을 쓸 기기인가: 주 입력이 손가락(coarse)이고 마우스가 없으면 모바일.
 * 주소에 ?touch 를 붙이면 PC 에서도 터치 조작 화면을 띄운다 (테스트용).
 */
export const isTouch: boolean = query.has('touch') || (mq('(pointer: coarse)') && !mq('(any-pointer: fine)'));

export const clientInfo: ClientInfo = { kind: isApp ? 'app' : 'web', device: isTouch ? 'mobile' : 'pc' };

/** 앱 설치(홈 화면 추가)와 서비스 워커. 개발 서버에서는 등록하지 않는다 (Vite 의 새로고침과 충돌) */
export function registerServiceWorker(): void {
  if (import.meta.env.DEV || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

/** 모바일 웹에서 경기 시작 전에 전체 화면 + 가로 고정을 시도한다 (앱은 매니페스트가 처리) */
export function enterMobileFullscreen(): void {
  if (!isTouch || isApp) return;
  const el = document.documentElement;
  if (document.fullscreenElement || !el.requestFullscreen) return;
  el.requestFullscreen({ navigationUI: 'hide' })
    .then(() => (screen.orientation as { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
    .catch(() => {});
}
