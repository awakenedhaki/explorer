/** The image switches, by mouse and by keyboard. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';

let stains: Server;
let folder: string;
test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-panel-'));
  // One sample with two images of four channels, `stains` and `decimals`.
  const store = path.join(folder, 'stains.tessellum.zarr');
  const settings = path.join(folder, 'settings.json');
  writeFileSync(settings, '{"stains": {}, "decimals": {}}');
  execFileSync('uv', ['run', 'python', 'e2e/channels.py', store, settings, folder]);
  stains = await serve(store, 8841, folder);
});
test.afterAll(() => {
  stains?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

async function open(page: Page, server: Server) {
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.spatial().image != null);
}
const settle = async (page: Page) => {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(400);
};

test('one image is on at a time, and each keeps its opacity', async ({ page }) => {
  const fetched: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/\/(raw|tiles)\//.test(url.pathname)) fetched.push(url.searchParams.get('name')!);
  });
  await open(page, stains);
  await settle(page);
  const camera = () => page.evaluate(() => window.__tessellum!.spatial().camera);
  const before = await camera();
  const first = await page.evaluate(() => window.__tessellum!.spatial().image!.source);
  const other = first === 'stains' ? 'decimals' : 'stains';
  expect(new Set(fetched)).toEqual(new Set([first]));
  const image = (name: string) => page.getByRole('switch', { name, exact: true });
  await expect(image(first)).toBeChecked();
  await expect(image(other)).not.toBeChecked();

  const opacity = page.getByRole('slider', { name: 'Image opacity' });
  await opacity.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(opacity).toHaveAttribute('aria-valuenow', '0.95');
  await settle(page);

  fetched.length = 0;
  await image(other).focus();
  await page.keyboard.press('Space');
  await expect(image(other)).toBeChecked();
  await expect(image(first)).not.toBeChecked();
  await expect(opacity).toHaveAttribute('aria-valuenow', '1');
  await settle(page);
  expect(new Set(fetched)).toEqual(new Set([other]));

  // Back and forth with a key, when the spatial view has the focus.
  await page.getByTestId('spatial-canvas').focus();
  await page.keyboard.press('i');
  await expect(image(first)).toBeChecked();
  await expect(opacity).toHaveAttribute('aria-valuenow', '0.95');

  // Off leaves only the cells, and turning on another fetches only that one.
  await page.getByText(first, { exact: true }).click();
  await expect(image(first)).not.toBeChecked();
  await expect(image(other)).not.toBeChecked();
  await settle(page);
  fetched.length = 0;
  await page.getByText(other, { exact: true }).click();
  await expect(image(other)).toBeChecked();
  await settle(page);
  expect(fetched).not.toContain(first);
  expect(await camera()).toEqual(before);
});

test('an added image that is not placed is listed, and says why it is off', async ({ page }) => {
  await open(page, stains);
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await page.getByLabel('New run').fill('panel');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: /^Regions/ }).click();
  await page.getByLabel('Add an image').fill(path.join(folder, 'stains.ome.tif'));
  await page.getByLabel('Name for it').fill('slide');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Not placed yet.')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('tab', { name: 'View' }).click();
  await expect(page.getByRole('switch', { name: 'slide' })).toBeDisabled();
  await expect(
    page.locator('.view-controls').getByText('Not placed on this sample.'),
  ).toBeVisible();
});
