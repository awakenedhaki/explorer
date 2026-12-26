/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import license from 'rollup-plugin-license';
import { defineConfig } from 'vite';

import { notices } from './scripts/notices';

const backend = `http://127.0.0.1:${process.env.TESSELLUM_DEV_PORT ?? '8799'}`;

export default defineConfig({
  // Relative URLs everywhere, so the app also works under a path prefix.
  base: './',
  plugins: [
    react(),
    license({
      thirdParty: {
        output: {
          file: '../backend/src/tessellum/server/static/THIRD_PARTY_NOTICES.txt',
          template: notices,
        },
      },
    }),
  ],
  build: {
    outDir: '../backend/src/tessellum/server/static',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
  // The reading notes are in ../docs.
  server: { proxy: { '/api': backend }, fs: { allow: ['..'] } },
  css: { preprocessorOptions: { scss: { quietDeps: true } } },
  test: { environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'] },
});
