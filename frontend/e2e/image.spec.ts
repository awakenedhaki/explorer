import { execFileSync, execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';

import { expect, test, type Page } from './test';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';

const SPOTS = '../benchmarks/fixtures/spots.h5ad';
const ZOOM = 0; // 1 screen pixel per micrometre: 2 per image pixel at 2 um per pixel

async function open(page: Page, url: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${url}/?token=${TOKEN}`);
  await page.waitForFunction(() => {
    const spatial = window.__tessellum?.spatial();
    return spatial?.firstFrameAt != null && spatial.image !== null;
  });
  // Hide the points so only the image is drawn.
  await page.evaluate(() => window.__tessellum!.view().setOpacity(0));
}

/**
 * Screenshot the spatial canvas zoomed in on a sample, and measure how far
 * each spot's projected centre is from the centre of its bright dot.
 *
 * @returns The largest error, in image pixels, and how many spots were seen.
 */
async function alignment(page: Page, sample: string) {
  await page.evaluate(async (s) => {
    const spatial = window.__tessellum!.spatial();
    if (spatial.sample !== s) await spatial.setSample(s);
  }, sample);
  await page.waitForFunction((s) => window.__tessellum!.spatial().sample === s, sample);
  const centre = await page.evaluate((zoom) => {
    const spatial = window.__tessellum!.spatial();
    const c = spatial.coords!;
    const target: [number, number, number] = [c[0]! + 150, c[1]! + 150, 0];
    spatial.setCamera({ target, zoom });
    return target;
  }, ZOOM);
  await page.waitForTimeout(1500); // let the level-0 tiles arrive
  const canvas = page.getByTestId('spatial-canvas');
  const box = (await canvas.boundingBox())!;
  const png = (await canvas.screenshot()).toString('base64');
  return page.evaluate(
    async ({ png, centre, zoom, width, height }) => {
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))]),
      );
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      const ratio = bitmap.width / width; // device pixels per CSS pixel
      const scale = 2 ** zoom;
      const perImagePixel = 2 * scale; // the image has 2 um per pixel
      const coords = window.__tessellum!.spatial().coords!;
      let worst = 0;
      let seen = 0;
      for (let j = 0; j < coords.length / 2; j++) {
        // y points down in the spatial view.
        const sx = width / 2 + (coords[2 * j]! - centre[0]) * scale;
        const sy = height / 2 + (coords[2 * j + 1]! - centre[1]) * scale;
        if (sx < 20 || sy < 20 || sx > width - 20 || sy > height - 20) continue;
        let sum = 0;
        let mx = 0;
        let my = 0;
        for (let dy = -8; dy <= 8; dy++) {
          for (let dx = -8; dx <= 8; dx++) {
            const px = Math.round((sx + dx) * ratio);
            const py = Math.round((sy + dy) * ratio);
            const k = 4 * (py * bitmap.width + px);
            const bright = (data[k]! + data[k + 1]! + data[k + 2]!) / 3;
            if (bright > 200) {
              sum += 1;
              mx += px / ratio;
              my += py / ratio;
            }
          }
        }
        if (sum === 0) return { worst: Infinity, seen, missing: j };
        const error = Math.hypot(mx / sum - sx, my / sum - sy) / perImagePixel;
        worst = Math.max(worst, error);
        seen++;
      }
      return { worst, seen, missing: -1 };
    },
    { png, centre, zoom: ZOOM, width: box.width, height: box.height },
  );
}

test.describe('tissue image', () => {
  let server: Server;
  test.beforeAll(async () => {
    server = await serve(SPOTS, 8830);
  });
  test.afterAll(() => server.stop());

  for (const sample of ['s1', 's2']) {
    test(`every spot sits within 1 image pixel of its dot, ${sample}`, async ({ page }) => {
      await open(page, server.url);
      const { worst, seen, missing } = await alignment(page, sample);
      console.log(`${sample}: ${seen} spots, worst ${worst.toFixed(2)} image pixels`);
      expect(missing).toBe(-1);
      expect(seen).toBeGreaterThan(20);
      expect(worst).toBeLessThanOrEqual(1);
    });
  }

  test('the image shows in the first, zoomed-out view', async ({ page }) => {
    await open(page, server.url);
    await page.waitForTimeout(1500);
    const zoom = await page.evaluate(() => window.__tessellum!.spatial().camera!.zoom);
    expect(zoom).toBeLessThan(0);
    // The fixture image's background is (60, 40, 70); count it on screen.
    const png = (await page.getByTestId('spatial-canvas').screenshot()).toString('base64');
    const share = await page.evaluate(async (data) => {
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]),
      );
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
      let hits = 0;
      for (let k = 0; k < pixels.length; k += 4) {
        const near =
          Math.abs(pixels[k]! - 60) < 12 &&
          Math.abs(pixels[k + 1]! - 40) < 12 &&
          Math.abs(pixels[k + 2]! - 70) < 12;
        if (near) hits++;
      }
      return hits / (pixels.length / 4);
    }, png);
    expect(share).toBeGreaterThan(0.2);
  });

  test('the image can be hidden and faded', async ({ page }) => {
    await open(page, server.url);
    const hires = page.locator('#right-panel').getByRole('switch', { name: 'hires' });
    await expect(hires).toBeChecked();
    await page.locator('#right-panel').getByText('hires', { exact: true }).click();
    await page.waitForFunction(() => !window.__tessellum!.spatial().showImage);
    await page.locator('#right-panel').getByText('hires', { exact: true }).click();
    await page.waitForFunction(() => window.__tessellum!.spatial().showImage);
    // The opacity slider works from the keyboard.
    await page.getByRole('slider', { name: 'Image opacity' }).focus();
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => window.__tessellum!.channels().opacities.hires! < 1);
  });
});

test('in a grey image, drawn by channel, every spot sits on its dot too', async ({ page }) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-grey-'));
  const file = path.join(folder, 'grey.h5ad');
  const script = path.join(folder, 'grey.py');
  writeFileSync(
    script,
    [
      'import sys, anndata',
      'data = anndata.read_h5ad(sys.argv[1])',
      "for entry in data.uns['spatial'].values():",
      "    images = entry['images']",
      "    images['hires'] = images['hires'].min(axis=2)",
      'data.write_h5ad(sys.argv[2])',
    ].join('\n'),
  );
  execFileSync('uv', ['run', 'python', script, SPOTS, file]);
  const server = await serve(file, 8836);
  try {
    await open(page, server.url);
    for (const sample of ['s1', 's2']) {
      const { worst, seen, missing } = await alignment(page, sample);
      expect(missing).toBe(-1);
      expect(seen).toBeGreaterThan(20);
      expect(worst).toBeLessThanOrEqual(1);
    }
  } finally {
    server.stop();
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
});

test.describe('several images', () => {
  let server: Server;
  let folder: string;
  test.beforeAll(async () => {
    folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-images-'));
    const store = path.join(folder, 'spots.tessellum.zarr');
    const tessellum = process.env.TESSELLUM_CMD ?? 'uv run tessellum';
    execSync(`${tessellum} prepare ${SPOTS} --out ${store}`, { stdio: 'ignore' });
    // Give the first sample the image of the second one too.
    const file = path.join(store, 'manifest.json');
    const manifest = JSON.parse(readFileSync(file, 'utf-8'));
    const [first, second] = manifest.samples;
    first.images.push({ ...second.images[0], source: 'stains' });
    writeFileSync(file, JSON.stringify(manifest));
    server = await serve(store, 8833);
  });
  test.afterAll(() => {
    server.stop();
    rmSync(folder, { recursive: true, force: true });
  });

  test('any of them can be turned on, by keyboard too', async ({ page }) => {
    await open(page, server.url);
    const source = () => page.evaluate(() => window.__tessellum!.spatial().image?.source);
    const camera = () => page.evaluate(() => window.__tessellum!.spatial().camera);
    expect(await source()).toBe('hires');
    const before = await camera();
    const hires = page.locator('#right-panel').getByRole('switch', { name: 'hires' });
    const stains = page.locator('#right-panel').getByRole('switch', { name: 'stains' });
    await expect(hires).toBeChecked();
    const tile = page.waitForRequest((r) => /\/tiles\/.*[?&]name=stains/.test(r.url()));
    await page.locator('#right-panel').getByText('stains', { exact: true }).click();
    expect((await (await tile).response())!.status()).toBe(200);
    await expect.poll(source).toBe('stains');
    expect(await camera()).toEqual(before);
    const { violations } = await new AxeBuilder({ page }).include('.image-controls').analyze();
    expect(violations.map((v) => v.id)).toEqual([]);

    await expect(stains).toBeChecked();
    await expect(hires).not.toBeChecked();
    await hires.focus();
    await page.keyboard.press('Space');
    await expect.poll(source).toBe('hires');
    await expect(stains).not.toBeChecked();

    // Going back before the other has loaded keeps this one.
    await page.evaluate(async () => {
      const { setImage } = window.__tessellum!.spatial();
      await Promise.all([setImage('stains'), setImage('hires')]);
    });
    expect(await source()).toBe('hires');

    // The other sample has one image.
    await page.evaluate(() => window.__tessellum!.spatial().setSample('s2'));
    await expect(stains).toHaveCount(0);
    await expect(hires).toBeChecked();
  });
});

test.describe('prepared store', () => {
  let server: Server;
  let folder: string;
  test.beforeAll(async () => {
    folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-image-'));
    const store = path.join(folder, 'spots.tessellum.zarr');
    const tessellum = process.env.TESSELLUM_CMD ?? 'uv run tessellum';
    execSync(`${tessellum} prepare ${SPOTS} --out ${store}`, { stdio: 'ignore' });
    server = await serve(store, 8831);
  });
  test.afterAll(() => {
    server.stop();
    rmSync(folder, { recursive: true, force: true });
  });

  test('shows its tissue image, aligned', async ({ page }) => {
    await open(page, server.url);
    const { worst, missing, seen } = await alignment(page, 's2');
    console.log(`prepared s2: ${seen} spots, worst ${worst.toFixed(2)} image pixels`);
    expect(missing).toBe(-1);
    expect(worst).toBeLessThanOrEqual(1);
  });
});
