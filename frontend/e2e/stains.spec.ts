/** Separated stains on the graphics card, against `data/stains.py`; and their controls. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';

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
  // Three stains that were named and set, and a background that is not white.
  third: {
    image: 'slide',
    type: 'other',
    view: 'stain-3',
    colour: '#804000',
    ...own,
    vectors: [
      [0.6, 0.7, 0.2],
      [0.1, 0.9, 0.3],
      [0.3, 0.4, 0.9],
    ],
    background: [230, 240, 220],
  },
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

/** Open with sessions on the server; another test here may have left one. */
async function openAndSave(page: Page) {
  await page.unroute('**/api/session');
  await open(page);
  if (await page.evaluate(() => window.__tessellum!.session().status === 'offered'))
    await page.getByRole('button', { name: 'Start fresh' }).click();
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
  for (const [name, { image, type, view, ...rest }] of Object.entries(CASES)) {
    await zoomIn(page, image);
    await page.evaluate(
      ({ name, image, type, view, rest }) => {
        const channels = window.__tessellum!.channels();
        channels.setType(image, type);
        channels.setView(image, view);
        if (name === 'dab') channels.setStain(image, 'DAB', rest);
        if (!('vectors' in rest)) return;
        const { vectors, background, colour } = rest;
        const names = ['One', 'Two', 'Three'];
        channels.setOther(image, names);
        names.forEach((stain, i) =>
          channels.setStain(image, stain, { vector: vectors[i], colour }),
        );
        channels.setBackground(image, [...background]);
      },
      { name, image, type, view, rest },
    );
    await settle(page);
    const png = await page.getByTestId('spatial-canvas').screenshot();
    const { worst, checked } = await difference(page, png, expected(name as Case), WIDTH);
    console.log(`${name}: ${checked} pixels, worst ${worst.toFixed(2)} of 255`);
    expect(checked).toBeGreaterThan(20_000);
    expect(worst).toBeLessThanOrEqual(2);
  }
});

test('stains are chosen by keyboard, fetch nothing again, and are saved', async ({ page }) => {
  await openAndSave(page);
  await zoomIn(page, 'slide');
  const panel = page.getByRole('group', { name: 'Stains', exact: true });
  const view = (name: string) => panel.getByRole('radio', { name });
  await expect(view('Original')).toBeChecked();
  const fetched: string[] = [];
  page.on('request', (r) => /\/(raw|tiles)\//.test(r.url()) && fetched.push(r.url()));

  const canvas = page.getByRole('group', { name: /^Tissue\./ });
  await canvas.focus();
  await page.keyboard.press('2');
  await expect(view('Hematoxylin')).toBeChecked();
  await settle(page);
  expect(fetched.length).toBeGreaterThan(0);
  expect(fetched.filter((url) => !url.includes('/raw/'))).toEqual([]);

  // Another stain, type, colour, range or gamma needs no other tiles.
  fetched.length = 0;
  await page.keyboard.press('4');
  await expect(view('Residual')).toBeChecked();
  await page.keyboard.press('3');
  await expect(view('Eosin')).toBeChecked();
  await panel.getByRole('combobox', { name: 'Image type' }).click();
  await page.getByRole('option', { name: 'H-DAB' }).click();
  await expect(view('DAB')).toBeChecked();
  await panel.getByRole('slider', { name: 'Maximum of DAB' }).focus();
  await page.keyboard.press('ArrowRight');
  await panel.getByRole('button', { name: /^Colour of DAB/ }).click();
  await panel.getByRole('button', { name: /^Black/ }).click();
  await expect(panel.getByText('for looking at, not for measuring')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include('.channel-panel').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await settle(page);
  expect(fetched).toEqual([]);

  const settings = () => page.evaluate(() => window.__tessellum!.channels().images.slide);
  const before = await settings();
  expect(before).toMatchObject({ type: 'h-dab', view: 'stain-2' });
  expect(before?.stains.DAB?.colour).toBe('#000000');
  expect(before?.stains.DAB?.range?.[1]).toBeCloseTo(1.003);
  await page.waitForResponse(
    (r) =>
      r.url().includes('/api/session') &&
      r.request().method() === 'PUT' &&
      (r.request().postData() ?? '').includes('#000000'),
  );
  await open(page);
  await page.getByRole('button', { name: 'Restore' }).click();
  await page.waitForFunction(() => window.__tessellum!.session().status === 'on');
  expect(await settings()).toEqual(before);
  await expect(view('DAB')).toBeChecked();

  await panel.getByRole('button', { name: 'Reset DAB' }).click();
  await expect(panel.getByRole('button', { name: 'Colour of DAB, #89452B' })).toBeVisible();
  // An image of fluorescence has no stains to separate.
  await panel.getByRole('combobox', { name: 'Image type' }).click();
  await page.getByRole('option', { name: 'Fluorescence' }).click();
  await expect(panel.getByRole('radio')).toHaveCount(0);
});

test('hematoxylin is shown while an image is placed', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: 'Project' }).click();
  await page.getByLabel('New analysis').fill('stains');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: /^Regions/ }).click();
  await page.getByLabel('Add an image').fill(path.join(folder, 'slide.tif'));
  await page.getByLabel('Name for it').fill('added');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Not placed yet.')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Place by landmarks' }).click();
  await page.waitForFunction(() => window.__tessellum!.images().camera != null);
  const pane = page.locator('[data-pane=image]');
  await pane.getByRole('button', { name: 'Stains' }).click();
  await expect(pane.getByRole('radio', { name: 'Original' })).toBeChecked();
  await pane.getByRole('group', { name: /^Image to place\./ }).focus();
  await page.keyboard.press('2');
  await expect(pane.getByRole('radio', { name: 'Hematoxylin' })).toBeChecked();
  await pane.getByRole('button', { name: 'Stains' }).click();
  await page.evaluate(() =>
    window.__tessellum!.images().setCamera({ target: [500, 500, 0], zoom: 2 }),
  );
  await settle(page);
  const png = await page.getByTestId('image-canvas').screenshot();
  const { worst, checked } = await difference(page, png, expected('hematoxylin'), WIDTH, {
    view: 'image',
  });
  expect(checked).toBeGreaterThan(20_000);
  expect(worst).toBeLessThanOrEqual(2);

  // A box can be drawn here too, on an image that is not placed yet.
  await pane.getByRole('button', { name: 'Stains' }).click();
  await pane.getByRole('button', { name: 'Stain colours' }).click();
  const set = pane.getByRole('button', { name: 'Set from the image: background' });
  await set.click();
  await expect(set).toBeHidden(); // the settings would cover the image
  await pane.getByRole('button', { name: 'Stop' }).click();
  await expect(set).toBeFocused();
  await set.click();
  await settle(page); // the view grows into the place of the settings
  await dragBox(page, 'image', [480, 480], [520, 520]);
  await expect(page.getByTestId('box-overlay')).toHaveCount(0);
  const background = await page.evaluate(
    () => window.__tessellum!.channels().images.added?.background,
  );
  for (const light of background!) expect(Math.abs(light - 128)).toBeLessThan(15);
  expect(await page.evaluate(() => window.__tessellum!.images().placing?.pairs ?? [])).toEqual([]);
});

/** Drag a box between two places, in pixels of the image. */
async function dragBox(
  page: Page,
  view: 'spatial' | 'image',
  from: [number, number],
  to: [number, number],
) {
  const canvas = (await page.getByTestId(`${view}-canvas`).boundingBox())!;
  const at = await page.evaluate(
    ({ view, places }) => {
      const hook = window.__tessellum!;
      const { target, zoom } = (view === 'image' ? hook.images() : hook.spatial()).camera!;
      const m =
        view === 'image'
          ? [
              [1, 0, 0],
              [0, 1, 0],
            ]
          : hook.spatial().image!.to_sample;
      return places.map(([u, v]) =>
        [0, 1].map((k) => (m[k]![0]! * u! + m[k]![1]! * v! + m[k]![2]! - target[k]!) * 2 ** zoom),
      );
    },
    { view, places: [from, to] },
  );
  const [a, b] = at.map(([x, y]) => [
    canvas.x + canvas.width / 2 + x!,
    canvas.y + canvas.height / 2 + y!,
  ]) as [[number, number], [number, number]];
  await page.mouse.move(...a);
  await page.mouse.down();
  await page.mouse.move(...b, { steps: 4 });
  await page.mouse.up();
}

/** Degrees between two vectors. */
const angle = (a: readonly number[], b: readonly number[]) => {
  const dot = (p: readonly number[], q: readonly number[]) =>
    p.reduce((sum, x, i) => sum + x * q[i]!, 0);
  return (Math.acos(Math.min(1, dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b)))) * 180) / Math.PI;
};

test('stains and the background are set from boxes on a turned image', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    window.__tessellum!.view().setOpacity(0);
    return window.__tessellum!.spatial().setImage('patches');
  });
  await settle(page);
  const panel = page.getByRole('group', { name: 'Stains', exact: true });
  const settings = () => page.evaluate(() => window.__tessellum!.channels().images.patches);
  const overlay = page.getByTestId('box-overlay');
  await panel.getByRole('button', { name: 'Stain colours' }).click();

  await panel.getByRole('button', { name: 'Set from the image: background' }).click();
  await dragBox(page, 'spatial', [250, 420], [420, 540]);
  await expect(overlay).toHaveCount(0);
  const paper = (await settings())!.background!;
  paper.forEach((light, i) => expect(Math.abs(light - [241, 236, 228][i]!)).toBeLessThanOrEqual(1));

  // First on the paper, which is refused; the box can then be drawn again.
  await panel.getByRole('button', { name: 'Set from the image: Eosin' }).click();
  await dragBox(page, 'spatial', [250, 420], [420, 540]);
  await expect(page.locator('.box-hint').getByRole('alert')).toContainText('almost no colour');
  expect((await settings())?.stains.Eosin?.vector).toBeUndefined();
  const canvas = page.getByTestId('spatial-canvas');
  const original = (await canvas.screenshot()).toString();
  await dragBox(page, 'spatial', [450, 180], [550, 230]);
  await expect(overlay).toHaveCount(0);
  await expect(panel.getByRole('radio', { name: 'Eosin' })).toBeChecked();
  expect(angle((await settings())!.stains.Eosin!.vector!, [0.2, 0.9, 0.4])).toBeLessThan(2);
  await settle(page);
  expect((await canvas.screenshot()).toString()).not.toBe(original);

  await panel.getByRole('button', { name: 'Set from the image: Hematoxylin' }).click();
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
  await panel.getByRole('button', { name: 'Set from the image: Hematoxylin' }).click();
  await dragBox(page, 'spatial', [150, 180], [250, 230]);
  await expect(overlay).toHaveCount(0);
  const { stains } = (await settings())!;
  expect(angle(stains.Hematoxylin!.vector!, [0.55, 0.75, 0.35])).toBeLessThan(2);

  await panel.getByRole('button', { name: 'Reset the stain colour of Eosin' }).click();
  await expect(
    panel.getByRole('group', { name: 'Stain colour of Eosin' }).getByLabel('Green'),
  ).toHaveValue('0.99');
});

test('other stains are named and typed, by keyboard, and saved', async ({ page }) => {
  await openAndSave(page);
  await zoomIn(page, 'slide');
  const panel = page.getByRole('group', { name: 'Stains', exact: true });
  await panel.getByRole('combobox', { name: 'Image type' }).click();
  await page.getByRole('option', { name: 'Other brightfield' }).click();
  await expect(panel.getByRole('radio')).toHaveCount(0);
  const name = panel.getByLabel('Name of a stain');
  for (const stain of ['Hematoxylin', 'hematoxylin', 'Fast Red']) {
    await name.fill(stain);
    await name.press('Enter');
    if (stain === 'hematoxylin') await expect(panel.getByText(/already/)).toBeVisible();
  }
  await expect(panel.getByText('Not set yet.')).toBeVisible();
  await expect(panel.getByRole('radio')).toHaveCount(0);
  const type = async (values: string[]) => {
    const fields = panel.getByRole('group', { name: 'Stain colour of Fast Red' });
    for (const [i, part] of ['Red', 'Green', 'Blue'].entries()) {
      await fields.getByLabel(part).focus();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type(values[i]!);
      await page.keyboard.press('Tab');
    }
  };
  await type(['0.6', '0.72', '0.3']);
  await expect(panel.getByText(/only \d+ degrees apart/)).toBeVisible();
  await type(['0.21', '0.85', '0.48']);
  await expect(panel.getByText(/degrees apart/)).toHaveCount(0);
  await expect(panel.getByRole('radio')).toHaveCount(4);
  const { violations } = await new AxeBuilder({ page }).include('.channel-panel').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);

  const settings = () => page.evaluate(() => window.__tessellum!.channels().images.slide);
  const before = await settings();
  expect(before).toMatchObject({ type: 'other', other: ['Hematoxylin', 'Fast Red'] });
  expect(before!.stains['Fast Red']!.vector).toEqual([0.21, 0.85, 0.48]);
  await page.waitForResponse(
    (r) =>
      r.url().includes('/api/session') &&
      r.request().method() === 'PUT' &&
      (r.request().postData() ?? '').includes('0.85'),
  );
  await open(page);
  await page.getByRole('button', { name: 'Restore' }).click();
  await page.waitForFunction(() => window.__tessellum!.session().status === 'on');
  expect(await settings()).toEqual(before);
  await panel.getByRole('button', { name: 'Remove Fast Red' }).click();
  await expect(panel.getByRole('radio')).toHaveCount(0);
});
