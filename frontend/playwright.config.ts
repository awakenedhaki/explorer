import os from 'node:os';
import path from 'node:path';

import { defineConfig, devices } from '@playwright/test';

export const TOKEN = 'e2e-token';
/** Keeps sessions out of the user data directory. */
export const DATA_DIR = path.join(os.tmpdir(), 'explorer-e2e-data');
const PORT = 8799;
// CI points EXPLORER_CMD at an installed wheel; locally the dev environment.
const explorer = process.env.EXPLORER_CMD ?? 'uv run explorer';
// The benchmark points this at a large prepared store.
const dataset = process.env.EXPLORER_DATASET ?? '../benchmarks/fixtures/small.h5ad';

export default defineConfig({
  testDir: 'e2e',
  testIgnore: process.env.BENCH ? [] : ['bench.spec.ts'],
  // WebGL output differs by renderer, so screenshot baselines are per platform.
  // Missing baselines are written on first run; commit the ones CI uploads.
  snapshotPathTemplate: '{testDir}/__screenshots__/{platform}/{arg}{ext}',
  updateSnapshots: 'missing',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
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
    command: `${explorer} launch ${dataset} --dev --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    env: { EXPLORER_DEV_TOKEN: TOKEN, EXPLORER_DATA_DIR: DATA_DIR },
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
