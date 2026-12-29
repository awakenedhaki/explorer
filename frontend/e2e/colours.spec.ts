/** Colours of channels: the palettes, and the note on similar colours. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';

let folder: string;
let server: Server;
test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-colours-'));
  const store = path.join(folder, 'stains.tessellum.zarr');
  const settings = path.join(folder, 'settings.json');
  writeFileSync(settings, '{"stains": {}, "decimals": {}}');
  execFileSync('uv', ['run', 'python', 'e2e/channels.py', store, settings, folder]);
  server = await serve(store, 8864, folder);
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1800 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.spatial().image != null);
  await page.evaluate(() => window.__tessellum!.spatial().setImage('stains'));
  await page.waitForLoadState('networkidle');
}

test('a palette recolours all channels, and similar colours are pointed out', async ({ page }) => {
  await open(page);
  const palette = page.getByRole('combobox', { name: 'Palette' });
  const note = page.getByText('hard to tell apart');
  await expect(palette).toContainText('Four channels');
  await expect(note).toHaveCount(0);
  await palette.click();
  await page.getByRole('option', { name: /^Classic/ }).click();
  await expect(palette).toContainText('Classic');
  const channels = () => window.__tessellum!.channels().images.stains?.channels;
  expect((await page.evaluate(channels))?.Boundary?.colour).toBe('#00FF00');
  // Green and red.
  await expect(note).toContainText('Boundary and Interior RNA have');
  await expect(note).toContainText('The palette “Four channels” avoids this.');
  // Only channels that are shown count.
  const checkbox = page.getByRole('checkbox', { name: 'Interior RNA' });
  await checkbox.focus();
  await page.keyboard.press('Space');
  await expect(note).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(note).toBeVisible();
  await palette.click();
  await page.getByRole('option', { name: 'Four channels' }).click();
  await expect(note).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).include('.channel-panel').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});
