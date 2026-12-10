import { defineConfig } from 'vitest/config';
import pkg from './package.json' with { type: 'json' };

/** 화면 오른쪽 아래 버전 표시 (RC-051) — package.json 버전을 손으로 적지 않고 넣는다 */
const APP_VERSION = pkg.version;

const SERVER_PORT = Number(process.env.PORT ?? 8787);

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  build: {
    chunkSizeWarningLimit: 800, // three.js 포함
    // 게임(index.html)과 어드민(admin.html, RC-037)은 별도 페이지 — 어드민은 three.js 를 받지 않는다
    rollupOptions: { input: { main: 'index.html', admin: 'admin.html' } },
  },
  server: {
    host: true,
    proxy: {
      '/ws': { target: `ws://localhost:${SERVER_PORT}`, ws: true },
      '/api': { target: `http://localhost:${SERVER_PORT}` },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup_flat.ts'],
  },
});
