import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';
// Not from './test', which hides sessions.
import { expect, type Download, type FileChooser, type Page } from '@playwright/test';

import { MARGIN, TITLE_HEIGHT } from '../src/lib/figure';
import { TOKEN } from '../playwright.config';
import { test } from './policy';
import { serve, type Server } from './serve';
import { command, openTab } from './window';

// The spots fixture has a tissue image; the tests share a server, in order.
test.describe.configure({ mode: 'serial' });
let folder: string;
let dataset: string;
let server: Server;

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-session-'));
  dataset = path.join(folder, 'spots.h5ad');
  copyFileSync('../benchmarks/fixtures/spots.h5ad', dataset);
  server = await serve(dataset, 8806, mkdtempSync(path.join(folder, 'data-')));
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(
    () =>
      window.__tessellum?.view().firstFrameAt != null &&
      window.__tessellum.spatial().firstFrameAt != null &&
      window.__tessellum.session().status !== 'checking',
  );
}

/** Everything a session should bring back. */
const state = (page: Page) =>
  page.evaluate(() => {
    const { view, spatial, selection } = window.__tessellum!;
    const v = view();
    const s = spatial();
    return {
      embedding: [v.embedding, v.camera],
      colouring: [v.colourBy, v.colourMap, v.range, v.shownRange, v.zerosGrey, v.hidden],
      drawn: [v.pointSize, v.opacity],
      spatial: [s.sample, s.camera, s.showImage, s.imageOpacity],
      selection: [...(selection().cells ?? [])],
      sets: selection().sets.map((x) => [x.name, [...x.cells]]),
    };
  });

/** Change everything a session holds, away from the defaults. */
async function work(page: Page) {
  await page.evaluate(async () => {
    const { view, spatial, selection } = window.__tessellum!;
    const xs = view().coords!.filter((_, i) => i % 2 === 0);
    const middle = xs.toSorted()[xs.length >> 1]!;
    const left: [number, number][] = [
      [-1e4, -1e4],
      [middle, -1e4],
      [middle, 1e4],
      [-1e4, 1e4],
    ];
    await selection().select('embedding', 'X_umap', left, 'new');
    selection().saveSet('left, half');
    await selection().select('embedding', 'X_umap', left.slice(0, 3), 'new');
    selection().saveSet('corner');
    await spatial().setSample(window.__tessellum!.dataset().info!.samples.at(-1)!);
    view().setPointSize(4);
    view().setOpacity(0.6);
    view().setCamera({ target: [1.5, -2, 0], zoom: 4.25 });
    spatial().setCamera({ target: [900, 700, 0], zoom: -0.5 });
    spatial().setImageOpacity(0.4);
  });
}

async function openSession(page: Page, file: Parameters<FileChooser['setFiles']>[0]) {
  const choosing = page.waitForEvent('filechooser');
  await command(page, 'File', 'Open session…');
  await (await choosing).setFiles(file);
}

async function saveDownload(download: Download) {
  const file = path.join(folder, 'data-downloads', download.suggestedFilename());
  await download.saveAs(file);
  return file;
}

async function exportFigure(page: Page, view: string, format: string) {
  await page.getByRole('button', { name: `Export the ${view} view` }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: format }).click();
  return saveDownload(await downloading);
}

/** Decode a PNG, and read the pixel at each point. */
const pixels = (page: Page, png: Buffer, points: [number, number][]) =>
  page.evaluate(
    async ({ base64, points }) => {
      const blob = new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]);
      const bitmap = await createImageBitmap(blob);
      const { width, height } = bitmap;
      const ctx = new OffscreenCanvas(width, height).getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, width, height);
      const at = ([x, y]: [number, number]) => 4 * (Math.round(y) * width + Math.round(x));
      return { width, height, colours: points.map((p) => [...data.slice(at(p), at(p) + 3)]) };
    },
    { base64: png.toString('base64'), points },
  );

test('a session autosaves, is offered at the next launch, and restores', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('dialog')).toBeHidden(); // nothing saved yet
  await work(page);
  await page.evaluate(() => window.__tessellum!.view().toggleCategory(1));
  const before = await state(page);
  await expect(page.getByTestId('session-saved')).toContainText('Session saved', {
    timeout: 15_000,
  });

  await open(page);
  const prompt = page.getByRole('dialog', { name: 'Restore your last session?' });
  await expect(prompt).toContainText('2 saved selection sets');
  // The dialog fades in; contrast is measured after that.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  await expect(page.locator('.cds--modal.is-visible')).toHaveCSS('opacity', '1');
  const { violations } = await new AxeBuilder({ page }).include('[role=dialog]').analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  expect(await state(page)).not.toEqual(before);
  await prompt.getByRole('button', { name: 'Restore' }).click();
  await page.waitForFunction(() => window.__tessellum!.session().status === 'on');
  expect(await state(page)).toEqual(before);
  expect(before.colouring.at(-1)).toContain(true);
});

test('a session file opens in a fresh session, with gene colouring', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Start fresh' }).click();
  await work(page);
  await page.evaluate(async () => {
    const view = window.__tessellum!.view();
    await view.setGene('MT-CO1');
    view.setColourMap('magma');
    view.setZerosGrey(false);
    view.setRange({ min: 0.5, max: 3 });
  });
  await page.waitForFunction(() => window.__tessellum!.view().shownRange?.max === 3);
  const before = await state(page);
  const downloading = page.waitForEvent('download');
  await command(page, 'File', 'Download session');
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('spots.h5ad.session.json');
  const file = await saveDownload(download);

  await open(page);
  await page.getByRole('button', { name: 'Start fresh' }).click();
  await openSession(page, file);
  await page.waitForFunction(() => window.__tessellum!.selection().sets.length === 2);
  await page.waitForFunction(() => window.__tessellum!.session().status === 'on');
  expect(await state(page)).toEqual(before);

  // Another dataset's session is refused, with both checksums, and changes nothing.
  const text = readFileSync(file, 'utf8');
  const checksum = (JSON.parse(text) as { dataset_checksum: string }).dataset_checksum;
  const other = text.replace(checksum, 'b'.repeat(64));
  await openSession(page, {
    name: 'x.json',
    mimeType: 'application/json',
    buffer: Buffer.from(other),
  });
  const error = page.locator('.session-error');
  await expect(error).toContainText('b'.repeat(64));
  await expect(error).toContainText(checksum);
  expect(await state(page)).toEqual(before);
  await openSession(page, {
    name: 'x.json',
    mimeType: 'application/json',
    buffer: Buffer.from('no'),
  });
  await expect(error).toContainText('x.json is not a session file');
});

test('exports match the backend and leave the source unchanged', async ({ page }) => {
  const digest = sha256(dataset);
  await open(page);
  await page.getByRole('button', { name: 'Restore' }).click();
  await page.waitForFunction(() => window.__tessellum!.selection().sets.length === 2);

  await openTab(page, 'Cell sets');
  let downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download left, half as CSV' }).click();
  const ids = readFileSync(await saveDownload(await downloading), 'utf8')
    .trimEnd()
    .split('\n');
  const cells = await page.evaluate(() => [...window.__tessellum!.selection().sets[0]!.cells]);
  const names = await Promise.all(
    cells.map(async (cell) => {
      const response = await page.request.get(`${server.url}/api/cells/${cell}`, {
        headers: { Authorization: `Bearer ${TOKEN}` },
      });
      return ((await response.json()) as { name: string }).name;
    }),
  );
  expect(ids).toEqual(['cell_id', ...names]);

  downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download all sets (CSV)' }).click();
  const table = readFileSync(await saveDownload(await downloading), 'utf8')
    .trimEnd()
    .split('\n');
  expect(table[0]).toBe('cell_id,"left, half",corner');
  const inLeft = table.slice(1).filter((row) => row.split(',')[1] === 'TRUE');
  expect(inLeft.map((row) => row.split(',')[0])).toEqual(names);

  for (const view of ['embedding', 'spatial']) {
    for (const format of ['PNG, 1×', 'PNG, 2×', 'PNG, 4×', 'SVG']) {
      await exportFigure(page, view, format);
    }
  }

  expect(sha256(dataset)).toBe(digest);
  expect(readdirSync(folder).filter((name) => !name.startsWith('data-'))).toEqual(['spots.h5ad']);
});

test('an exported figure shows each spot where it is, in its colour', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Start fresh' }).click();
  await page.evaluate(() => window.__tessellum!.view().setOpacity(1));
  await page.waitForFunction(() => window.__tessellum!.spatial().colours?.[3] === 255);
  const box = (await page.getByTestId('spatial-canvas').boundingBox())!;
  // Every spot's place in the view, in CSS pixels, y pointing down, and its colour.
  const spots = await page.evaluate(({ width, height }) => {
    const { positions, colours, camera } = window.__tessellum!.spatial();
    const k = 2 ** camera!.zoom;
    return Array.from({ length: positions!.length / 2 }, (_, i) => ({
      x: width / 2 + (positions![2 * i]! - camera!.target[0]) * k,
      y: height / 2 + (positions![2 * i + 1]! - camera!.target[1]) * k,
      rgb: [...colours!.slice(4 * i, 4 * i + 3)],
    }));
  }, box);
  expect(spots.length).toBeGreaterThan(100);

  let base = { width: 0, height: 0 };
  for (const scale of [1, 4]) {
    const png = readFileSync(await exportFigure(page, 'spatial', `PNG, ${scale}×`));
    const points = spots.map(({ x, y }): [number, number] => [
      (MARGIN + x) * scale,
      (TITLE_HEIGHT + y) * scale,
    ]);
    const { width, height, colours } = await pixels(page, png, points);
    if (scale === 1) base = { width, height };
    expect([width, height]).toEqual([base.width * scale, base.height * scale]);
    expect(colours).toEqual(spots.map((s) => s.rgb));
  }

  // In one colour, and hidden.
  for (const style of ['neutral', 'hidden'] as const) {
    await page.evaluate((to) => window.__tessellum!.spatial().setCellStyle(to), style);
    const png = readFileSync(await exportFigure(page, 'spatial', 'PNG, 1×'));
    const points = spots.map(({ x, y }): [number, number] => [MARGIN + x, TITLE_HEIGHT + y]);
    const { colours } = await pixels(page, png, points);
    const grey = colours.filter((rgb) => rgb.every((part) => part === 141));
    expect(grey).toHaveLength(style === 'neutral' ? spots.length : 0);
    const svg = readFileSync(await exportFigure(page, 'spatial', 'SVG'), 'utf8');
    const text = { neutral: `cells, in one colour (${spots.length})`, hidden: 'Cells are hidden' };
    expect(svg).toContain(`>${text[style]}</text>`);
    expect(svg).toContain('>Image: hires</text>');
  }
  await page.evaluate(() => window.__tessellum!.spatial().setCellStyle('colour'));

  const svg = readFileSync(await exportFigure(page, 'spatial', 'SVG'), 'utf8');
  expect(svg.match(/<image /g)).toHaveLength(1);
  expect(svg).toContain('spots.h5ad: sample s1</text>');
  expect(svg).toContain('µm</text>');
  // The legend counts the sample's cells, not the dataset's.
  const labels = await page.evaluate(() => {
    const { categories, codes } = window.__tessellum!.view();
    const drawn = [...window.__tessellum!.spatial().indices!].map((cell) => codes![cell]);
    return categories.map((c, code) => `${c} (${drawn.filter((d) => d === code).length})`);
  });
  for (const label of labels) expect(svg).toContain(`>${label}</text>`);
  await expect(page.locator('.session-error')).toBeHidden();
});
