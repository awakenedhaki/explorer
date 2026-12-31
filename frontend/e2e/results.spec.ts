import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';

// What the map shows once a step is done. The tests share an analysis, and run in order.
test.describe.configure({ mode: 'serial' });
let folder: string;
let server: Server;

async function call<T>(url: string, data?: unknown): Promise<T> {
  const answer = await fetch(`${server.url}/api${url}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!answer.ok) throw new Error(`${url}: ${await answer.text()}`);
  return (await answer.json()) as T;
}

/** Run a step from outside the page, and wait until it is done. */
async function made(step: string, params: Record<string, unknown>) {
  await call(`/runs/results/steps/${step}`, { params, seed: 0 });
  await expect
    .poll(
      async () => {
        const state = await call<{ steps: { name: string; status: string }[] }>('/runs/results');
        return state.steps.find((s) => s.name === step)?.status;
      },
      { timeout: 300_000 },
    )
    .toBe('done');
}

test.beforeAll(async () => {
  test.setTimeout(600_000);
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-results-'));
  server = await serve('../benchmarks/fixtures/small.h5ad', 8871, folder);
  await call('/runs', { name: 'results' });
  await made('qc', {});
  await made('normalise', {});
  await made('features', { n_top_genes: 300 });
  await made('pca', { n_comps: 15 });
  await made('neighbours', { n_pcs: 10 });
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

const view = (page: Page) =>
  page.evaluate(() => {
    const { embedding, colourBy } = window.__tessellum!.view();
    return { embedding, colourBy };
  });
const row = (page: Page, name: string) =>
  page.locator('#left-panel').getByRole('button', { name: new RegExp(`^${name}`) });
const run = (page: Page) =>
  page.locator('.step-settings').getByRole('button', { name: /^Run( again)?$/ });
const choose = async (page: Page, picker: string, option: string) => {
  await page.locator(picker).click();
  await page.getByRole('option', { name: option, exact: true }).click();
};

async function open(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.view().firstFrameAt != null);
  await page.getByRole('tab', { name: 'Project' }).click();
  await choose(page, '#run-picker', 'results');
  await page.getByRole('tab', { name: 'Workflow' }).click();
}

async function finish(page: Page, name: string) {
  await run(page).click();
  await expect(row(page, name)).toContainText('done', { timeout: 200_000 });
}

/** Pictures in light and dark. */
async function picture(page: Page, name: string) {
  await page.mouse.move(0, 0);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(400); // colours fade
    await page.screenshot({ path: `test-results/results-${name}-${colorScheme}.png` });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

test('the map shows the UMAP and the clusters that were just made', async ({ page }) => {
  test.setTimeout(400_000);
  await open(page);
  expect((await view(page)).embedding).toBe('X_umap');
  await row(page, 'UMAP').click();
  await picture(page, 'umap-before');
  await finish(page, 'UMAP');
  await expect.poll(async () => (await view(page)).embedding).toBe('X_umap_a');
  await expect(page.locator('#embedding-picker')).toContainText('UMAP A (this analysis)');
  await picture(page, 'umap-after');

  await row(page, 'Graph and clusters').click();
  await finish(page, 'Graph and clusters');
  await expect.poll(async () => (await view(page)).colourBy).toBe('leiden_r1');
});

test('a choice of embedding made while a step runs stays', async ({ page }) => {
  test.setTimeout(400_000);
  await open(page);
  await row(page, 'UMAP').click();
  await page.locator('#step-umap_b-min_dist').fill('0.1');
  // The page cannot learn that the step is done before the choice is made.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/runs/results', async (route) => {
    await held;
    await route.continue();
  });
  await run(page).click();
  await choose(page, '#embedding-picker', 'PCA (this analysis)');
  release();
  await expect(row(page, 'UMAP')).toContainText('done', { timeout: 200_000 });
  // Its report has been read, so the run has been too.
  await expect(page.getByRole('button', { name: 'Compare A and B' })).toBeVisible();
  expect((await view(page)).embedding).toContain('X_pca');
});

test('the Gene box shows the gene that colours the map', async ({ page }) => {
  test.setTimeout(300_000);
  await made('markers', { group_column: 'leiden_r1' });
  await open(page);
  await row(page, 'Markers and labels').click();
  const first = page.getByTestId('markers-report').locator('tbody button').first();
  const gene = (await first.innerText()).trim();
  await first.click();
  const box = page.locator('#gene-search');
  await expect(box).toHaveValue(gene);
  await page.waitForFunction(() => window.__tessellum!.view().values !== null);
  await picture(page, 'gene');

  // Shown in the box, a gene chosen elsewhere is not chosen again: its range stays.
  await page.evaluate(async () => {
    await window.__tessellum!.view().setGene('MT-CO1');
    window.__tessellum!.view().setRange({ min: 0.5, max: 3 });
  });
  await expect(box).toHaveValue('MT-CO1');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__tessellum!.view().shownRange?.max)).toBe(3);

  // Another colouring empties the box, and editing its text leaves the gene.
  await choose(page, '#colour-by', 'cluster');
  await expect(box).toHaveValue('');
  await first.click();
  await expect(box).toHaveValue(gene);
  await box.fill('GENE');
  await box.blur();
  expect((await view(page)).colourBy).toBe(gene);

  // Emptying it by its button takes the gene off the map.
  await page.getByRole('button', { name: 'Clear selected item' }).click();
  await expect.poll(async () => (await view(page)).colourBy).toBeNull();
});
