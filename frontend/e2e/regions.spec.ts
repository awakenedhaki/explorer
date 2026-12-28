import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';

const FIXTURES = '../benchmarks/fixtures';
let folder: string;
let server: Server;

test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-regions-'));
  server = await serve(`${FIXTURES}/tma.h5ad`, 8816, folder);
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

const choose = async (page: Page, id: string, option: string) => {
  await page.locator(`#step-regions-${id}`).click();
  await page.getByRole('option', { name: option, exact: true }).click();
  await expect(page.locator(`#step-regions-${id}`)).toContainText(option);
};

/** Open the regions step in a new run. */
const start = async (page: Page, run: string) => {
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.spatial().firstFrameAt != null);
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await page.getByLabel('New run').fill(run);
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: /^Regions/ }).click();
};

const accessible = async (page: Page) => {
  await page.mouse.move(0, 0);
  await expect(page.getByRole('button', { name: 'Run again' })).toHaveCSS(
    'background-color',
    'rgb(15, 98, 254)',
  );
  const { violations } = await new AxeBuilder({ page }).include('.side-panel.left').analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  const panel = page.locator('.side-panel.left');
  expect(await panel.evaluate((p) => p.scrollWidth - p.clientWidth)).toBe(0);
};

test('a tissue microarray gets its cores and their metadata', async ({ page }) => {
  await start(page, 'cores');
  await page.getByRole('button', { name: 'Add to region files' }).click();
  const files = page.locator('.param-form input[type=file]');
  await files.first().setInputFiles({
    name: 'bad.geojson',
    mimeType: 'application/json',
    buffer: Buffer.from('[]'),
  });
  await expect(page.locator('.workflow-panel')).toContainText('Export as FeatureCollection');
  await files.first().setInputFiles(`${FIXTURES}/tma_cores.geojson`);
  await expect(page.locator('#step-regions-files-0-file')).toContainText('tma_cores.geojson');
  await choose(page, 'files-0-id_property', 'name');
  await page.getByText('Use region table').click();
  await files.last().setInputFiles(`${FIXTURES}/tma_core_map.csv`);
  await expect(page.locator('#step-regions-table-file')).toContainText('tma_core_map.csv');
  await choose(page, 'table-key', 'core_id');
  await page.getByRole('button', { name: 'Run', exact: true }).click();

  const report = page.getByTestId('regions-report');
  await expect(report).toBeVisible({ timeout: 60_000 });
  await expect(report).toContainText('has a row for 12 of 12 regions');
  await expect(report.getByRole('row', { name: 's1 3,000 0 0' })).toBeVisible();
  await expect(report.getByRole('row', { name: 'C4 250' })).toBeVisible();
  await accessible(page);

  await report.getByRole('button', { name: 'Colour cells' }).click();
  await expect
    .poll(() => page.evaluate(() => window.__tessellum!.view().colourBy))
    .toBe('region_id');
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/regions.png' });
});

/** Click points of the sample, in its coordinates. */
const click = async (page: Page, points: [number, number][], doubleLast = true) => {
  const box = (await page.getByTestId('spatial-canvas').boundingBox())!;
  const { target, zoom } = await page.evaluate(() => window.__tessellum!.spatial().camera!);
  for (const [i, [x, y]] of points.entries()) {
    const at = [
      box.x + box.width / 2 + (x - target[0]) * 2 ** zoom,
      box.y + box.height / 2 + (y - target[1]) * 2 ** zoom,
    ] as const;
    await page.mouse.move(...at);
    if (doubleLast && i === points.length - 1) await page.mouse.dblclick(...at);
    else await page.mouse.click(...at);
    await page.waitForTimeout(400); // so that two clicks are not a double click
  }
};

test('a drawn region is exported, and imported unchanged', async ({ page }, info) => {
  test.setTimeout(90_000);
  await start(page, 'drawn');
  const before = await page.evaluate(() => window.__tessellum!.spatial().camera);
  await choose(page, 'drawn-tool', 'Draw a region');
  // Around the first core, A1; then a hole in it.
  await click(page, [
    [50, 50],
    [1150, 50],
    [1150, 1150],
    [50, 1150],
  ]);
  const name = page.locator('#step-regions-drawn-0');
  await expect(name).toHaveValue('region-1');
  await choose(page, 'drawn-tool', 'Cut a hole');
  await click(page, [
    [400, 400],
    [800, 400],
    [800, 800],
    [400, 800],
  ]);
  await expect(page.locator('.drawn-region')).toHaveCount(1);
  // Drawing neither moved the view nor zoomed it.
  expect(await page.evaluate(() => window.__tessellum!.spatial().camera)).toEqual(before);
  // Outside the region there is nothing to cut.
  await click(page, [
    [2000, 400],
    [2300, 400],
    [2300, 800],
  ]);
  await expect(page.locator('.workflow-panel')).toContainText('inside one region');
  await choose(page, 'drawn-tool', 'Move the view');
  await name.fill('tumour');

  const exported = async () => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export GeoJSON' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('regions s1.geojson');
    const file = info.outputPath(`${Date.now()}.geojson`);
    await download.saveAs(file);
    return file;
  };
  const file = await exported();
  const drawn = JSON.parse(readFileSync(file, 'utf8'));
  expect(drawn.features).toHaveLength(1);
  const rings = drawn.features[0].geometry.coordinates as [number, number][][];
  expect(rings.map((ring) => ring.length)).toEqual([5, 5]);
  // Within 2 pixels, of about 10 units each.
  expect(Math.abs(rings[0]![0]![0] - 50)).toBeLessThan(25);

  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const report = page.getByTestId('regions-report');
  await expect(report).toBeVisible({ timeout: 60_000 });
  const cells = report.getByRole('row', { name: /^tumour/ });
  const count = await cells.innerText();
  await page.screenshot({ path: 'test-results/regions-drawn.png' });
  await accessible(page);

  // The file gives the same outlines, and so the same cells.
  const outlines = () =>
    page.evaluate(
      async (token) =>
        (
          await fetch('/api/runs/drawn/regions?sample=s1', {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).json(),
      TOKEN,
    );
  const first = await outlines();
  expect(first[0].polygons).toEqual([rings]);
  await page.getByRole('button', { name: 'Delete region tumour' }).click();
  await page.getByRole('button', { name: 'Add to region files' }).click();
  await page
    .locator('.param-form input[type=file]')
    .first()
    .setInputFiles({
      name: 'tumour.geojson',
      mimeType: 'application/geo+json',
      buffer: readFileSync(file),
    });
  await expect(page.locator('#step-regions-files-0-file')).toContainText('tumour.geojson');
  await page.getByRole('button', { name: 'Run again' }).click();
  await expect
    .poll(async () => {
      const record = await page.evaluate(
        async (token) =>
          (
            await fetch('/api/runs/drawn/steps/regions/record', {
              headers: { Authorization: `Bearer ${token}` },
            })
          ).json(),
        TOKEN,
      );
      return record.parameters.files.length;
    })
    .toBe(1);
  expect(await outlines()).toEqual(first);
  await expect(cells).toHaveText(count.replace(/\s+/g, ''));
});

test('no corner is lost while the drawing tool loads', async ({ page }) => {
  await page.route('**/assets/drawing-*.js', async (route) => {
    await new Promise((later) => setTimeout(later, 3000));
    await route.continue();
  });
  await start(page, 'slow');
  const tool = page.locator('#step-regions-drawn-tool');
  await tool.click();
  await page.getByRole('option', { name: 'Draw a region', exact: true }).click();
  await expect(tool).toContainText('Move the view'); // not chosen until it works
  await expect(tool).toContainText('Draw a region');
  await click(page, [
    [50, 50],
    [1150, 50],
    [1150, 1150],
    [50, 1150],
  ]);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export GeoJSON' }).click(),
  ]);
  const saved = JSON.parse(readFileSync(await download.path(), 'utf8'));
  expect(saved.features[0].geometry.coordinates[0]).toHaveLength(5);
});

test('corners can be moved', async ({ page }) => {
  await start(page, 'edited');
  await choose(page, 'drawn-tool', 'Draw a region');
  await click(page, [
    [50, 50],
    [1150, 50],
    [1150, 1150],
  ]);
  await choose(page, 'drawn-tool', 'Move corners');
  const box = (await page.getByTestId('spatial-canvas').boundingBox())!;
  const { target, zoom } = await page.evaluate(() => window.__tessellum!.spatial().camera!);
  const at = (x: number, y: number) =>
    [
      box.x + box.width / 2 + (x - target[0]) * 2 ** zoom,
      box.y + box.height / 2 + (y - target[1]) * 2 ** zoom,
    ] as const;
  await page.mouse.move(...at(1150, 1150));
  await page.waitForTimeout(300);
  await page.mouse.down();
  await page.mouse.move(...at(1300, 1300), { steps: 5 });
  await page.mouse.move(...at(1500, 1500), { steps: 5 });
  await page.mouse.up();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export GeoJSON' }).click(),
  ]);
  const saved = JSON.parse(readFileSync(await download.path(), 'utf8'));
  const ring = saved.features[0].geometry.coordinates[0] as [number, number][];
  expect(ring).toHaveLength(4);
  expect(ring[2]![0]).toBeCloseTo(1500, -2);
  expect(ring[2]![1]).toBeCloseTo(1500, -2);
  expect(ring[0]).toEqual(ring[3]);
});
