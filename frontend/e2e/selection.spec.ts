import { expect, test, type Page } from './test';

import { DIMMED_ALPHA } from '../src/lib/selection';
import { TOKEN } from '../playwright.config';
import { openTab } from './window';

const DIM = Math.round(DIMMED_ALPHA * 255);

async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?token=${TOKEN}`);
  await page.waitForFunction(
    () =>
      window.__tessellum?.view().firstFrameAt != null &&
      window.__tessellum.spatial().firstFrameAt != null,
  );
}

/** A cluster's blob in the embedding: its cells, centre and radius. */
async function blob(page: Page, code: number) {
  return page.evaluate((c) => {
    const { codes, coords } = window.__tessellum!.view();
    const cells: number[] = [];
    codes!.forEach((k, i) => k === c && cells.push(i));
    const xs = cells.map((i) => coords![2 * i]!);
    const ys = cells.map((i) => coords![2 * i + 1]!);
    const cx = xs.reduce((a, b) => a + b) / xs.length;
    const cy = ys.reduce((a, b) => a + b) / ys.length;
    const r = Math.max(...xs.map((x, j) => Math.hypot(x - cx, ys[j]! - cy)));
    return { cells, cx, cy, r, xs, ys };
  }, code);
}

/** Page coordinates of embedding data coordinates (y up). */
async function toPage(page: Page, points: [number, number][]) {
  const box = (await page.getByTestId('embedding-canvas').boundingBox())!;
  const { target, zoom } = await page.evaluate(() => window.__tessellum!.view().camera!);
  const scale = 2 ** zoom;
  return points.map(([x, y]) => ({
    x: box.x + box.width / 2 + (x - target[0]) * scale,
    y: box.y + box.height / 2 - (y - target[1]) * scale,
  }));
}

async function drag(page: Page, points: { x: number; y: number }[], keys: string[] = []) {
  for (const key of keys) await page.keyboard.down(key);
  await page.mouse.move(points[0]!.x, points[0]!.y);
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(p.x, p.y, { steps: 2 });
  await page.mouse.up();
  for (const key of keys) await page.keyboard.up(key);
  await page.waitForFunction(() => !window.__tessellum!.selection().busy);
}

async function lassoAround(page: Page, code: number, keys: string[] = []) {
  const { cx, cy, r } = await blob(page, code);
  const ring = Array.from({ length: 49 }, (_, i): [number, number] => {
    const a = (2 * Math.PI * i) / 48;
    return [cx + 1.15 * r * Math.cos(a), cy + 1.15 * r * Math.sin(a)];
  });
  await page.getByRole('tab', { name: 'Lasso' }).click();
  await drag(page, await toPage(page, ring), keys);
}

/** A data-space box, dragged with the box tool. */
async function boxDrag(page: Page, a: [number, number], b: [number, number], keys: string[]) {
  await page.getByRole('tab', { name: 'Box' }).click();
  await drag(page, await toPage(page, [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b]), keys);
}

const selected = (page: Page) =>
  page.evaluate(() => [...(window.__tessellum!.selection().cells ?? [])]);

test('a lasso around one blob selects exactly that cluster', async ({ page }) => {
  await open(page);
  const c3 = await blob(page, 3);
  await lassoAround(page, 3);
  expect(await selected(page)).toEqual(c3.cells);
  await expect(page.getByTestId('selection-status')).toContainText(
    `${c3.cells.length.toLocaleString('en')} selected`,
  );
});

test('both views dim the same cells', async ({ page }) => {
  await open(page);
  await lassoAround(page, 3);
  await page.waitForFunction(() => window.__tessellum!.view().selected !== null);
  const result = await page.evaluate(() => {
    const view = window.__tessellum!.view();
    const spatial = window.__tessellum!.spatial();
    const chosen = new Set(window.__tessellum!.selection().cells);
    const n = view.coords!.length / 2;
    const rank = new Uint32Array(n);
    for (let k = 0; k < n; k++) rank[view.order ? view.order[k]! : k] = k;
    let wrong = 0;
    for (let i = 0; i < n; i++) {
      const dimmed = view.colours![4 * rank[i]! + 3]! <= 38;
      if (dimmed === chosen.has(i)) wrong++;
    }
    spatial.cells!.forEach((cell, k) => {
      if (spatial.colours![4 * k + 3] !== view.colours![4 * rank[cell]! + 3]) wrong++;
    });
    return wrong;
  });
  expect(result).toBe(0);
  expect(DIM).toBe(38);
});

test('subtract, intersect and add combine with the selection', async ({ page }) => {
  await open(page);
  const c3 = await blob(page, 3);
  await lassoAround(page, 3);
  // Zoom out so every box corner lies on the canvas, where drags start.
  await page.evaluate(() => {
    const view = window.__tessellum!.view();
    view.setCamera({ ...view.camera!, zoom: view.camera!.zoom - 1 });
  });
  const margin = c3.r * 0.05;
  const far = c3.r * 2;

  // Alt: subtract a box over the blob's left half.
  await boxDrag(page, [c3.cx - far, c3.cy - far], [c3.cx, c3.cy + far], ['Alt']);
  let got = new Set(await selected(page));
  c3.cells.forEach((cell, j) => {
    if (c3.xs[j]! < c3.cx - margin) expect(got.has(cell)).toBe(false);
    if (c3.xs[j]! > c3.cx + margin) expect(got.has(cell)).toBe(true);
  });

  // Shift+Alt: intersect with a box over the top half.
  await boxDrag(page, [c3.cx - far, c3.cy], [c3.cx + far, c3.cy + far], ['Shift', 'Alt']);
  got = new Set(await selected(page));
  c3.cells.forEach((cell, j) => {
    const right = c3.xs[j]! > c3.cx + margin;
    const top = c3.ys[j]! > c3.cy + margin;
    const outside = c3.xs[j]! < c3.cx - margin || c3.ys[j]! < c3.cy - margin;
    if (right && top) expect(got.has(cell)).toBe(true);
    if (outside) expect(got.has(cell)).toBe(false);
  });

  // Shift: add another blob.
  const before = await selected(page);
  const c5 = await blob(page, 5);
  await lassoAround(page, 5, ['Shift']);
  expect(await selected(page)).toEqual([...before, ...c5.cells].sort((a, b) => a - b));
});

test('hidden cells are not selected', async ({ page }) => {
  await open(page);
  await page.getByText('c3', { exact: true }).click();
  await lassoAround(page, 3);
  expect(await selected(page)).toEqual([]);
});

test('selections can be saved, renamed, recalled and deleted', async ({ page }) => {
  await open(page);
  const c3 = await blob(page, 3);
  await lassoAround(page, 3);
  await page.getByLabel('Name', { exact: true }).fill('blob three');
  await page.getByRole('button', { name: 'Save as cell set' }).click();
  await openTab(page, 'Cell sets');
  await page.getByRole('button', { name: 'Clear' }).click();
  expect(await selected(page)).toEqual([]);
  await page.getByRole('button', { name: 'Rename blob three' }).click();
  await page.getByLabel('New name').fill('c3 blob');
  await page.getByLabel('New name').press('Enter');
  await page.getByRole('button', { name: /^c3 blob/ }).click();
  expect(await selected(page)).toEqual(c3.cells);
  await page.getByRole('button', { name: 'Delete c3 blob' }).click();
  await expect(page.getByRole('list', { name: 'Saved selection sets' })).toBeHidden();
});
