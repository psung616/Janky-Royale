import { defineConfig } from 'vitest/config';

const SERVER_PORT = Number(process.env.PORT ?? 8787);

export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 800 }, // three.js 포함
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
  },
});
