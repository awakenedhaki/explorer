import { defineConfig, devices } from '@playwright/test';

export const TOKEN = 'e2e-token';
const PORT = 8799;
// CI points EXPLORER_CMD at an installed wheel; locally the dev environment.
const explorer = process.env.EXPLORER_CMD ?? 'uv run explorer';

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `${explorer} launch ../benchmarks/fixtures/small.h5ad --dev --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    env: { EXPLORER_DEV_TOKEN: TOKEN },
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
