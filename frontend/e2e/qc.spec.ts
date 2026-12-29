import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';

// Each test continues the run of those before it, so a retry repeats them all.
// The limits are long because numba compiles at the first use of a step.
test.describe.configure({ mode: 'serial' });

let folder: string;
let server: Server;

test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-qc-'));
  server = await serve('../benchmarks/fixtures/small.h5ad', 8809, folder);
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

const choose = async (page: Page, id: string, option: string) => {
  // Playwright does not see that a Carbon dropdown is disabled.
  await expect(page.locator(id)).not.toHaveClass(/disabled/);
  await page.locator(id).click();
  await page.getByRole('option', { name: option, exact: true }).click();
};

/** The panel with one open, finished step is accessible and fits its width. */
const checkPanel = async (page: Page) => {
  await page.mouse.move(0, 0);
  // Its colour fades in as it is enabled; contrast is measured after that.
  await expect(page.getByRole('button', { name: 'Run again' })).toHaveCSS(
    'background-color',
    'rgb(15, 98, 254)',
  );
  const { violations } = await new AxeBuilder({ page }).include('.side-panel.left').analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  const overflow = await page
    .locator('.side-panel.left')
    .evaluate((panel) => panel.scrollWidth - panel.clientWidth);
  expect(overflow).toBe(0);
};

test('cells are checked per sample, reported, and can be restored', async ({ page }) => {
  test.setTimeout(120_000); // three jobs
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.dataset().info != null);
  await page.evaluate(() => {
    const cells = Uint32Array.from({ length: 5000 }, (_, i) => i);
    const kept = [{ name: 'first half', cells }];
    window.__tessellum!.selection().restore(null, kept, 10_000);
  });
  await page.getByRole('tab', { name: 'Project' }).click();
  await page.getByLabel('New analysis').fill('first');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: /^Quality control/ }).click();

  // Normalised values are refused, and the message says what to do.
  await choose(page, '#step-qc-layer', 'normalised');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByTestId('job-progress')).toContainText('does not hold raw counts', {
    timeout: 120_000,
  });

  await choose(page, '#step-qc-layer', '(none)');
  await choose(page, '#step-qc-sample_column', 'sample');
  await page.getByLabel('Deviations allowed').fill('2');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const report = page.getByTestId('qc-report');
  await expect(report).toBeVisible({ timeout: 120_000 });
  await expect(report).toContainText('Mitochondrial genes found: 13');
  await expect(report.getByRole('row')).toHaveCount(7);
  await expect(report.locator('.log-histogram line')).toHaveCount(3);
  await page.getByTestId('density-plot').locator('canvas').hover();
  await expect(page.locator('.chart-readout')).toContainText(
    /About .* counts, .* genes: \d+ cells/,
  );

  await checkPanel(page);
  await page.getByTestId('density-plot').scrollIntoViewIfNeeded();
  // Only the panel scrolls, never the page under it.
  expect(await page.evaluate(() => document.scrollingElement?.scrollTop)).toBe(0);
  await expect(page.locator('header')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: 'test-results/qc.png' });

  // The flags colour the views.
  await choose(page, '#colour-by', 'qc_pass');
  await expect(page.locator('.legend')).toContainText('False');

  await page.getByRole('tab', { name: 'Workflow' }).click();
  await choose(page, '#step-qc-force_keep', 'first half');
  await expect(page.locator('#step-qc-force_keep')).toContainText('first half');
  await page.getByRole('button', { name: 'Run again' }).click();
  await expect(report).toContainText('5,000 cells of “first half” are kept', { timeout: 120_000 });
});

test('passing cells are normalised, and variable genes selected', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.getByRole('tab', { name: 'Project' }).click();
  await choose(page, '#run-picker', 'first');
  await page.getByRole('tab', { name: 'Workflow' }).click();

  const normalise = page.getByRole('button', { name: /^Normalisation/ });
  await normalise.click();
  await expect(
    page.locator('.workflow-step:visible').getByText('Uses: Quality control.'),
  ).toBeVisible();
  await choose(page, '#step-normalise-method', 'pearson_residuals');
  await page.getByRole('button', { name: 'Run', exact: true }).first().click();
  const sizes = page.getByTestId('normalise-report');
  await expect(sizes).toBeVisible({ timeout: 120_000 });
  await expect(sizes).toContainText('Residuals are limited to');
  await expect(page.locator('#normalise-sample')).toContainText('s1');
  await expect(sizes.getByTestId('gene-scatter')).toBeVisible();
  await sizes.getByTestId('gene-scatter').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/normalise.png' });
  await normalise.click();

  await page.getByRole('button', { name: /^Feature selection/ }).click();
  await page.getByLabel('Genes to select').fill('200');
  await choose(page, '#step-features-batch_key', 'sample');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const genes = page.getByTestId('features-report');
  await expect(genes).toContainText('200 of', { timeout: 120_000 });
  await expect(genes).toContainText('ranked within 6 batches');
  await genes.getByText('Top 20 genes').click();
  await expect(genes.getByRole('row')).toHaveCount(21);

  await checkPanel(page);
  await genes.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/features.png' });

  // Another normalisation puts the selection out of date.
  await normalise.click();
  await page.getByLabel('Counts per cell').fill('10000');
  await page.getByRole('button', { name: 'Run again' }).first().click();
  await expect(page.getByRole('button', { name: /^Feature selection/ })).toContainText('stale', {
    timeout: 120_000,
  });
});

test('components are computed, explained and shown', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.getByRole('tab', { name: 'Project' }).click();
  await choose(page, '#run-picker', 'first');
  await page.getByRole('tab', { name: 'Workflow' }).click();
  // Normalisation was changed above, so the selection is stale.
  const features = page.getByRole('button', { name: /^Feature selection/ });
  if ((await features.textContent())?.includes('stale')) {
    await features.click();
    await page.getByRole('button', { name: 'Run again' }).click();
    await expect(features).toContainText('done', { timeout: 120_000 });
    await features.click();
  }

  await page.getByRole('button', { name: /^Principal components/ }).click();
  await page.getByLabel('Components', { exact: true }).fill('30');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const report = page.getByTestId('pca-report');
  await expect(report).toContainText('200 genes', { timeout: 120_000 });
  await expect(report.locator('rect:not(.hit)')).toHaveCount(60);
  await expect(report.locator('.loadings tbody tr')).toHaveCount(10);
  const first = await report.locator('.loadings .gene').first().textContent();
  await choose(page, '#pca-component', 'Component 2');
  await expect(report.locator('.loadings .gene').first()).not.toHaveText(first ?? '');
  await expect(report.locator('.correlations tbody tr')).toHaveCount(20);

  await checkPanel(page);
  await page.locator('#embedding-picker').click();
  await page.getByRole('option', { name: /pca/ }).last().click();
  await report.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/pca.png' });
});

test('neighbours are linked, and two UMAPs compared', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.getByRole('tab', { name: 'Project' }).click();
  await choose(page, '#run-picker', 'first');
  await page.getByRole('tab', { name: 'Workflow' }).click();

  const graph = page.getByRole('button', { name: /^Neighbour graph/ });
  await graph.click();
  await page.getByLabel('Components to use').fill('10');
  await choose(page, '#step-neighbours-metric', 'cosine');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByTestId('neighbours-report')).toContainText('links between', {
    timeout: 400_000,
  });
  await expect(page.getByTestId('neighbours-report')).toContainText('compared by cosine distance');
  await page.screenshot({ path: 'test-results/neighbours.png' });
  await graph.click();

  const first = page.getByRole('button', { name: /^UMAP A/ });
  await first.click();
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByTestId('umap-report')).toContainText('Run both', { timeout: 400_000 });
  await expect(page.locator('.workflow-step:visible')).toContainText('are not meaningful');
  await expect(page.getByTestId('umap-report')).toContainText('compared by cosine distance');
  await first.click();

  await page.getByRole('button', { name: /^UMAP B/ }).click();
  await page.locator('#step-umap_b-min_dist').fill('0.1');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.getByRole('button', { name: 'Compare A and B' }).click({ timeout: 400_000 });
  const window = page.getByTestId('compare-umaps');
  await expect(window.getByTestId('compare-umap_a')).toContainText('minimum distance 0.5');
  await expect(window.getByTestId('compare-umap_b')).toContainText('minimum distance 0.1');
  await expect(window.locator('[data-drawn="true"]')).toHaveCount(2);
  await choose(page, '#compare-colour-by', 'cluster');
  await expect(window.getByRole('list', { name: 'Categories of cluster' })).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  const { violations } = await new AxeBuilder({ page }).include('.compare-umaps').analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  await page.screenshot({ path: 'test-results/umap.png' });
  await window.getByRole('button', { name: 'Close' }).click();
  await expect(window).toBeHidden();
});

test('cells are clustered, and the clusters examined', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.getByRole('tab', { name: 'Project' }).click();
  await choose(page, '#run-picker', 'first');
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await page.getByRole('button', { name: /^Clustering/ }).click();
  await choose(page, '#step-clustering-sample_column', 'sample');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const report = page.getByTestId('clustering-report');
  await expect(report).toContainText('Least separated clusters', { timeout: 400_000 });
  await expect(report.getByRole('table').first().getByRole('row')).toHaveCount(6);
  await expect(page.locator('#clustering-chosen')).toContainText('leiden_r1');
  await report.getByRole('button', { name: 'Colour cells' }).click();
  await checkPanel(page);
  await report.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/clustering.png' });

  await report.getByRole('button', { name: 'Show details' }).click();
  const window = page.getByTestId('cluster-details');
  await expect(window).toContainText('Clusters of leiden_r1');
  await expect(window.locator('.stacked').first()).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  const { violations } = await new AxeBuilder({ page }).include('.cluster-details').analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  await page.screenshot({ path: 'test-results/clusters.png' });
  await window.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#colour-by')).toContainText('leiden_r1');
});

test('markers rank the genes of each cluster by effect size', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.getByRole('tab', { name: 'Project' }).click();
  await choose(page, '#run-picker', 'first');
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await page.getByRole('button', { name: /^Cluster markers/ }).click();
  await choose(page, '#step-markers-group_column', 'leiden_r0.5');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const report = page.getByTestId('markers-report');
  await expect(report.getByRole('row')).toHaveCount(21, { timeout: 400_000 });
  await choose(page, '#markers-effect', 'Cohen’s d');
  await choose(page, '#markers-summary', 'Smallest: against the closest group');
  await expect(report.getByRole('columnheader', { name: 'd', exact: true })).toBeVisible();
  await expect(report.getByRole('row')).toHaveCount(21);
  const gene = report.locator('tbody button').first();
  const name = await gene.innerText();
  await gene.click();
  await checkPanel(page);
  await report.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/markers.png' });

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    report.getByRole('button', { name: 'Download CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('markers leiden_r0.5 0.csv');

  await report.getByRole('button', { name: 'Show all groups' }).click();
  const window = page.getByTestId('markers-details');
  await expect(window.getByTestId('dot-plot').getByTestId('dot').first()).toBeVisible();
  await expect(window.getByTestId('heatmap')).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  const { violations } = await new AxeBuilder({ page }).include('.cluster-details').analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  await page.screenshot({ path: 'test-results/marker-plots.png' });
  await window.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#right-panel').getByText(name).first()).toBeVisible();
});

test('clusters are given labels, and each change is kept', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.getByRole('tab', { name: 'Project' }).click();
  await choose(page, '#run-picker', 'first');
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await page.getByRole('button', { name: /^Cell labels/ }).click();
  await choose(page, '#step-labels_manual-groups-column', 'leiden_r0.5');
  await page.getByRole('button', { name: 'Edit labels' }).click();
  const window = page.getByTestId('edit-labels');
  await expect(window.getByTestId('dot-plot')).toBeVisible();
  await expect(window.locator('td.markers').first()).toContainText('GENE');
  await window.getByLabel('Label of group 0', { exact: true }).fill('Neurons');
  await window.getByLabel('Label of group 1', { exact: true }).fill('Glia');
  await window.getByLabel('Label of group 2', { exact: true }).fill('Neurons');
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  const { violations } = await new AxeBuilder({ page }).include('.cluster-details').analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  await page.screenshot({ path: 'test-results/edit-labels.png' });
  await window.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByText('3 groups have a label.')).toBeVisible();
  await page.getByRole('button', { name: 'Run', exact: true }).click();

  const report = page.getByTestId('labels-report');
  await expect(report.getByRole('row', { name: /^Neurons/ })).toContainText('0, 2');
  await report.getByRole('button', { name: 'Colour cells' }).click();

  // Another column has other groups, so it starts without labels.
  await choose(page, '#step-labels_manual-groups-column', 'leiden_r1');
  await expect(page.getByText('No group has a label.')).toBeVisible();
  await choose(page, '#step-labels_manual-groups-column', 'leiden_r0.5');
  await expect(page.getByText('3 groups have a label.')).toBeVisible();

  await page.getByRole('button', { name: 'Edit labels' }).click();
  await window.getByLabel('Label of group 1', { exact: true }).fill('Astrocytes');
  await window.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Run again' }).click();
  await expect(report.getByRole('row', { name: /^Astrocytes/ })).toBeVisible();
  await checkPanel(page);
  await page.screenshot({ path: 'test-results/labels.png' });
  await report.getByRole('button', { name: 'Show 4 changes' }).click();
  const history = page.getByTestId('label-history');
  await expect(history.getByRole('row').nth(1)).toContainText('Glia');
  await expect(history.getByRole('row').nth(1)).toContainText('Astrocytes');
});

test('conditions are compared by sample, with what to doubt', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.getByRole('tab', { name: 'Project' }).click();
  await choose(page, '#run-picker', 'first');
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await page.getByRole('button', { name: /^Differential expression/ }).click();
  await choose(page, '#step-de-group_column', 'cluster');
  await choose(page, '#step-de-sample_column', 'sample');
  await choose(page, '#step-de-condition_column', 'condition');
  await choose(page, '#step-de-reference', 'control');
  await choose(page, '#step-de-test', 'treated');
  const groups = page.locator('.workflow-step:visible').getByLabel('Add to group to test');
  for (const [i, name] of ['c2', 'c0'].entries()) {
    await groups.click();
    await choose(page, `#step-de-groups-${i}`, name);
  }
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const report = page.getByTestId('de-report');
  await expect(report).toContainText('treated against control', { timeout: 400_000 });
  await expect(report).toContainText('does not prove the design is valid');
  await expect(report.getByTestId('p-values')).toBeVisible();
  await expect(report.getByRole('row')).toHaveCount(21);
  await report.locator('tbody button').first().click();
  await checkPanel(page);
  // A long name wraps instead of pushing the numbers out.
  await report
    .locator('tbody button')
    .first()
    .evaluate((button) => (button.firstChild!.textContent = 'ENSG00000198804.2_MT-CO1'));
  await checkPanel(page);
  await report.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/de.png' });

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    report.getByRole('button', { name: 'Download CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('de cluster c2 treated.csv');

  await report.getByRole('button', { name: 'Show plots' }).click();
  const window = page.getByTestId('de-details');
  await expect(window.getByTestId('gene-scatter')).toHaveCount(2);
  await expect(window.getByTestId('sample-pca').locator('circle')).toHaveCount(6);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  const { violations } = await new AxeBuilder({ page }).include('.cluster-details').analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  await page.screenshot({ path: 'test-results/de-details.png' });
  await window.getByRole('button', { name: 'Close' }).click();

  // Each sample is a condition's only one: no group can be tested.
  await choose(page, '#step-de-condition_column', 'sample');
  await expect(page.getByText('sample has no control.')).toBeVisible();
  await choose(page, '#step-de-reference', 's1');
  await choose(page, '#step-de-test', 's4');
  await page.getByRole('button', { name: 'Run again' }).click();
  await expect(report).toContainText('the reference level has 1 sample with enough cells', {
    timeout: 60_000,
  });
});
