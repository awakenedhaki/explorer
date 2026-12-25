import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';

let folder: string;
let server: Server;

test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-samples-'));
  server = await serve('../benchmarks/fixtures/small.h5ad', 8808, folder);
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

const choose = async (page: Page, id: string, option: string) => {
  await page.locator(`#step-sample_metadata-samples-${id}`).click();
  await page.getByRole('option', { name: option, exact: true }).click();
};
const upload = (page: Page, name: string, text: string) =>
  page
    .locator('.workflow-panel input[type=file]')
    .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

test('a sample table is joined, reported and shown', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await page.getByLabel('New run').fill('first');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: /^Sample metadata/ }).click();
  await expect(page.locator('#step-sample_metadata-seed')).toHaveCount(0);
  await page.getByText('Use sample table').click();

  // A table that is not one is refused when it is added.
  await upload(page, 'bad.csv', 'id,id\ns1,x\n');
  await expect(page.locator('.workflow-panel')).toContainText('the header repeats');

  // Two rows for one sample: the message says which.
  await upload(page, 'twice.csv', 'id,arm\ns1,a\ns1,b\n');
  await expect(page.locator('#step-sample_metadata-samples-file')).toContainText('twice.csv');
  await choose(page, 'key', 'id');
  await choose(page, 'dataset_key', 'sample');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByTestId('job-progress')).toContainText("more than one row: 's1'", {
    timeout: 20_000,
  });

  const rows = ['s1,None,1', 's2,None,2', 's3,drug,1', 's4,drug,2', 's5,drug,3', 's7,drug,4'];
  await upload(page, 'samples.csv', ['id,treatment,Donor ID', ...rows].join('\n'));
  await expect(page.locator('#step-sample_metadata-samples-file')).toContainText('samples.csv');
  await page.getByRole('button', { name: 'Add to numbers that are names' }).click();
  await choose(page, 'name_columns-0', 'Donor ID');
  await page.getByRole('button', { name: 'Run', exact: true }).click();

  const report = page.getByTestId('match-report');
  await expect(report).toBeVisible({ timeout: 20_000 });
  await expect(report).toContainText('s6 (not in the sample table)');
  await expect(report).toContainText('Rows that match no cell (1)');
  await expect(page.locator('.workflow-panel')).toContainText("Samples without a row: 's6'");
  // Its colour fades in as it is enabled; contrast is measured after that.
  await page.mouse.move(0, 0);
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

  await page.getByRole('tab', { name: 'View' }).click();
  await page.locator('#colour-by').click();
  await expect(page.getByRole('option', { name: 'Donor ID' })).toBeVisible();
  await page.getByRole('option', { name: 'treatment' }).click();
  await expect(page.locator('.legend')).toContainText('drug');
  await expect(page.locator('.legend')).toContainText('None');
  await page.getByRole('tab', { name: 'Workflow' }).click();
  // The step is still open after a look at the other tab.
  await page.getByRole('region', { name: 'Cells per sample' }).scrollIntoViewIfNeeded();
  await expect(report).toBeInViewport();
  await page.screenshot({ path: 'test-results/sample-metadata.png' });
});
