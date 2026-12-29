import { cpSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';

import { TOKEN } from '../playwright.config';
import { startServer, type Server } from './serve';
import { expect, test, type Page } from './test';
import { command } from './window';

const PORT = 8819;
const SMALL = path.resolve('../benchmarks/fixtures/small.h5ad');

let server: Server;
let work: string;

test.beforeAll(async () => {
  work = mkdtempSync(path.join(os.tmpdir(), 'tessellum-picker-'));
  cpSync(SMALL, path.join(work, 'data', 'study', 'small.h5ad'), { recursive: true });
  writeFileSync(path.join(work, 'data', 'broken.h5ad'), 'not a dataset');
  server = await startServer(
    `serve --data-dir "${path.join(work, 'data')}" --port ${PORT} --base-path /node/tessellum`,
    `http://127.0.0.1:${PORT}/node/tessellum`,
    {
      TESSELLUM_TOKEN: TOKEN,
      TESSELLUM_WORKSPACE: path.join(work, 'workspace'),
      TESSELLUM_CACHE_DIR: path.join(work, 'cache'),
      TESSELLUM_MEMORY_LIMIT: '5G',
    },
  );
});

test.afterAll(() => {
  server.stop();
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
});

async function open(page: Page) {
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await expect(page.getByRole('heading', { name: 'Choose a dataset' })).toBeVisible();
}

test('a dataset is chosen, prepared and opened below a path', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('row')).toHaveCount(3); // with the heading
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

  await page.getByRole('searchbox', { name: 'Find a dataset' }).fill('SMALL');
  await expect(page.getByRole('row')).toHaveCount(2);
  await page.getByRole('button', { name: 'Prepare and open: study/small.h5ad' }).press('Enter');
  await expect(page.getByTestId('cell-count')).toHaveText('10,000', { timeout: 30_000 });
  await expect(page.getByText('prepared store')).toBeVisible();

  // The memory for a step is half the limit.
  await page.getByRole('tab', { name: 'Project' }).click();
  await page.getByLabel('New analysis').fill(`run-${Date.now()}`);
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: /^Quality control/ }).click();
  await expect(page.getByTestId('advanced-values')).toContainText('Memory: 2.5 GB');

  await command(page, 'File', 'Change dataset');
  await expect(page.getByRole('heading', { name: 'Choose a dataset' })).toBeVisible();
  expect(page.url()).not.toContain(TOKEN);
  await expect(
    page.getByRole('button', { name: 'Open: study/small.h5ad', exact: true }),
  ).toBeVisible();

  const [manifest] = globSync(path.join(work, 'workspace', 'prepared', '**', 'manifest.json'));
  const old = readFileSync(manifest, 'utf-8');
  writeFileSync(manifest, old.replace(/"created": "\d+/, '"created": "2000'));
  await page.getByRole('button', { name: 'Prepare again: study/small.h5ad' }).press('Enter');
  await expect(page.getByTestId('cell-count')).toHaveText('10,000', { timeout: 30_000 });
  expect(readFileSync(manifest, 'utf-8')).not.toContain('"created": "2000');
});

test('a file opens as it is, with its layers', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Open as it is: study/small.h5ad' }).click();
  await expect(page.getByText('source file')).toBeVisible();
});

test('a file that cannot be read is named, and others can still be opened', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Prepare and open: broken.h5ad' }).click();
  await expect(page.getByText(/broken\.h5ad.*not an HDF5 file/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open as it is: study/small.h5ad' })).toBeEnabled();
});
