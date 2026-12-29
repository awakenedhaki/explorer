/** Separated stains on the graphics card, against `data/stains.py`. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { TOKEN } from '../playwright.config';
import { difference } from './pixels';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';

/** Without other settings, a stain has its own colour, from 0 to 1. */
const own = { range: [0, 1], gamma: 1 };
const CASES = {
  hematoxylin: { image: 'slide', type: 'h&e', view: 'stain-1', colour: '#393383', ...own },
  eosin: { image: 'slide', type: 'h&e', view: 'stain-2', colour: '#D91AC6', ...own },
  residual: { image: 'slide', type: 'h&e', view: 'residual', colour: '#000000', ...own },
  dab: {
    image: 'slide',
    type: 'h-dab',
    view: 'stain-2',
    colour: '#0060FF',
    range: [0.1, 1.7],
    gamma: 0.5,
  },
  fractions: { image: 'fractions', type: 'h-dab', view: 'stain-2', colour: '#89452B', ...own },
} as const;
type Case = keyof typeof CASES;
const WIDTH = 700;

let server: Server;
let folder: string;
const expected = (name: Case) => path.join(folder, `${name}.f32`);
test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-stains-'));
  const store = path.join(folder, 'slides.tessellum.zarr');
  const cases = path.join(folder, 'cases.json');
  writeFileSync(cases, JSON.stringify(CASES));
  execFileSync('uv', ['run', 'python', 'e2e/stains.py', store, cases, folder]);
  server = await serve(store, 8865, folder);
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

async function open(page: Page) {
  // Of this width, the canvas starts and ends on whole pixels.
  await page.setViewportSize({ width: 1441, height: 900 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(
    () =>
      window.__tessellum?.spatial().image != null &&
      window.__tessellum.session().status !== 'checking',
  );
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
}

/** Show an image 4 screen pixels to one of its own, without points over it. */
async function zoomIn(page: Page, name: string) {
  await page.evaluate(async (name) => {
    const hook = window.__tessellum!;
    hook.view().setOpacity(0);
    await hook.spatial().setImage(name);
    const { to_sample: m } = hook.spatial().image!;
    const at = (r: number[]) => (r[0]! + r[1]!) * 500 + r[2]!;
    hook.spatial().setCamera({ target: [at(m[0]!), at(m[1]!), 0], zoom: 1 });
  }, name);
  await settle(page);
}

test('every pixel of a stain equals the reference in Python', async ({ page }) => {
  await open(page);
  for (const [name, { image, type, view, ...style }] of Object.entries(CASES)) {
    await zoomIn(page, image);
    await page.evaluate(
      ({ name, image, type, view, style }) => {
        const channels = window.__tessellum!.channels();
        channels.setType(image, type);
        channels.setView(image, view);
        if (name === 'dab') channels.setStain(image, 'DAB', style);
      },
      { name, image, type, view, style },
    );
    await settle(page);
    const png = await page.getByTestId('spatial-canvas').screenshot();
    const { worst, checked } = await difference(page, png, expected(name as Case), WIDTH);
    console.log(`${name}: ${checked} pixels, worst ${worst.toFixed(2)} of 255`);
    expect(checked).toBeGreaterThan(20_000);
    expect(worst).toBeLessThanOrEqual(2);
  }
});
