import os from 'node:os';
import path from 'node:path';

import { defineConfig, devices } from '@playwright/test';

export const TOKEN = 'e2e-token';
/** Keeps sessions out of the user data directory. */
export const DATA_DIR = path.join(os.tmpdir(), 'tessellum-e2e-data');
const PORT = 8799;
// CI points TESSELLUM_CMD at an installed wheel; locally the dev environment.
const tessellum = process.env.TESSELLUM_CMD ?? 'uv run tessellum';
// The benchmark points this at a large prepared store.
const dataset = process.env.TESSELLUM_DATASET ?? '../benchmarks/fixtures/small.h5ad';

export default defineConfig({
  testDir: 'e2e',
  testIgnore: process.env.BENCH ? [] : ['bench.spec.ts'],
  // WebGL output differs by renderer, so screenshot baselines are per platform.
  // Missing baselines are written on first run; commit the ones CI uploads.
  snapshotPathTemplate: '{testDir}/__screenshots__/{platform}/{arg}{ext}',
  updateSnapshots: 'missing',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // GitHub's machines, the Macs above all, can be many times slower than a laptop.
  timeout: process.env.CI ? 180_000 : 30_000,
  expect: { timeout: process.env.CI ? 30_000 : 5_000 },
  reporter: process.env.CI
    ? [['list'], ['github'], ['html', { open: 'never' }]] // github: names failures on the run's page
    : 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // The benchmark needs the real GPU, not the software renderer.
        launchOptions: process.env.BENCH
          ? {
              args: ['--enable-gpu', '--ignore-gpu-blocklist'],
            }
          : {},
      },
    },
  ],
  webServer: {
    command: `${tessellum} launch ${dataset} --dev --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    env: { TESSELLUM_DEV_TOKEN: TOKEN, TESSELLUM_WORKSPACE: DATA_DIR },
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
