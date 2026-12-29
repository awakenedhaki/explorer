import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './test';

import { TOKEN } from '../playwright.config';
import { openTab } from './window';

const AUTH = { Authorization: `Bearer ${TOKEN}` };
const CAVEAT =
  'Exploratory ranking. Cells are not independent replicates, so these numbers are not ' +
  'evidence of differential expression.';

/** Open the app and select cluster c3's blob through the test hook. */
async function openWithSelection(page: Page): Promise<number[]> {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.view().firstFrameAt != null);
  await openTab(page, 'Both');
  await page.evaluate(async () => {
    const { codes, coords, embedding } = window.__tessellum!.view();
    const cells: number[] = [];
    codes!.forEach((k, i) => k === 3 && cells.push(i));
    const xs = cells.map((i) => coords![2 * i]!);
    const ys = cells.map((i) => coords![2 * i + 1]!);
    const cx = xs.reduce((a, b) => a + b) / xs.length;
    const cy = ys.reduce((a, b) => a + b) / ys.length;
    const r = 1.15 * Math.max(...xs.map((x, j) => Math.hypot(x - cx, ys[j]! - cy)));
    const ring = Array.from({ length: 48 }, (_, i): [number, number] => [
      cx + r * Math.cos((2 * Math.PI * i) / 48),
      cy + r * Math.sin((2 * Math.PI * i) / 48),
    ]);
    await window.__tessellum!.selection().select('embedding', embedding!, ring, 'new');
  });
  return page.evaluate(() => [...window.__tessellum!.selection().cells!]);
}

async function choose(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

test('composition equals the API', async ({ page }) => {
  const cells = await openWithSelection(page);
  await page.getByRole('tab', { name: 'Composition' }).click();
  await choose(page, 'Composition by', 'cluster');
  await page.waitForFunction(() => window.__tessellum!.summaries().composition !== null);
  const shown = await page.evaluate(() => window.__tessellum!.summaries().composition);
  const api = await page.request.post('/api/summaries/composition', {
    headers: AUTH,
    data: { column: 'cluster', cells },
  });
  expect(shown).toEqual(await api.json());
  await expect(page.getByTestId('composition-chart').locator('tbody tr')).toHaveCount(8);
});

test('dot plot and violins equal the API', async ({ page }) => {
  await openWithSelection(page);
  await page.getByRole('tab', { name: 'Expression' }).click();
  for (const gene of ['GENE0247', 'GENE0000']) {
    await page.getByRole('combobox', { name: /^Genes/ }).fill(gene.toLowerCase());
    await page.getByRole('option', { name: new RegExp(`^${gene} `) }).click();
  }
  await choose(page, 'Groups', 'cluster');
  await page.waitForFunction(() => {
    const summary = window.__tessellum!.summaries().expression as { genes: string[] } | null;
    return summary?.genes.length === 2;
  });
  const shown = await page.evaluate(() => window.__tessellum!.summaries().expression);
  const api = await page.request.post('/api/summaries/expression', {
    headers: AUTH,
    data: { genes: ['GENE0247', 'GENE0000'], group_column: 'cluster', bins: 64 },
  });
  expect(shown).toEqual(await api.json());
  await expect(page.getByTestId('dot')).toHaveCount(8 * 2);
  await expect(page.getByTestId('violin')).toHaveCount(8 * 2);
  await expect(page.getByTestId('dot-plot')).toContainText('Values from the main matrix');
});

test('the ranking carries the banner, equals the API and exports CSV', async ({ page }) => {
  const cells = await openWithSelection(page);
  await page.getByRole('tab', { name: 'Ranking' }).click();
  // The banner is there before any ranking is run.
  await expect(page.getByTestId('ranking-banner')).toHaveText(CAVEAT);
  await page.getByRole('button', { name: 'Rank genes' }).click();
  await page.waitForFunction(() => window.__tessellum!.summaries().ranking !== null, null, {
    timeout: 60_000,
  });
  const shown = await page.evaluate(() => window.__tessellum!.summaries().ranking!);
  expect(shown.exploratory).toBe(true);
  expect(shown.caveat).toBe(CAVEAT);
  expect(Object.keys(shown).some((k) => /p_?val|padj|^p$/i.test(k))).toBe(false);

  // The same ranking, started directly.
  const started = await (
    await page.request.post('/api/summaries/rank', { headers: AUTH, data: { a: cells } })
  ).json();
  let job = started;
  while (job.state === 'queued' || job.state === 'running') {
    await page.waitForTimeout(200);
    job = await (await page.request.get(`/api/jobs/${started.id}`, { headers: AUTH })).json();
  }
  expect(shown).toEqual(job.result);

  await expect(page.getByTestId('ranking-banner')).toBeVisible();
  await expect(page.getByTestId('ranking-row')).toHaveCount(100);
  const top = shown.genes[shown.auc.indexOf(Math.max(...shown.auc))];
  await expect(page.getByTestId('ranking-row').first()).toContainText(top!);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download all genes (CSV)' }).click(),
  ]);
  const csv = readFileSync((await download.path())!, 'utf8')
    .trim()
    .split('\n');
  expect(csv[0]).toBe(`# ${CAVEAT}`);
  expect(csv[2]).toBe(
    'gene,auc,mean_a,mean_b,mean_difference,fraction_a,fraction_b,fraction_difference',
  );
  expect(csv).toHaveLength(3 + shown.genes.length);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the ranking tab passes accessibility checks, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openWithSelection(page);
    await page.getByRole('tab', { name: 'Ranking' }).click();
    await page.getByRole('button', { name: 'Rank genes' }).click();
    await page.waitForFunction(() => window.__tessellum!.summaries().ranking !== null, null, {
      timeout: 60_000,
    });
    const results = await new AxeBuilder({ page })
      .include('[aria-label="Plots"]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const serious = results.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(serious.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}
