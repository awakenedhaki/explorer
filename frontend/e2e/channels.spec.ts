/** Channels combined on the graphics card, against the same formula in Python. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { MARGIN, TITLE_HEIGHT } from '../src/lib/figure';
import { TOKEN } from '../playwright.config';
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

/** How far a picture of a view is from what Python computed, of 255. */
async function difference(
  page: Page,
  png: Buffer,
  name: Name,
  { left = 0, top = 0, view = 'spatial' as 'spatial' | 'image' } = {},
) {
  const box = (await page.getByTestId(`${view}-canvas`).boundingBox())!;
  expect([box.x, box.width].map((n) => n % 1)).toEqual([0, 0]);
  return page.evaluate(
    async ({ png, expected, view, left, top, width, height, columns }) => {
      const bytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
      const wanted = new Float32Array(bytes(expected).buffer);
      const bitmap = await createImageBitmap(new Blob([bytes(png)]));
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      const hook = window.__tessellum!;
      const { camera } = view === 'image' ? hook.images() : hook.spatial();
      // An image being placed is drawn in its own pixels.
      const matrix =
        view === 'image'
          ? [
              [1, 0, 0],
              [0, 1, 0],
            ]
          : hook.spatial().image!.to_sample;
      const [[a, b, c], [d, e, f]] = matrix as [[number, number, number], [number, number, number]];
      const k = 2 ** camera!.zoom;
      let worst = 0;
      let checked = 0;
      // The middle, away from the scale bar and the buttons.
      for (let sy = Math.ceil(height * 0.2); sy < height * 0.8; sy++) {
        for (let sx = Math.ceil(width * 0.2); sx < width * 0.8; sx++) {
          const x = camera!.target[0] + (sx + 0.5 - width / 2) / k - c;
          const y = camera!.target[1] + (sy + 0.5 - height / 2) / k - f;
          const u = (e * x - b * y) / (a * e - b * d);
          const v = (a * y - d * x) / (a * e - b * d);
          // Edges of tiles are smoothed, and those of pixels may round either way.
          const edge = (t: number, every: number) => Math.abs(t / every - Math.round(t / every)) * every; // prettier-ignore
          if (Math.min(edge(u, 1), edge(v, 1)) < 0.05) continue;
          if (Math.min(edge(u, 256), edge(v, 256)) < 0.5) continue;
          const at = 4 * ((sy + top) * bitmap.width + sx + left);
          const from = 3 * (Math.floor(v) * columns + Math.floor(u));
          for (let i = 0; i < 3; i++)
            worst = Math.max(worst, Math.abs(data[at + i]! - wanted[from + i]!));
          checked++;
        }
      }
      return { worst, checked };
    },
    {
      png: png.toString('base64'),
      expected: readFileSync(path.join(folder, `${name}.f32`)).toString('base64'),
      view,
      left,
      top,
      width: box.width,
      height: box.height,
      columns: WIDTH,
    },
  );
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
    const { worst, checked } = await difference(page, png, name);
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
  const { worst } = await difference(page, png, 'stains', { left: MARGIN, top: TITLE_HEIGHT });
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
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await page.getByLabel('New run').fill('channels');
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
  const { worst, checked } = await difference(page, png, 'stains', { view: 'image' });
  expect(checked).toBeGreaterThan(20_000);
  expect(worst).toBeLessThanOrEqual(2);
});
