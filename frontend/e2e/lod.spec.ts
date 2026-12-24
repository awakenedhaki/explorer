import { expect, test, type Page } from './test';

import { TOKEN } from '../playwright.config';

const CELLS = 10_000;
const BUDGET = 3_000;

/** Open the small fixture with a budget it exceeds. */
async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.spatial().firstFrameAt != null);
  await expect(page.getByTestId('embedding-lod')).toBeHidden();
  await page.evaluate((budget) => window.__tessellum!.lod().setBudget(budget), BUDGET);
  await expect(page.getByTestId('embedding-lod')).toHaveText('Showing 3,000 of 10,000 cells');
}

/** Centre the embedding view on a cluster, `zoom` steps closer. */
async function zoomTo(page: Page, code: number, zoom: number) {
  return page.evaluate(
    ({ code, zoom }) => {
      const view = window.__tessellum!.view();
      const cells = [...view.codes!.keys()].filter((i) => view.codes![i] === code);
      const mean = (axis: number) =>
        cells.reduce((sum, i) => sum + view.coords![2 * i + axis]!, 0) / cells.length;
      view.setCamera({ target: [mean(0), mean(1), 0], zoom: view.camera!.zoom + zoom });
      return cells;
    },
    { code, zoom },
  );
}

test('the overview draws the first cells of the stored order', async ({ page }) => {
  await open(page);
  const response = await page.request.get('/api/lod', {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  const body = await response.body();
  const order = Array.from({ length: CELLS }, (_, i) => body.readUInt32LE(4 * i));
  const drawn = await page.evaluate(() => [...window.__tessellum!.lod().drawn.embedding!.cells]);
  expect(drawn).toEqual(order.slice(0, BUDGET).sort((a, b) => a - b));
});

test('zooming in draws every cell in view, and out again the sample', async ({ page }) => {
  await open(page);
  const cluster = await zoomTo(page, 3, 2);
  await expect(page.getByTestId('embedding-lod')).toHaveText('Showing every cell in view');
  const drawn = await page.evaluate(() => [...window.__tessellum!.lod().drawn.embedding!.cells]);
  const set = new Set(drawn);
  expect(cluster.filter((cell) => !set.has(cell))).toEqual([]);

  // Picking maps the drawn point back to its cell.
  const { x, y, cell } = await page.evaluate((cells) => {
    const { coords, camera } = window.__tessellum!.view();
    const box = document.querySelector('[data-testid="embedding-canvas"]')!.getBoundingClientRect();
    // The cluster's rightmost cell has no cell drawn over its right half.
    const cell = cells.reduce((a, b) => (coords![2 * b]! > coords![2 * a]! ? b : a));
    const k = 2 ** camera!.zoom;
    return {
      cell,
      x: box.x + box.width / 2 + (coords![2 * cell]! - camera!.target[0]) * k + 1,
      y: box.y + box.height / 2 - (coords![2 * cell + 1]! - camera!.target[1]) * k,
    };
  }, cluster);
  await page.mouse.move(x, y);
  await expect(page.locator('.tooltip')).toContainText(`cell ${cell}cluster`);

  await zoomTo(page, 3, -2);
  await expect(page.getByTestId('embedding-lod')).toHaveText('Showing 3,000 of 10,000 cells');
});

test('a lasso over the sample selects every cell inside it', async ({ page }) => {
  await open(page);
  const cluster = await zoomTo(page, 3, 0);
  const selected = await page.evaluate(async (cells) => {
    const { coords, embedding } = window.__tessellum!.view();
    const xs = cells.map((i) => coords![2 * i]!);
    const ys = cells.map((i) => coords![2 * i + 1]!);
    const [x0, x1] = [Math.min(...xs) - 0.1, Math.max(...xs) + 0.1];
    const [y0, y1] = [Math.min(...ys) - 0.1, Math.max(...ys) + 0.1];
    const box: [number, number][] = [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ];
    await window.__tessellum!.selection().select('embedding', embedding!, box, 'new');
    return [...window.__tessellum!.selection().cells!];
  }, cluster);
  expect(selected).toEqual(cluster);
  const drawn = await page.evaluate(() => window.__tessellum!.lod().drawn.embedding!.cells.length);
  expect(drawn).toBe(BUDGET); // the view still draws the sample
});
