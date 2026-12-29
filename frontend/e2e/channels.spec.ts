/** Channels combined on the graphics card, against the same formula in Python. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { MARGIN, TITLE_HEIGHT } from '../src/lib/figure';
import { TOKEN } from '../playwright.config';
import { difference } from './pixels';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';

const NAMES = ['DAPI', 'Boundary', 'Interior RNA', 'Interior protein'] as const;
const COLOURS = ['#0060FF', '#00FFFF', '#D06060', '#FFFF00'];
const GAMMA = [1, 0.5, 2.2, 1];
/** Ranges as shares of each channel's highest value. */
const styles = (highest: number[]) =>
  Object.fromEntries(
    NAMES.map((name, k) => [
      name,
      { colour: COLOURS[k], gamma: GAMMA[k], range: [0.1 * highest[k]!, 0.9 * highest[k]!] },
    ]),
  );
const SETTINGS = {
  stains: styles([60000, 60000, 60000, 60000]),
  decimals: styles([1, 50, 3000, 0.01]),
};
const WIDTH = 700;

let server: Server;
let folder: string;
test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-channels-'));
  const store = path.join(folder, 'stains.tessellum.zarr');
  const settings = path.join(folder, 'settings.json');
  writeFileSync(settings, JSON.stringify(SETTINGS));
  execFileSync('uv', ['run', 'python', 'e2e/channels.py', store, settings, folder]);
  // A workspace of its own, so that a run of an earlier time is not in the way.
  server = await serve(store, 8835, folder);
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

type Name = keyof typeof SETTINGS;
const expected = (name: Name) => path.join(folder, `${name}.f32`);

/** Show an image with the settings above, 4 screen pixels to one of its own. */
async function show(page: Page, name: Name) {
  await page.evaluate(
    async ({ name, settings }) => {
      const hook = window.__tessellum!;
      hook.view().setOpacity(0); // no points over the image
      for (const [channel, style] of Object.entries(settings))
        hook.channels().setChannel(name, channel, { visible: true, ...style });
      await hook.spatial().setImage(name);
      const { to_sample: m } = hook.spatial().image!;
      const [u, v] = [500, 500]; // where four tiles meet, nearly
      const at = (r: number[]) => r[0]! * u + r[1]! * v + r[2]!;
      hook.spatial().setCamera({ target: [at(m[0]!), at(m[1]!), 0], zoom: 1 });
    },
    { name, settings: SETTINGS[name] },
  );
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
}

async function open(page: Page) {
  // Of this width, the canvas starts and ends on whole pixels. Otherwise the
  // browser smooths it.
  await page.setViewportSize({ width: 1441, height: 900 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.spatial().image != null);
}

for (const name of ['stains', 'decimals'] as const) {
  test(`every pixel of ${name} equals the formula in Python`, async ({ page }) => {
    await open(page);
    await show(page, name);
    const png = await page.getByTestId('spatial-canvas').screenshot();
    const { worst, checked } = await difference(page, png, expected(name), WIDTH);
    console.log(`${name}: ${checked} pixels, worst ${worst.toFixed(2)} of 255`);
    expect(checked).toBeGreaterThan(20_000);
    expect(worst).toBeLessThanOrEqual(2);
  });
}

test('an exported figure is drawn the same way', async ({ page }) => {
  await open(page);
  await show(page, 'stains');
  const pane = page.locator('[data-pane=spatial]');
  await pane.getByRole('button', { name: /Export/ }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'PNG, 1×' }).click();
  const png = readFileSync(await (await downloading).path());
  const { worst } = await difference(page, png, expected('stains'), WIDTH, {
    left: MARGIN,
    top: TITLE_HEIGHT,
  });
  expect(worst).toBeLessThanOrEqual(2);
});

test('only visible channels are fetched, and settings fetch nothing', async ({ page }) => {
  const fetched: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.includes('/raw/')) fetched.push(url.searchParams.get('channel')!);
  });
  const settle = async () => {
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(500);
  };
  await open(page);
  await settle();
  expect(new Set(fetched)).toEqual(new Set(['0', '1', '2', '3']));
  // Now an image with a channel that is hidden from the start.
  fetched.length = 0;
  await page.evaluate(() => {
    const { spatial, channels } = window.__tessellum!;
    const other = spatial().image!.source === 'stains' ? 'decimals' : 'stains';
    channels().setChannel(other, 'Interior RNA', { visible: false });
    return spatial().setImage(other);
  });
  await settle();
  expect(new Set(fetched)).toEqual(new Set(['0', '1', '3']));

  const change = (channel: string, settings: object) =>
    page.evaluate(
      ({ channel, settings }) => {
        const { image } = window.__tessellum!.spatial();
        window.__tessellum!.channels().setChannel(image!.source, channel, settings);
      },
      { channel, settings },
    );
  const picture = async () => (await page.getByTestId('spatial-canvas').screenshot()).toString();
  const before = await picture();
  fetched.length = 0;
  await change('DAPI', { range: [0, 0.2] });
  await change('DAPI', { gamma: 3 });
  await change('DAPI', { colour: '#D06060' });
  await settle();
  expect(await picture()).not.toBe(before);
  expect(fetched).toEqual([]);

  await change('Interior RNA', { visible: true });
  await settle();
  expect(new Set(fetched)).toEqual(new Set(['2']));
  fetched.length = 0;
  await change('Interior RNA', { visible: false });
  await change('Interior RNA', { visible: true });
  await settle();
  expect(fetched).toEqual([]);
});

test('an added image is drawn the same way while it is placed', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: 'Project' }).click();
  await page.getByLabel('New analysis').fill('channels');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: /^Regions/ }).click();
  await page.getByLabel('Add an image').fill(path.join(folder, 'stains.ome.tif'));
  await page.getByLabel('Name for it').fill('added');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Not placed yet.')).toBeVisible({ timeout: 20_000 });
  await page.evaluate((settings) => {
    for (const [channel, style] of Object.entries(settings))
      window.__tessellum!.channels().setChannel('added', channel, { visible: true, ...style });
  }, SETTINGS.stains);
  await page.getByRole('button', { name: 'Place by landmarks' }).click();
  await page.waitForFunction(() => window.__tessellum!.images().camera != null);
  await page.evaluate(() =>
    window.__tessellum!.images().setCamera({ target: [500, 500, 0], zoom: 2 }),
  );
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  const png = await page.getByTestId('image-canvas').screenshot();
  const { worst, checked } = await difference(page, png, expected('stains'), WIDTH, {
    view: 'image',
  });
  expect(checked).toBeGreaterThan(20_000);
  expect(worst).toBeLessThanOrEqual(2);
});
