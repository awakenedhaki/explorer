import os from 'node:os';
import path from 'node:path';

import { defineConfig } from '@playwright/test';

export const TOKEN = 'e2e-token';
export const BACKEND = 'http://127.0.0.1:8840';

export default defineConfig({
  testDir: 'e2e',
  workers: 1, // one app at a time
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: process.env.CI ? 180_000 : 60_000,
  expect: { timeout: process.env.CI ? 30_000 : 10_000 },
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  webServer: {
    command: 'uv run tessellum launch ../benchmarks/fixtures/small.h5ad --dev --port 8840',
    url: `${BACKEND}/api/health`,
    env: {
      TESSELLUM_DEV_TOKEN: TOKEN,
      TESSELLUM_WORKSPACE: path.join(os.tmpdir(), 'tessellum-desktop-e2e'),
    },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
