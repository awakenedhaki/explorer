import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { TOKEN } from '../playwright.config';

/** Open the app with the token, failing on console errors and outside requests. */
async function open(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
  page.on('request', (request) => {
    const host = new URL(request.url()).hostname;
    if (host !== '127.0.0.1') problems.push(`request outside this machine: ${request.url()}`);
  });
  await page.goto(`/?token=${TOKEN}`);
  await expect(page.getByTestId('cell-count')).toHaveText('10,000');
  return problems;
}

test('shows the small fixture and makes no outside requests', async ({ page }) => {
  const problems = await open(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('small.h5ad');
  const summary = page.getByRole('region', { name: 'Dataset summary' });
  await expect(summary.getByText('X_umap')).toBeVisible();
  await expect(summary.getByText('s6')).toBeVisible();
  expect(page.url()).not.toContain(TOKEN);
  // Release builds, as installed from a wheel in CI, carry no test hook.
  if (process.env.E2E_HOOK !== '0') {
    const state = await page.evaluate(() => window.__explorer?.dataset().status);
    expect(state).toBe('ready');
  }
  await page.waitForLoadState('networkidle');
  expect(problems).toEqual([]);
});

test('side panels collapse and expand by keyboard', async ({ page }) => {
  await open(page);
  const button = page.getByRole('button', { name: 'Collapse summary' });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('cell-count')).toBeHidden();
  await page.getByRole('button', { name: 'Expand summary' }).press('Enter');
  await expect(page.getByTestId('cell-count')).toBeVisible();
});

test('without the token the summary explains the failure', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Could not load the dataset')).toBeVisible();
  await expect(page.getByText('missing or wrong token')).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`no serious accessibility violations, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await open(page);
    const theme = colorScheme === 'dark' ? 'cds--g100' : 'cds--g10';
    await expect(page.locator(`.app.${theme}`)).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const serious = results.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(serious.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}
