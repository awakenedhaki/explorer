import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';
import { checkFits } from './window';

// The six states of a step. The tests share an analysis, and run in order.
test.describe.configure({ mode: 'serial' });
let folder: string;
let server: Server;

test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-steps-'));
  server = await serve('../benchmarks/fixtures/small.h5ad', 8867, folder, {
    TESSELLUM_TEST_STEPS: '1',
  });
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

const row = (page: Page, name: string) =>
  page.locator('#left-panel').getByRole('button', { name: new RegExp(`^${name}`) });
const settings = (page: Page) => page.locator('.step-settings');
const results = (page: Page) => page.locator('.step-plots');
const run = (page: Page) => settings(page).getByRole('button', { name: /^Run( again)?$/ });

async function open(page: Page, first = false) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.view().firstFrameAt != null);
  await page.getByRole('tab', { name: 'Project' }).click();
  if (first) {
    await page.getByLabel('New analysis').fill('steps');
    await page.getByRole('button', { name: 'Create' }).click();
  } else {
    await page.locator('#run-picker').click();
    await page.getByRole('option', { name: 'steps', exact: true }).click();
    await page.getByRole('tab', { name: 'Workflow' }).click();
  }
}

/** Run the open row, and wait until it is done. */
async function finish(page: Page, name: string) {
  await run(page).click();
  await expect(row(page, name)).toContainText('running');
  await expect(row(page, name)).toContainText('done', { timeout: 120_000 });
}

/** A picture in light and dark; both are accessible, and nothing is cut off. */
async function picture(page: Page, name: string) {
  await page.mouse.move(0, 0);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(400); // colours fade
    const { violations } = await new AxeBuilder({ page })
      .include('#left-panel')
      .include('#right-panel')
      .include('.plots')
      .analyze();
    const found = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(found, `${name}, ${colorScheme}`).toEqual([]);
    await page.screenshot({ path: `test-results/step-${name}-${colorScheme}.png` });
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await checkFits(page);
}

test('not run: a step opens before any other, and names what it needs', async ({ page }) => {
  await open(page, true);
  await row(page, 'Graph and clusters').click();
  await expect(row(page, 'Graph and clusters')).toHaveAttribute('aria-current', 'step');
  await expect(row(page, 'Graph and clusters')).toContainText('not run');
  await expect(page.getByLabel('Components to use')).toHaveValue('30');
  await expect(results(page)).toContainText('This will show the graph of similar cells');
  await expect(results(page)).toContainText('It needs Quality control first.');
  await expect(run(page)).toBeDisabled();
  await expect(page.getByTestId('needed-first')).toContainText('Run Quality control first.');
  await picture(page, 'not-run');

  // The link opens that step, which needs nothing.
  await settings(page).getByRole('button', { name: 'Open Quality control' }).click();
  await expect(row(page, 'Quality control')).toHaveAttribute('aria-current', 'step');
  await expect(settings(page).getByRole('heading', { level: 2 })).toHaveText('Quality control');
  await expect(run(page)).toBeEnabled();
});

test('running: the window stays usable, and Cancel stops it', async ({ page }) => {
  test.setTimeout(60_000); // a step that takes a while, and two scans
  await open(page);
  await row(page, 'Noop').click();
  await page.getByLabel('Seconds').fill('60');
  await run(page).click();
  const progress = page.getByTestId('job-progress');
  await expect(progress).toContainText(/tick \d+ of 20/, { timeout: 30_000 });
  await expect(row(page, 'Noop')).toContainText('running');
  await picture(page, 'running');

  // Another step opens, with its settings held while this one runs.
  await row(page, 'Quality control').click();
  await expect(run(page)).toBeDisabled();
  await page.evaluate(() => window.__tessellum!.view().setGene('MT-CO1'));
  await row(page, 'Noop').click();
  await progress.getByRole('button', { name: 'Cancel' }).click();
  await expect(progress).toContainText('Cancelled. Nothing was changed.');
  await expect(row(page, 'Noop')).toContainText('not run');
  await expect(run(page)).toBeEnabled();
});

test('done, then settings changed, and back again', async ({ page }) => {
  await open(page);
  await row(page, 'Quality control').click();
  await finish(page, 'Quality control');
  await expect(row(page, 'Quality control')).toContainText('1 flag');
  await expect(results(page)).toContainText('Results from');
  await expect(page.getByTestId('qc-report')).toBeVisible();
  await expect(run(page)).toHaveText('Run again');
  await picture(page, 'done');

  const deviations = page.getByLabel('Deviations allowed');
  const before = await deviations.inputValue();
  await deviations.fill('4');
  await expect(row(page, 'Quality control')).toContainText('settings changed');
  const notice = page.getByTestId('settings-changed');
  await expect(notice).toContainText('These results come from earlier settings.');
  await expect(page.getByTestId('qc-report')).toBeVisible();
  await picture(page, 'settings-changed');
  await notice.getByRole('button', { name: 'Go back to those settings' }).click();
  await expect(deviations).toHaveValue(before);
  await expect(notice).toHaveCount(0);
  await expect(row(page, 'Quality control')).toContainText('done');
});

test('out of date: says what was run again, and keeps the results', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page);
  await row(page, 'Normalisation').click();
  await finish(page, 'Normalisation');
  await row(page, 'Quality control').click();
  await page.getByLabel('Deviations allowed').fill('4');
  await finish(page, 'Quality control');

  await expect(row(page, 'Normalisation')).toContainText('out of date');
  await row(page, 'Normalisation').click();
  await expect(page.getByTestId('out-of-date')).toContainText(
    'Changed since then: Quality control.',
  );
  await expect(page.getByTestId('normalise-report')).toBeVisible();
  await picture(page, 'out-of-date');

  // A step that reads it waits until it is up to date.
  await row(page, 'Variable genes').click();
  await expect(run(page)).toBeDisabled();
  await expect(page.getByTestId('needed-first')).toContainText('Run Normalisation first.');
});

test('failed: says why, and the second step of the row does not start', async ({ page }) => {
  test.setTimeout(400_000);
  await open(page);
  for (const name of ['Normalisation', 'Variable genes', 'Principal components']) {
    await row(page, name).click();
    await finish(page, name);
  }
  await row(page, 'Graph and clusters').click();
  await expect(settings(page)).toContainText('Runs Neighbour graph, then Clustering.');
  await page.getByLabel('Components to use').fill('500');
  await run(page).click();
  await expect(row(page, 'Graph and clusters')).toContainText('failed', { timeout: 60_000 });
  const progress = page.getByTestId('job-progress');
  await expect(progress).toHaveCount(1); // none for the clusters
  await expect(progress).toContainText('Neighbour graph: failed');
  await expect(progress).toContainText('Change the settings and run it again.');
  await expect(results(page)).toContainText('This step failed.');
  await expect(progress.getByText('Technical details')).toBeVisible();
  await expect(progress.locator('pre')).toBeHidden();
  await picture(page, 'failed');

  // With settings that work, both run, in order.
  await page.getByLabel('Components to use').fill('10');
  await finish(page, 'Graph and clusters');
  await expect(page.getByTestId('neighbours-report')).toBeVisible();
  await expect(page.getByTestId('clustering-report')).toBeVisible();

  // Only the clusters read this setting.
  await page.getByLabel('Iterations').fill('3');
  await expect(settings(page)).toContainText('Runs Clustering.');
  await page.getByLabel('Components to use').fill('12');
  await expect(settings(page)).toContainText('Runs Neighbour graph, then Clustering.');
});

test('memory and seed are under Advanced, and their values always show', async ({ page }) => {
  await open(page);
  await row(page, 'Graph and clusters').click();
  const values = page.getByTestId('advanced-values');
  await expect(values).toContainText('Random seed of Clustering: 0');
  await expect(page.locator('#step-clustering-seed')).toBeHidden();
  await page.getByRole('button', { name: 'Advanced' }).press('Enter');
  await page.locator('#step-clustering-seed').fill('7');
  await page.getByLabel('Memory for each step (GB)').fill('3');
  await expect(values).toContainText('Memory: 3 GB');
  await expect(values).toContainText('Random seed of Clustering: 7');
  await expect(settings(page)).toContainText('Runs Clustering.');
});

test('the centre shows summaries with the cell sets, and the step otherwise', async ({ page }) => {
  await open(page);
  await row(page, 'Quality control').click();
  await expect(results(page)).toBeVisible();
  await page.getByRole('tab', { name: 'Cell sets' }).click();
  await expect(results(page)).toBeHidden();
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await expect(results(page)).toBeVisible();
  await page.getByRole('tab', { name: 'View' }).click();
  await expect(settings(page)).toBeHidden();
  await expect(results(page)).toBeVisible();
});
