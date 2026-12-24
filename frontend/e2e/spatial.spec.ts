import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { expect, test, type Page } from './test';

import { formatValue } from '../src/lib/continuous';
import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';

const AUTH = { Authorization: `Bearer ${TOKEN}` };
const FIXTURES = '../benchmarks/fixtures';

/** Open the app at `base` and wait until the spatial view has drawn. */
async function open(page: Page, base = '') {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${base}/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.spatial().firstFrameAt != null);
}

/** Screen position within the spatial canvas of stored point `point`. */
async function spatialPosition(page: Page, point: number) {
  return page.evaluate((j) => {
    const spatial = window.__tessellum!.spatial();
    const canvas = document.querySelector('[data-testid="spatial-canvas"]')!;
    const { width, height } = canvas.getBoundingClientRect();
    const scale = 2 ** spatial.camera!.zoom;
    // Tissue convention: y points down the screen.
    return {
      x: width / 2 + (spatial.coords![2 * j]! - spatial.camera!.target[0]) * scale,
      y: height / 2 + (spatial.coords![2 * j + 1]! - spatial.camera!.target[1]) * scale,
    };
  }, point);
}

async function hoverSpatial(page: Page, point: number) {
  const box = (await page.getByTestId('spatial-canvas').boundingBox())!;
  const { x, y } = await spatialPosition(page, point);
  await page.mouse.move(box.x + x, box.y + y);
  const tooltip = page.getByTestId('spatial-canvas').getByRole('status');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).not.toContainText('…');
  return tooltip;
}

test.describe('small fixture', () => {
  test('each spatial point has its cell’s colour in the embedding view', async ({ page }) => {
    await open(page);
    const mismatches = await page.evaluate(() => {
      const view = window.__tessellum!.view();
      const spatial = window.__tessellum!.spatial();
      const n = view.coords!.length / 2;
      const rank = new Uint32Array(n);
      for (let k = 0; k < n; k++) rank[view.order ? view.order[k]! : k] = k;
      const pointOf = new Map<number, number>();
      spatial.indices!.forEach((cell, j) => pointOf.set(cell, j));
      let bad = 0;
      spatial.cells!.forEach((cell, k) => {
        const r = rank[cell]!;
        for (let c = 0; c < 4; c++) {
          if (spatial.colours![4 * k + c] !== view.colours![4 * r + c]) bad++;
        }
        const j = pointOf.get(cell)!;
        if (spatial.positions![2 * k] !== spatial.coords![2 * j]) bad++;
      });
      return { bad, drawn: spatial.cells!.length, stored: spatial.indices!.length };
    });
    expect(mismatches).toEqual({ bad: 0, drawn: mismatches.stored, stored: mismatches.stored });
  });

  test('hovering a spot shows the embedding view’s value for that cell', async ({ page }) => {
    await open(page);
    await page.evaluate(() => window.__tessellum!.view().setGene('GENE0247'));
    await page.waitForFunction(() => {
      const spatial = window.__tessellum!.spatial();
      const view = window.__tessellum!.view();
      return view.order !== null && spatial.cells !== null && spatial.colours !== null;
    });
    const tooltip = await hoverSpatial(page, 100);
    const index = Number((await tooltip.innerText()).match(/cell (\d+)/)![1]);
    const response = await page.request.get('/api/expression/GENE0247', { headers: AUTH });
    const body = await response.body();
    const api = new Float32Array(
      body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
    );
    const inView = await page.evaluate((i) => window.__tessellum!.view().values![i]!, index);
    expect(inView).toBe(api[index]);
    await expect(tooltip).toContainText(`GENE0247: ${formatValue(api[index]!)}`);
  });

  test('another sample loads its own points', async ({ page }) => {
    await open(page);
    await page.getByRole('combobox', { name: 'Sample' }).click();
    await page.getByRole('option', { name: 's3' }).click();
    await page.waitForFunction(() => window.__tessellum!.spatial().sample === 's3');
    const indices = await page.request.get('/api/spatial/s3/indices', { headers: AUTH });
    const n = Number(indices.headers()['x-shape']);
    await page.waitForFunction((m) => window.__tessellum!.spatial().cells?.length === m, n);
  });

  test('either view can fill the views area', async ({ page }) => {
    await open(page);
    const embedding = page.getByRole('region', { name: 'Embedding view' });
    const spatial = page.getByRole('region', { name: 'Spatial view' });
    await page.getByRole('button', { name: 'Maximise the spatial view' }).click();
    await expect(embedding).toBeHidden();
    await page.getByRole('button', { name: 'Show both views' }).click();
    await expect(embedding).toBeVisible();
    await page.getByRole('button', { name: 'Maximise the embedding view' }).click();
    await expect(spatial).toBeHidden();
  });
});

test.describe('orientation', () => {
  let server: Server;
  test.beforeAll(async () => {
    server = await serve(`${FIXTURES}/l_shape.h5ad`, 8811);
  });
  test.afterAll(() => server.stop());

  test('the spot with the largest y is drawn below the one with the smallest', async ({ page }) => {
    await open(page, server.url);
    const names = await page.evaluate(async () => {
      const spatial = window.__tessellum!.spatial();
      const ys = [...spatial.indices!].map((_, j) => spatial.coords![2 * j + 1]!);
      return {
        low: ys.indexOf(Math.min(...ys)),
        high: ys.indexOf(Math.max(...ys)),
      };
    });
    // Hover where y-down drawing puts each spot; the tooltip must name it.
    const fixture = await (
      await page.request.get(`${server.url}/api/cells/0`, { headers: AUTH })
    ).json();
    expect(fixture.name).toMatch(/^L\d+$/);
    const nameOf = async (point: number) => {
      const tooltip = await hoverSpatial(page, point);
      return (await tooltip.locator('.tooltip-name').innerText()).trim();
    };
    expect(await nameOf(names.low)).toBe('L00');
    expect(['L09', 'L10', 'L11', 'L12']).toContain(await nameOf(names.high));
    const low = await spatialPosition(page, names.low);
    const high = await spatialPosition(page, names.high);
    expect(high.y).toBeGreaterThan(low.y);
    await page.mouse.move(0, 0);
    await expect(page.getByTestId('spatial-canvas')).toHaveScreenshot('spatial-l-shape.png', {
      maxDiffPixelRatio: 0.01,
    });
  });
});

const KINDS = [
  { name: 'spots', port: 8812, units: 'µm' },
  { name: 'bins', port: 8813, units: 'µm' },
  { name: 'cells', port: 8814, units: 'units' },
] as const;

for (const { name, port, units } of KINDS) {
  test.describe(`${name} fixture`, () => {
    let server: Server;
    test.beforeAll(async () => {
      server = await serve(`${FIXTURES}/${name}.h5ad`, port);
    });
    test.afterAll(() => server.stop());

    test(`draws ${name} with a scale bar in ${units}`, async ({ page }) => {
      await open(page, server.url);
      await expect(page.getByRole('heading', { name: `Spatial (${name})` })).toBeVisible();
      await expect(page.getByTestId('scale-bar')).toContainText(units);
      const info = await page.evaluate(() => window.__tessellum!.spatial().info!);
      const api = await (
        await page.request.get(`${server.url}/api/spatial/s1/info`, { headers: AUTH })
      ).json();
      expect(info).toEqual(api);
    });
  });
}

test.describe('without an embedding', () => {
  let server: Server;
  let folder: string;
  test.beforeAll(async () => {
    folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-spatial-'));
    const file = path.join(folder, 'spots.h5ad');
    const script = path.join(folder, 'strip.py');
    writeFileSync(
      script,
      [
        'import sys, anndata',
        'data = anndata.read_h5ad(sys.argv[1])',
        "del data.obsm['X_umap'], data.obsm['X_pca']",
        'data.write_h5ad(sys.argv[2])',
      ].join('\n'),
    );
    execFileSync('uv', ['run', 'python', script, `${FIXTURES}/spots.h5ad`, file]);
    server = await serve(file, 8815);
  });
  test.afterAll(() => {
    server?.stop();
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test('the spatial view draws, recolours and selects', async ({ page }) => {
    await open(page, server.url);
    await expect(page.getByText('This dataset has no embeddings.')).toBeVisible();
    await page.evaluate(() => window.__tessellum!.view().setGene('MT-CO1'));
    await page.waitForFunction(() => window.__tessellum!.spatial().cells !== null);
    // Every point drawn, in ascending value: high values on top.
    const drawn = await page.evaluate(() => {
      const { cells, indices } = window.__tessellum!.spatial();
      const { values, shownRange } = window.__tessellum!.view();
      const shown = [...cells!].map((c) => Math.min(values![c]!, shownRange!.max));
      return { shown, points: indices!.length };
    });
    expect(drawn.shown).toHaveLength(drawn.points);
    expect(drawn.shown.at(-1)).toBe(Math.max(...drawn.shown));

    const everywhere: [number, number][] = [
      [-1e5, -1e5],
      [1e5, -1e5],
      [1e5, 1e5],
      [-1e5, 1e5],
    ];
    const selected = await page.evaluate(async (box) => {
      await window.__tessellum!.selection().select('spatial', 's1', box, 'new');
      return window.__tessellum!.selection().cells!.length;
    }, everywhere);
    expect(selected).toBe(drawn.points);
  });
});
