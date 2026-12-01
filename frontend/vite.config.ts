/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const backend = `http://127.0.0.1:${process.env.EXPLORER_DEV_PORT ?? '8799'}`;

export default defineConfig({
  // Relative URLs everywhere, so the app also works under a path prefix.
  base: './',
  plugins: [react()],
  build: {
    outDir: '../backend/src/explorer/server/static',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
  server: { proxy: { '/api': backend } },
  css: { preprocessorOptions: { scss: { quietDeps: true } } },
  test: { environment: 'jsdom', include: ['src/**/*.test.ts'] },
});
