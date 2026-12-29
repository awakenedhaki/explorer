/** The settings of images in a session, and in the legend of a figure. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Not from './test', which hides sessions.
import { expect, type Page } from '@playwright/test';

import { TOKEN } from '../playwright.config';
import { test } from './policy';
import { serve, type Server } from './serve';
import { openTab } from './window';

let folder: string;
let server: Server;
test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-display-'));
  const store = path.join(folder, 'stains.tessellum.zarr');
  const settings = path.join(folder, 'settings.json');
  writeFileSync(settings, '{"stains": {}, "decimals": {}}');
  execFileSync('uv', ['run', 'python', 'e2e/channels.py', store, settings, folder]);
  server = await serve(store, 8863, folder);
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(
    () =>
      window.__tessellum?.spatial().firstFrameAt != null &&
      window.__tessellum.session().status !== 'checking',
  );
}
const state = (page: Page) =>
  page.evaluate(() => {
    const { showImage, cellStyle } = window.__tessellum!.spatial();
    const { images, opacities } = window.__tessellum!.channels();
    return { showImage, cellStyle, images, opacities, added: window.__tessellum!.images().shown };
  });
const saved = (page: Page) =>
  page.waitForResponse(
    (r) => r.url().includes('/api/session') && r.request().method() === 'PUT' && r.ok(),
    { timeout: 15_000 },
  );

test('a session keeps which image is on, and the settings of each', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  const image = (name: string) =>
    page.locator('#right-panel').getByRole('switch', { name, exact: true });
  await page.getByRole('tab', { name: 'Project' }).click();
  await page.getByLabel('New analysis').fill('display');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: /^Regions/ }).click();
  await page.getByLabel('Add an image').fill(path.join(folder, 'stains.ome.tif'));
  await page.getByLabel('Name for it').fill('slide');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Not placed yet.')).toBeVisible({ timeout: 20_000 });
  await page
    .locator('.run-images input[type=file]')
    .first()
    .setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from('2,0,0\n0,2,0\n') });
  await expect(page.getByText('Placed on this sample by a.csv.')).toBeVisible();

  // Settings for two images; the added one is on.
  await openTab(page, 'View');
  await image('decimals').focus();
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Solo Boundary' }).click();
  await image('slide').focus();
  await page.keyboard.press('Space');
  await expect(image('slide')).toBeChecked();
  await page.locator('#right-panel').getByRole('slider', { name: 'Image opacity' }).focus();
  await page.keyboard.press('ArrowLeft');
  await page.evaluate(() => {
    const change = { visible: true, colour: '#0080FF', range: [100, 30000], gamma: 2 };
    window.__tessellum!.channels().setChannel('slide', 'Interior RNA', change);
  });
  await page.getByRole('combobox', { name: 'Cells in the spatial view' }).click();
  await page.getByRole('option', { name: 'In one neutral colour' }).click();
  const before = await state(page);
  expect(before).toMatchObject({
    added: 'slide',
    cellStyle: 'neutral',
    opacities: { slide: 0.95 },
  });
  expect(before.images.decimals?.solo).toBe('Boundary');
  await saved(page);

  const fetched: string[] = [];
  page.on('request', (r) => /\/(raw|tiles)\//.test(r.url()) && fetched.push(r.url()));
  await open(page);
  // The network can be idle before the first tiles are asked for, so wait for those.
  for (let before = -1; before !== fetched.length || before === 0;) {
    before = fetched.length;
    await page.waitForTimeout(1000);
  }
  fetched.length = 0;
  await page.getByRole('button', { name: 'Restore' }).click();
  await page.waitForFunction(() => window.__tessellum!.session().status === 'on');
  expect(await state(page)).toEqual(before);
  await expect(image('slide')).toBeChecked();
  await page.waitForLoadState('networkidle');
  expect(fetched.length).toBeGreaterThan(0);
  expect(fetched.filter((url) => !url.includes('slide'))).toEqual([]);

  // One of the dataset's own images, other than the first; then none.
  for (const turn of ['decimals', null]) {
    await image(turn ?? 'decimals').focus();
    await page.keyboard.press('Space');
    await saved(page);
    await open(page);
    await page.getByRole('button', { name: 'Restore' }).click();
    await page.waitForFunction(() => window.__tessellum!.session().status === 'on');
    for (const name of ['stains', 'decimals', 'slide']) {
      await expect(image(name)).toBeChecked({ checked: name === turn });
    }
    expect((await state(page)).images).toEqual(before.images);
  }
});

test('the legend of a figure lists the channels that are drawn', async ({ page }) => {
  await open(page);
  const status = await page.evaluate(() => window.__tessellum!.session().status);
  if (status === 'offered') await page.getByRole('button', { name: 'Start fresh' }).click();
  await page.evaluate(async () => {
    const { spatial, channels } = window.__tessellum!;
    await spatial().setImage('stains');
    const range = [100, 30000.5];
    for (const name of ['Interior RNA', 'Interior protein'])
      channels().setChannel('stains', name, { visible: false });
    channels().setChannel('stains', 'Boundary', {
      visible: true,
      colour: '#0080FF',
      range,
      gamma: 2,
    });
  });
  const lines = async () => {
    await page.getByRole('button', { name: 'Export the spatial view' }).click();
    const downloading = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'SVG' }).click();
    const file = path.join(folder, 'figure.svg');
    await (await downloading).saveAs(file);
    return [...readFileSync(file, 'utf8').matchAll(/>([^<>]+)<\/text>/g)].map((m) => m[1]!);
  };
  const [, heading, first, second, ...cells] = await lines();
  expect(heading).toBe('Image: stains');
  expect(first).toMatch(/^DAPI: [\d,.]+ to [\d,.]+, gamma 1$/);
  expect(second).toBe('Boundary: 100 to 30,000.5, gamma 2');
  expect(cells.join()).not.toContain('Interior');
  await page.evaluate(() => window.__tessellum!.spatial().setShowImage(false));
  expect((await lines()).join()).not.toContain('Image:');
});
