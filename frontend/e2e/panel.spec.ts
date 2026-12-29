/** The image switches and the channel panel, by mouse and by keyboard. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';
import { openTab } from './window';

const SPOTS = path.resolve(import.meta.dirname, '../../benchmarks/fixtures/spots.h5ad');
let stains: Server;
let grey: Server;
let folder: string;
test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-panel-'));
  // One sample with two images of four channels, `stains` and `decimals`.
  const store = path.join(folder, 'stains.tessellum.zarr');
  const settings = path.join(folder, 'settings.json');
  writeFileSync(settings, '{"stains": {}, "decimals": {}}');
  execFileSync('uv', ['run', 'python', 'e2e/channels.py', store, settings, folder]);
  // Two samples with a grey image, the second half as bright.
  const script = path.join(folder, 'grey.py');
  writeFileSync(
    script,
    [
      'import sys, anndata',
      'data = anndata.read_h5ad(sys.argv[1])',
      "for sample, share in (('s1', 1), ('s2', 0.5)):",
      "    images = data.uns['spatial'][sample]['images']",
      "    images['hires'] = (images['hires'].min(axis=2) * share).astype('uint8')",
      'data.write_h5ad(sys.argv[2])',
    ].join('\n'),
  );
  const file = path.join(folder, 'grey.h5ad');
  execFileSync('uv', ['run', 'python', script, SPOTS, file]);
  [stains, grey] = await Promise.all([serve(store, 8861, folder), serve(file, 8862, folder)]);
});
test.afterAll(() => {
  stains?.stop();
  grey?.stop();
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
const picture = async (page: Page) =>
  (await page.getByTestId('spatial-canvas').screenshot()).toString('base64');

test('one image is on at a time, and each keeps its settings', async ({ page }) => {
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
  const image = (name: string) =>
    page.locator('#right-panel').getByRole('switch', { name, exact: true });
  await expect(image(first)).toBeChecked();
  await expect(image(other)).not.toBeChecked();

  const opacity = page.locator('#right-panel').getByRole('slider', { name: 'Image opacity' });
  await opacity.focus();
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('checkbox', { name: 'Boundary' }).focus();
  await page.keyboard.press('Space');
  await expect(opacity).toHaveAttribute('aria-valuenow', '0.95');
  await settle(page);

  fetched.length = 0;
  await image(other).focus();
  await page.keyboard.press('Space');
  await expect(image(other)).toBeChecked();
  await expect(image(first)).not.toBeChecked();
  await expect(opacity).toHaveAttribute('aria-valuenow', '1');
  await expect(page.getByRole('checkbox', { name: 'Boundary' })).toBeChecked();
  await settle(page);
  expect(new Set(fetched)).toEqual(new Set([other]));

  // Back and forth with a key, when the spatial view has the focus.
  await page.getByTestId('spatial-canvas').focus();
  await page.keyboard.press('i');
  await expect(image(first)).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Boundary' })).not.toBeChecked();
  await expect(opacity).toHaveAttribute('aria-valuenow', '0.95');

  // Off leaves only the cells, and turning on another fetches only that one.
  await page.locator('#right-panel').getByText(first, { exact: true }).click();
  await expect(image(first)).not.toBeChecked();
  await expect(image(other)).not.toBeChecked();
  await expect(page.getByRole('group', { name: 'Channels', exact: true })).toHaveCount(0);
  await settle(page);
  fetched.length = 0;
  await page.locator('#right-panel').getByText(other, { exact: true }).click();
  await expect(image(other)).toBeChecked();
  await settle(page);
  expect(fetched).not.toContain(first);
  expect(await camera()).toEqual(before);
});

test('each control of a channel works by mouse and by keyboard', async ({ page }) => {
  await open(page, stains);
  await page.evaluate(() => {
    const { setChannel } = window.__tessellum!.channels();
    setChannel('stains', 'DAPI', { colour: '#FFFFFF' }); // as Solo shows it
    for (const name of ['Boundary', 'Interior RNA', 'Interior protein'])
      setChannel('stains', name, { visible: false });
    return window.__tessellum!.spatial().setImage('stains');
  });
  const channel = (name: string) => page.getByRole('group', { name, exact: true });
  const shown = (name: string) => channel(name).getByRole('checkbox');
  const settings = (name: string) =>
    page.evaluate((of) => window.__tessellum!.channels().images.stains?.channels[of], name);
  await settle(page);
  const dapi = await picture(page);

  await channel('Boundary').getByText('Boundary').click();
  await expect(shown('Boundary')).toBeChecked();
  await settle(page);
  const both = await picture(page);
  expect(both).not.toBe(dapi);

  // Solo, and back to what was shown.
  const solo = channel('DAPI').getByRole('button', { name: 'Solo DAPI' });
  await solo.click();
  await expect(solo).toHaveAttribute('aria-pressed', 'true');
  await expect(channel('Boundary').getByRole('slider')).toHaveCount(0);
  await page.mouse.move(0, 0);
  await settle(page);
  expect(await picture(page)).toBe(dapi);
  await solo.focus();
  await page.keyboard.press('Enter');
  await settle(page);
  expect(await picture(page)).toBe(both);

  // From here on, nothing is fetched.
  const fetched: string[] = [];
  page.on('request', (request) => fetched.push(request.url()));
  const maximum = channel('DAPI').getByRole('spinbutton', { name: 'Maximum' });
  await maximum.fill('30000');
  await maximum.press('Tab');
  const typed = (await settings('DAPI'))!.range as [number, number];
  expect(typed[1]).toBe(30000);
  // Not above the minimum, so it is left as it was.
  await maximum.fill('-5');
  await maximum.press('Tab');
  expect((await settings('DAPI'))!.range).toEqual(typed);

  const handle = channel('DAPI').getByRole('slider', { name: 'Minimum of DAPI' });
  await handle.focus();
  await page.keyboard.press('ArrowRight');
  const moved = (await settings('DAPI'))!.range as [number, number];
  expect(moved[0]).toBeGreaterThan(typed[0]);
  expect(moved[1]).toBe(30000); // the other end stays exact
  await expect(channel('DAPI').getByRole('slider', { name: 'Maximum of DAPI' })).toHaveAttribute(
    'aria-valuenow',
    '30000',
  );

  const gamma = channel('DAPI').getByRole('slider', { name: /^Gamma/ });
  await gamma.focus();
  await page.keyboard.press('ArrowRight');
  expect((await settings('DAPI'))!.gamma).toBeCloseTo(1.1);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  expect(await picture(page)).not.toBe(both);

  await channel('DAPI').getByRole('button', { name: 'Auto DAPI' }).click();
  expect(await settings('DAPI')).toMatchObject({ range: null, gamma: 1 });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  expect(await picture(page)).toBe(both);
  expect(fetched.filter((url) => url.includes('/raw/'))).toEqual([]);

  // Number keys act only when the spatial view has the focus.
  await page.keyboard.press('3');
  await expect(shown('Interior RNA')).not.toBeChecked();
  await page.getByTestId('spatial-canvas').focus();
  await page.keyboard.press('3');
  await expect(shown('Interior RNA')).toBeChecked();
  await page.keyboard.press('1');
  await expect(shown('DAPI')).not.toBeChecked();

  const { violations } = await new AxeBuilder({ page })
    .include('.channel-panel')
    .include('.image-controls')
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});

test('settings that change elsewhere in quick succession reach the sliders', async ({ page }) => {
  await open(page, stains);
  await page.evaluate(() => window.__tessellum!.spatial().setImage('stains'));
  const channel = page.getByRole('group', { name: 'DAPI', exact: true });
  await expect(channel).toBeVisible();
  // Carbon's own slider would answer each with the one before, until the page stops.
  await page.evaluate(async () => {
    for (const k of [1, 2, 3, 4]) {
      const change = { range: [100 * k, 9000 * k], gamma: k };
      window.__tessellum!.channels().setChannel('stains', 'DAPI', change);
      window.__tessellum!.view().setPointSize(k + 2);
      window.__tessellum!.view().setOpacity(k / 10);
      await Promise.resolve();
    }
  });
  const slider = (name: string | RegExp) => channel.getByRole('slider', { name });
  await expect(slider('Minimum of DAPI')).toHaveAttribute('aria-valuenow', '400');
  await expect(slider('Maximum of DAPI')).toHaveAttribute('aria-valuenow', '36000');
  await expect(slider(/^Gamma/)).toHaveAttribute('aria-valuenow', '4');
  const point = page.getByRole('slider', { name: 'Point size (pixels)' });
  await expect(point).toHaveAttribute('aria-valuenow', '6');
  const opacity = page.getByRole('slider', { name: 'Opacity', exact: true });
  await expect(opacity).toHaveAttribute('aria-valuenow', '0.4');
});

test('samples share the automatic range, unless told otherwise', async ({ page }) => {
  await open(page, grey);
  const maximum = page.getByRole('spinbutton', { name: 'Maximum' });
  const own = (sample: string) =>
    page.evaluate(async (name) => {
      await window.__tessellum!.spatial().setSample(name);
      return window.__tessellum!.spatial().image!.channels[0]!.auto[1];
    }, sample);
  const bright = await own('s1');
  const dim = await own('s2');
  expect(dim).toBeLessThan(bright);
  await expect(page.getByText('the same for the 2 samples')).toBeVisible();
  await expect(maximum).toHaveValue(String(bright));
  await page.getByText('Range for each sample').click();
  await expect(page.getByText('cannot be compared by brightness')).toBeVisible();
  await expect(maximum).toHaveValue(String(dim));
  await own('s1');
  await expect(maximum).toHaveValue(String(bright));
});

test('an added image that is not placed is listed, and says why it is off', async ({ page }) => {
  await open(page, stains);
  await page.getByRole('tab', { name: 'Project' }).click();
  await page.getByLabel('New analysis').fill('panel');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: /^Regions/ }).click();
  await page.getByLabel('Add an image').fill(path.join(folder, 'stains.ome.tif'));
  await page.getByLabel('Name for it').fill('slide');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Not placed yet.')).toBeVisible({ timeout: 20_000 });
  await openTab(page, 'View');
  await expect(page.locator('#right-panel').getByRole('switch', { name: 'slide' })).toBeDisabled();
  await expect(
    page.locator('.view-controls').getByText('Not placed on this sample.'),
  ).toBeVisible();

  // While it is placed, it has its own channels, apart from the image under the cells.
  await openTab(page, 'Step');
  await page.getByRole('button', { name: 'Place by landmarks' }).click();
  await page.waitForFunction(() => window.__tessellum!.images().camera != null);
  await page.evaluate(() => {
    const { addPoint } = window.__tessellum!.images();
    const pairs = [
      [10, 10, 60, 0],
      [600, 20, 1240, 10],
      [300, 500, 660, 1050],
    ];
    for (const [a, b, c, d] of pairs) {
      addPoint('image', [a!, b!]);
      addPoint('sample', [c!, d!]);
    }
  });
  const under = await page.evaluate(() => window.__tessellum!.spatial().image!.source);
  const table = page.locator('.landmark-table');
  await expect(page.getByTestId('landmark-rms')).toContainText(/[1-9]/);
  const residuals = await table.innerText();
  const pane = page.locator('[data-pane=image]');
  const canvas = page.getByTestId('image-canvas');
  await settle(page);
  const drawn = async () => (await canvas.screenshot()).toString('base64');
  const before = await drawn();
  const toggle = pane.getByRole('button', { name: 'Channels' });
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await pane.getByRole('checkbox', { name: 'DAPI' }).focus();
  await page.keyboard.press('Space');
  const visible = (image: string) =>
    page.evaluate((of) => window.__tessellum!.channels().images[of]?.channels.DAPI?.visible, image);
  expect(await visible('slide')).toBe(false);
  expect(await visible(under)).toBeUndefined();
  const { violations } = await new AxeBuilder({ page }).include('[data-pane=image]').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await toggle.click();
  await settle(page);
  expect(await drawn()).not.toBe(before);

  // The number keys act on the pane with the focus.
  await canvas.focus();
  await page.keyboard.press('1');
  expect(await visible('slide')).toBe(true);
  await page.getByTestId('spatial-canvas').focus();
  await page.keyboard.press('1');
  expect(await visible(under)).toBe(false);
  expect(await visible('slide')).toBe(true);
  expect(await table.innerText()).toBe(residuals);
});
