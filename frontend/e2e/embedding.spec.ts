import { expect, test, type Page } from './test';

import { TOKEN } from '../playwright.config';

const AUTH = { Authorization: `Bearer ${TOKEN}` };

/** Open the app and wait until the embedding has been drawn with colours. */
async function openEmbedding(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.view().firstFrameAt != null);
}

/** Screen position, within the canvas, of a cell's embedding coordinates. */
async function screenPosition(page: Page, index: number) {
  return page.evaluate((i) => {
    const view = window.__tessellum!.view();
    const canvas = document.querySelector('[data-testid="embedding-canvas"]')!;
    const { width, height } = canvas.getBoundingClientRect();
    const scale = 2 ** view.camera!.zoom;
    const x = view.coords![2 * i]!;
    const y = view.coords![2 * i + 1]!;
    // y points up: larger y is higher on screen.
    return {
      x: width / 2 + (x - view.camera!.target[0]) * scale,
      y: height / 2 - (y - view.camera!.target[1]) * scale,
    };
  }, index);
}

test('legend counts equal the backend category counts', async ({ page }) => {
  await openEmbedding(page);
  const backend = await (
    await page.request.get('/api/obs/cluster/categories', { headers: AUTH })
  ).json();
  const labels = await page.getByTestId('legend-item').locator('label').allInnerTexts();
  const counts = await page.getByTestId('legend-count').allInnerTexts();
  expect(labels).toEqual(backend.categories);
  expect(counts.map((c) => Number(c.replace(/\D/g, '')))).toEqual(backend.counts);
  // And they agree with the codes the view draws from.
  const fromCodes = await page.evaluate(() => {
    const { codes, categories } = window.__tessellum!.view();
    const tally = categories.map(() => 0);
    for (const code of codes!) tally[code]! += 1;
    return tally;
  });
  expect(fromCodes).toEqual(backend.counts);
});

test('unticking a category filters its cells out', async ({ page }) => {
  await openEmbedding(page);
  const firstOfC0 = await page.evaluate(() => window.__tessellum!.view().codes!.indexOf(0));
  // Categorical colouring keeps cells in order, so drawn point i is cell i.
  const shown = () =>
    page.evaluate((i) => {
      const visible = window.__tessellum!.view().visible;
      return visible === null ? 1 : visible[i];
    }, firstOfC0);
  expect(await shown()).toBe(1);
  await page.getByText('c0', { exact: true }).click();
  await expect.poll(shown).toBe(0);
  await page.getByText('c0', { exact: true }).click();
  await expect.poll(shown).toBe(1);
});

test('hovering a cell shows its name, index and cluster', async ({ page }) => {
  await openEmbedding(page);
  const canvas = page.getByTestId('embedding-canvas');
  const box = (await canvas.boundingBox())!;
  const point = await screenPosition(page, 1234);
  await page.mouse.move(box.x + point.x, box.y + point.y);
  const tooltip = page.getByTestId('embedding-canvas').getByRole('status');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).not.toContainText('…');
  // Points overlap, so check consistency for whichever cell was picked.
  const index = Number((await tooltip.innerText()).match(/cell (\d+)/)![1]);
  const name = (await (await page.request.get(`/api/cells/${index}`, { headers: AUTH })).json())
    .name;
  const cluster = await page.evaluate((i) => {
    const view = window.__tessellum!.view();
    return view.categories[view.codes![i]!];
  }, index);
  await expect(tooltip).toContainText(name);
  await expect(tooltip).toContainText(`cluster: ${cluster}`);
});

test('y points up, as in scanpy', async ({ page }) => {
  await openEmbedding(page);
  // In the fixture, cluster c5 sits above c0 (centres at y = 10 and y = -10).
  const [low, high] = await page.evaluate(() => {
    const codes = window.__tessellum!.view().codes!;
    return [codes.indexOf(0), codes.indexOf(5)];
  });
  expect((await screenPosition(page, high)).y).toBeLessThan((await screenPosition(page, low)).y);
});

test('the small fixture coloured by cluster matches its baseline', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openEmbedding(page);
  await page.mouse.move(0, 0);
  await expect(page.getByTestId('embedding-canvas')).toHaveScreenshot('embedding-cluster.png', {
    maxDiffPixelRatio: 0.01,
  });
});

test('an embedding that fails to load leaves the name of the one drawn', async ({ page }) => {
  await openEmbedding(page);
  const picker = page.locator('#embedding-picker');
  const choose = async (name: string) => {
    await picker.click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  const drawn = () => page.evaluate(() => [...window.__tessellum!.view().positions!]);
  const before = await drawn();
  await page.route('**/api/embeddings/X_pca*', (route) => route.abort(), { times: 1 });
  const failed = page.waitForEvent('requestfailed');
  await choose('PCA (from the file)');
  await failed;
  await expect(picker).toContainText('UMAP (from the file)');
  expect(await drawn()).toEqual(before);

  await choose('PCA (from the file)');
  await expect(picker).toContainText('PCA (from the file)');
  expect(await drawn()).not.toEqual(before);
});
