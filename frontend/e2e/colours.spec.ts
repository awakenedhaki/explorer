/** Colours of channels: the picker, the palettes, and the note on similar colours. */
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
const swatch = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^Colour of ${name}, `) });
const picture = async (page: Page) => {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  return (await page.getByTestId('spatial-canvas').screenshot()).toString('base64');
};

test('a colour is chosen on the wheel, by keyboard only', async ({ page }) => {
  await open(page);
  const fetched: string[] = [];
  page.on('request', (request) => fetched.push(request.url()));
  const before = await picture(page);
  await swatch(page, 'DAPI').focus();
  await page.keyboard.press('Enter');
  await expect(swatch(page, 'DAPI')).toHaveAttribute('aria-expanded', 'true');
  const wheel = page.getByRole('slider', { name: 'Hue and saturation of DAPI' });
  // Past the presets, to the wheel.
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab');
    if (await wheel.evaluate((element) => element === document.activeElement)) break;
  }
  await expect(wheel).toBeFocused();
  await expect(wheel).toHaveAttribute('aria-valuetext', '#0060FF');
  await expect(wheel).not.toHaveCSS('outline-style', 'none');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+ArrowUp');
  // Hue 217.4 less 20 degrees, saturation 51%.
  await expect(wheel).toHaveAttribute('aria-valuenow', '197');
  const chosen = await wheel.getAttribute('aria-valuetext');
  expect(chosen).toMatch(/^#7D[0-9A-F]{2}FF$/);

  // The controls agree, and the image follows without a request.
  await expect(page.getByRole('textbox', { name: 'Hex code' })).toHaveValue(chosen!);
  await expect(swatch(page, 'DAPI')).toHaveAccessibleName(`Colour of DAPI, ${chosen}`);
  await expect(page.getByRole('combobox', { name: 'Palette' })).toContainText('Custom');
  expect(await picture(page)).not.toBe(before);
  expect(fetched.filter((url) => url.includes('/raw/'))).toEqual([]);

  // Black has no hue, but the wheel keeps its place for when it is bright again.
  const brightness = page.getByRole('slider', { name: 'Brightness (%)' });
  await brightness.focus();
  await page.keyboard.press('Home');
  if ((await wheel.getAttribute('aria-valuetext')) !== '#000000') {
    for (let i = 0; i < 100; i++) await page.keyboard.press('ArrowLeft');
  }
  await expect(wheel).toHaveAttribute('aria-valuetext', '#000000');
  await expect(wheel).toHaveAttribute('aria-valuenow', '197');
  const { violations } = await new AxeBuilder({ page }).include('.channel-panel').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});

test('by mouse, by a preset, and by hex code', async ({ page }) => {
  await open(page);
  await swatch(page, 'Boundary').click();
  const wheel = page.getByRole('slider', { name: 'Hue and saturation of Boundary' });
  const value = () => wheel.getAttribute('aria-valuetext');
  const box = (await wheel.boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
  await page.mouse.click(...at(0.5, 0.01)); // the top is red
  expect(await value()).toMatch(/^#FF0[0-9A-F]0[0-9A-F]$/);
  // Like Interior RNA, but saying so does not move the wheel.
  await expect(page.getByText('hard to tell apart')).toBeVisible();
  expect(await wheel.boundingBox()).toEqual(box);
  await page.mouse.move(...at(0.5, 0.5));
  await page.mouse.down();
  await page.mouse.move(...at(0.5, 2), { steps: 4 }); // beyond the edge
  await page.mouse.up();
  expect(await value()).toBe('#00FFFF');
  await page.mouse.move(...at(0.2, 0.2));
  expect(await value()).toBe('#00FFFF');

  const preset = page.getByRole('button', { name: 'Yellow #FFFF00' });
  await preset.click();
  await expect(preset).toHaveAttribute('aria-pressed', 'true');
  expect(await value()).toBe('#FFFF00');

  const hex = page.getByRole('textbox', { name: 'Hex code' });
  await expect(hex).toHaveValue('#FFFF00');
  for (const [text, colour] of [
    ['0080ff', '#0080FF'],
    ['08F', '#0088FF'],
    ['#123456', '#123456'],
  ] as const) {
    await hex.fill(text);
    await hex.press('Enter');
    await expect(hex).toHaveValue(colour);
    expect(await value()).toBe(colour);
  }
  await hex.fill('bluish');
  await hex.press('Tab');
  await expect(page.getByText('Not a hex code, so the colour is unchanged.')).toBeVisible();
  await expect(hex).toHaveValue('bluish');
  expect(await value()).toBe('#123456');
  await preset.click();
  await expect(hex).toHaveValue('#FFFF00');
  await expect(page.getByText('Not a hex code')).toHaveCount(0);
});

test('a palette recolours all channels, and similar colours are pointed out', async ({ page }) => {
  await open(page);
  const palette = page.getByRole('combobox', { name: 'Palette' });
  const note = page.getByText('hard to tell apart');
  await expect(palette).toContainText('Four channels');
  await expect(note).toHaveCount(0);
  await palette.click();
  await page.getByRole('option', { name: /^Classic/ }).click();
  await expect(palette).toContainText('Classic');
  await expect(swatch(page, 'Boundary')).toHaveAccessibleName('Colour of Boundary, #00FF00');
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
});
