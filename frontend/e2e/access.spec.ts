import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';

// A reload, lost access, and what embeddings are called.
let folder: string;
let server: Server;
const LOST = 'Open Tessellum again from where you started it';
const ABSENT = /no spatial coordinates|no embeddings|missing or wrong token/;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-access-'));
  server = await serve('../benchmarks/fixtures/small.h5ad', 8870, folder);
  const made = await fetch(`${server.url}/api/runs`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'kept' }),
  });
  if (!made.ok) throw new Error(await made.text());
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

async function open(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.view().firstFrameAt != null);
}

/** Pictures in light and dark, with no fault that Axe finds in the message. */
async function picture(page: Page, name: string, message?: string) {
  await page.mouse.move(0, 0);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(400); // colours fade
    if (message) {
      const { violations } = await new AxeBuilder({ page }).include(message).analyze();
      expect(violations, `${name}, ${colorScheme}`).toEqual([]);
    }
    await page.screenshot({ path: `test-results/access-${name}-${colorScheme}.png` });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

test('an embedding is named with where it is from, in full', async ({ page }) => {
  await open(page);
  const picker = page.locator('#embedding-picker');
  await expect(picker).toContainText('UMAP (from the file)');
  const cut = await picker
    .locator('.cds--list-box__label')
    .evaluate((label) => label.scrollWidth - label.clientWidth);
  expect(cut).toBe(0);
  await picture(page, 'embedding-name');
});

test('a reload keeps the dataset and the analysis', async ({ page }) => {
  await page.unroute('**/api/session');
  await open(page);
  await page.getByRole('tab', { name: 'Project' }).click();
  await page.locator('#run-picker').click();
  await page.getByRole('option', { name: 'kept', exact: true }).click();
  await page.waitForFunction(() => window.__tessellum!.dataset().run === 'kept');
  await expect(page.getByTestId('session-saved')).toContainText('Session saved', {
    timeout: 20_000,
  });
  expect(page.url()).not.toContain(TOKEN);
  await page.reload();
  await page.getByRole('button', { name: 'Restore' }).click();
  await page.waitForFunction(() => window.__tessellum!.dataset().run === 'kept');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('small.h5ad');
  expect(page.url()).not.toContain(TOKEN);
});

test('without access, the page says what to do and nothing about absent data', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(server.url);
  await expect(page.getByText(LOST)).toBeVisible();
  await expect(page.getByText(ABSENT)).toHaveCount(0);
  await picture(page, 'lost', '.access-lost');

  // A token that the backend refuses is dropped.
  await page.evaluate(() => sessionStorage.setItem('tessellum.token', 'old'));
  await page.reload();
  await expect(page.getByText(LOST)).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test('access lost while working is said once, over the views', async ({ page }) => {
  await open(page);
  await page.route('**/api/obs/**', (route) =>
    route.fulfill({ status: 401, json: { detail: 'missing or wrong token' } }),
  );
  await page.locator('#colour-by').click();
  await page.getByRole('option', { name: 'condition', exact: true }).click();
  await expect(page.getByText(LOST)).toHaveCount(1);
  await expect(page.getByTestId('embedding-canvas')).toBeVisible();
  await expect(page.getByText(ABSENT)).toHaveCount(0);
  await picture(page, 'lost-while-working', '.session-error');
});

test('while the dataset is loading, no view says that data is absent', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/api\/dataset(\?|$)/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await expect(page.getByRole('region', { name: 'Embedding view' })).toContainText('Loading…');
  await expect(page.getByRole('region', { name: 'Spatial view' })).toContainText('Loading…');
  await expect(page.getByText(ABSENT)).toHaveCount(0);
  release();
  await expect(page.locator('#embedding-picker')).toContainText('UMAP (from the file)');
});
