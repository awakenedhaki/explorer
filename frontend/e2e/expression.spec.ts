import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { formatValue } from '../src/lib/continuous';
import { TOKEN } from '../playwright.config';

const AUTH = { Authorization: `Bearer ${TOKEN}` };
// Detected in 98% of fixture cells, with one clear maximum (91).
const GENE = 'GENE0247';

async function open(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__explorer?.view().firstFrameAt != null);
}

/** The gene's values straight from the backend. */
async function backendValues(page: Page, gene: string): Promise<Float32Array> {
  const response = await page.request.get(`/api/expression/${gene}`, { headers: AUTH });
  expect(response.headers()['x-dtype']).toBe('float32');
  const body = await response.body();
  return new Float32Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
}

async function chooseGene(page: Page, gene: string) {
  const search = page.getByRole('combobox', { name: 'Colour by gene' });
  await search.fill(gene.toLowerCase());
  await page.getByRole('option', { name: new RegExp(`^${gene} `) }).click();
  await page.waitForFunction((g) => {
    const view = window.__explorer!.view();
    return view.colourBy === g && view.order !== null;
  }, gene);
}

/** Screen position of the cell drawn at `index`, within the canvas. */
async function screenPosition(page: Page, index: number) {
  return page.evaluate((i) => {
    const view = window.__explorer!.view();
    const canvas = document.querySelector('[data-testid="embedding-canvas"]')!;
    const { width, height } = canvas.getBoundingClientRect();
    const scale = 2 ** view.camera!.zoom;
    return {
      x: width / 2 + (view.coords![2 * i]! - view.camera!.target[0]) * scale,
      y: height / 2 - (view.coords![2 * i + 1]! - view.camera!.target[1]) * scale,
    };
  }, index);
}

test('the search finds genes by symbol and identifier', async ({ page }) => {
  await open(page);
  const search = page.getByRole('combobox', { name: 'Colour by gene' });
  await search.fill('ensfix00000000247');
  await expect(page.getByRole('option').first()).toHaveText(`${GENE} (ENSFIX00000000247)`);
  await page.getByRole('option').first().click();
  // The field keeps the chosen gene rather than searching for its label.
  await page.waitForTimeout(300);
  await expect(search).toHaveValue(`${GENE} (ENSFIX00000000247)`);
  await expect(page.getByTestId('legend-source')).toHaveText(`${GENE}, main matrix`);
});

test('the colours drawn come from the backend values', async ({ page }) => {
  await open(page);
  await chooseGene(page, GENE);
  const backend = await backendValues(page, GENE);
  const drawn = await page.evaluate(() => {
    const view = window.__explorer!.view();
    return { values: [...view.values!], order: [...view.order!], range: view.shownRange! };
  });
  expect(drawn.values).toEqual([...backend]);
  // Every cell is drawn once.
  expect(new Set(drawn.order).size).toBe(backend.length);
  await expect(page.getByTestId('legend-source')).toHaveText(`${GENE}, main matrix`);
  await expect(page.getByTestId('legend-max')).toContainText('≥');
});

test('hovering the highest cell shows its value from /api/expression', async ({ page }) => {
  await open(page);
  await chooseGene(page, GENE);
  const backend = await backendValues(page, GENE);
  let top = 0;
  backend.forEach((v, i) => {
    if (v > backend[top]!) top = i;
  });
  const canvas = page.getByTestId('embedding-canvas');
  const box = (await canvas.boundingBox())!;
  const point = await screenPosition(page, top);
  await page.mouse.move(box.x + point.x, box.y + point.y);
  const tooltip = page.getByTestId('embedding-canvas').getByRole('status');
  await expect(tooltip).toBeVisible();
  // High values are drawn last, so the picked cell is in the top colour.
  const index = Number((await tooltip.innerText()).match(/cell (\d+)/)![1]);
  const max = await page.evaluate(() => window.__explorer!.view().shownRange!.max);
  expect(backend[index]!).toBeGreaterThanOrEqual(max);
  await expect(tooltip).toContainText(`${GENE}: ${formatValue(backend[index]!)}`);
});

test('a continuous column colours without grey zeros', async ({ page }) => {
  await open(page);
  await page.getByRole('combobox', { name: 'Colour by cell column' }).click();
  await page.getByRole('option', { name: 'n_counts' }).click();
  await expect(page.getByTestId('legend-source')).toHaveText('n_counts (cell column)');
  await expect(page.getByRole('switch', { name: 'Zeros in grey' })).not.toBeChecked();
});

test('an edited maximum recolours and clamps', async ({ page }) => {
  await open(page);
  await chooseGene(page, GENE);
  const max = page.getByRole('spinbutton', { name: 'Maximum' });
  await max.fill('1');
  await max.press('Tab');
  await page.waitForFunction(() => window.__explorer!.view().shownRange!.max === 1);
  await expect(page.getByTestId('legend-max')).toHaveText('≥ 1');
});

test('the small fixture coloured by a gene matches its baseline', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await open(page);
  await chooseGene(page, GENE);
  await page.mouse.move(0, 0);
  await expect(page.getByTestId('embedding-canvas')).toHaveScreenshot('embedding-gene.png', {
    maxDiffPixelRatio: 0.01,
  });
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the colour-scale controls pass accessibility checks, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await open(page);
    await chooseGene(page, GENE);
    const results = await new AxeBuilder({ page })
      .include('.view-controls')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const serious = results.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(serious.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}
