import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Not from './test', which hides sessions.
import { expect, type Page } from '@playwright/test';

import { TOKEN } from '../playwright.config';
import { test } from './policy';
import { serve, type Server } from './serve';
import { checkStep, command, openTab } from './window';

// The tests share a server that offers the test step, and run in order.
test.describe.configure({ mode: 'serial' });
let folder: string;
let dataset: string;
let digest: string;
let server: Server;

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const stepFolders = () =>
  readdirSync(path.join(folder, 'data', 'runs', 'small', 'first.analysis.zarr', 'steps'), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-workflow-'));
  dataset = path.join(folder, 'small.h5ad');
  copyFileSync('../benchmarks/fixtures/small.h5ad', dataset);
  digest = sha256(dataset);
  server = await serve(dataset, 8807, path.join(folder, 'data'), { TESSELLUM_TEST_STEPS: '1' });
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(
    () =>
      window.__tessellum?.view().firstFrameAt != null &&
      window.__tessellum.session().status !== 'checking',
  );
}

const step = (page: Page) => page.getByRole('button', { name: /^Noop/ });
const choose = async (page: Page, picker: string, option: string) => {
  await page.locator(picker).click();
  await page.getByRole('option', { name: option, exact: true }).click();
};
const view = (page: Page) =>
  page.evaluate(() => {
    const { embedding, camera, colourBy, categories } = window.__tessellum!.view();
    return { embedding, camera, colourBy, categories };
  });

test('a step runs, shows progress, cancels and runs again', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: 'Project' }).click();
  await page.getByLabel('New analysis').fill('first');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(step(page)).toContainText('not run');
  await step(page).click();

  await page.getByLabel('Seconds').fill('20');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(step(page)).toContainText('running');
  const progress = page.getByTestId('job-progress');
  // Losing the server for a moment is reported, and does not end the updates.
  await page.route('**/api/runs/first', (route) => route.abort(), { times: 1 });
  await expect(page.locator('.step-head .cds--inline-notification--error')).toBeVisible();
  await expect(progress).toContainText(/tick \d+ of 20/, { timeout: 20_000 });
  await expect(page.getByLabel('Seconds')).toBeDisabled();
  // The views still answer while the step runs.
  await page.evaluate(() => window.__tessellum!.view().setGene('MT-CO1'));
  await page.evaluate(() => window.__tessellum!.view().setColourBy('cluster'));

  await progress.getByRole('button', { name: 'Cancel' }).click();
  await expect(progress).toContainText('Cancelled', { timeout: 2_000 });
  await expect(step(page)).toContainText('not run');
  expect(stepFolders()).toEqual([]);

  await page.getByLabel('Seconds').fill('0');
  await choose(page, '#step-noop-groups', '3');
  await page.getByRole('button', { name: 'Advanced' }).click();
  await page.locator('#step-noop-seed').fill('5');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(step(page)).toContainText('done', { timeout: 20_000 });
  await expect(page.getByText('This step only tests the app.')).toBeVisible();
  expect(stepFolders()).toEqual(['noop']);

  await checkStep(page);
  await page.screenshot({ path: 'test-results/workflow-panel.png' });
});

test('outputs appear in the pickers, and follow a rerun', async ({ page }) => {
  await open(page);
  const dismiss = page.getByRole('button', { name: 'Start fresh' });
  if (await dismiss.isVisible()) await dismiss.click();
  await page.getByRole('tab', { name: 'Project' }).click();
  await choose(page, '#run-picker', 'first');
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await step(page).click();
  // The form shows what the step last ran with.
  await expect(page.locator('#step-noop-groups')).toContainText('3');
  await expect(page.locator('#step-noop-seed')).toHaveValue('5');

  await choose(page, '#colour-by', 'noop_group');
  const fitted = await page.evaluateHandle(() => window.__tessellum!.view().camera);
  await choose(page, '#embedding-picker', 'noop (this analysis)');
  // Once its cells are loaded, the camera is fitted to them.
  await page.waitForFunction((old) => window.__tessellum!.view().camera !== old, fitted);
  await expect(page.locator('.legend')).toContainText('g2');
  await page.waitForFunction(() => window.__tessellum!.view().categories.length === 3);
  await page.evaluate(() =>
    window.__tessellum!.view().setCamera({ target: [0.4, 0.6, 0], zoom: 9 }),
  );
  const before = await view(page);

  await page.getByRole('tab', { name: 'Workflow' }).click();
  await choose(page, '#step-noop-groups', '4');
  await page.getByRole('button', { name: 'Run again' }).click();
  await page.waitForFunction(() => window.__tessellum!.view().categories.length === 4, null, {
    timeout: 20_000,
  });
  // The new outputs are drawn where the old ones were.
  expect(await view(page)).toEqual({ ...before, categories: ['g0', 'g1', 'g2', 'g3'] });
  await page.screenshot({ path: 'test-results/workflow-outputs.png' });

  // Without the run, its outputs are gone and the views go back to the source.
  await openTab(page, 'Project');
  await choose(page, '#run-picker', '(none: the source only)');
  await page.waitForFunction(() => window.__tessellum!.view().colourBy === 'cluster');
  expect((await view(page)).embedding).toBe('X_umap');
  await page.locator('#colour-by').click();
  await expect(page.getByRole('option', { name: 'noop_group' })).toHaveCount(0);
});

test('a session brings back the run it was showing', async ({ page }) => {
  await open(page);
  const dismiss = page.getByRole('button', { name: 'Start fresh' });
  if (await dismiss.isVisible()) await dismiss.click();
  await page.getByRole('tab', { name: 'Project' }).click();
  await choose(page, '#run-picker', 'first');
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await choose(page, '#colour-by', 'noop_group');
  await page.waitForFunction(() => window.__tessellum!.view().categories.length === 4);
  const saving = page.waitForEvent('download');
  await command(page, 'File', 'Download session');
  await saving;

  await open(page);
  await page.getByRole('button', { name: 'Restore' }).click();
  await page.waitForFunction(() => window.__tessellum!.session().status === 'on');
  expect((await view(page)).colourBy).toBe('noop_group');
  expect(await page.evaluate(() => window.__tessellum!.dataset().run)).toBe('first');
  await expect(page.locator('.session-error')).toBeHidden();
});

test('outputs that are out of date are labelled, and errors are explained', async ({ page }) => {
  // The test step reads no other, so the server cannot put it out of date.
  await page.route('**/api/runs/first', async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as { steps: Record<string, unknown>[] };
    const noop = json.steps.find((s) => s.name === 'noop');
    Object.assign(noop ?? {}, {
      status: 'stale',
      outputs: 'stale',
      changed_inputs: ['transform:he'],
    });
    await route.fulfill({ json });
  });
  await open(page);
  const dismiss = page.getByRole('button', { name: 'Start fresh' });
  if (await dismiss.isVisible()) await dismiss.click();
  await page.getByRole('tab', { name: 'Project' }).click();
  await choose(page, '#run-picker', 'first');
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await expect(step(page)).toContainText('out of date');
  await step(page).click();
  await expect(page.getByTestId('out-of-date')).toContainText(
    'Changed since then: the placement of image “he”.',
  );
  await choose(page, '#colour-by', 'noop_group (out of date)');
  await expect(page.locator('#colour-by')).toContainText('noop_group (out of date)');

  await page.getByRole('tab', { name: 'Project' }).click();
  await page.getByLabel('New analysis').fill('first');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('.side-panel.left')).toContainText('already an analysis of that name');
  expect(sha256(dataset)).toBe(digest);
});

test('switching between analyses shows the outputs of the one open', async ({ page }) => {
  await open(page);
  const dismiss = page.getByRole('button', { name: 'Start fresh' });
  if (await dismiss.isVisible()) await dismiss.click();
  await openTab(page, 'Project');
  await page.getByLabel('New analysis').fill('second');
  await page.getByRole('button', { name: 'Create' }).click();
  await step(page).click();
  await choose(page, '#step-noop-groups', '2');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(step(page)).toContainText('done', { timeout: 20_000 });
  await choose(page, '#colour-by', 'noop_group');
  await choose(page, '#embedding-picker', 'noop (this analysis)');
  await page.waitForFunction(() => {
    const { embedding, categories } = window.__tessellum!.view();
    return embedding === 'X_noop' && categories.length === 2;
  });
  const drawn = () => page.evaluate(() => [...window.__tessellum!.view().positions!]);
  const second = await drawn();

  // Both analyses wrote the same names, by the same step.
  await openTab(page, 'Project');
  await choose(page, '#run-picker', 'first');
  await page.waitForFunction(() => window.__tessellum!.view().categories.length === 4);
  expect(await view(page)).toMatchObject({ embedding: 'X_noop', colourBy: 'noop_group' });
  expect(await drawn()).not.toEqual(second);
});
