/**
 * Speed targets S1 (open to first frame, <= 10 s), S2 (frames per second
 * while panning, >= 30) and S3 (choosing a gene to the frame drawn with its
 * colours, p95 < 1 s). Run only with BENCH=1, usually on the large store:
 *
 *   BENCH=1 TESSELLUM_DATASET=../benchmarks/fixtures/large.tessellum.zarr \
 *     npx playwright test bench.spec.ts
 *
 * Rows are appended to benchmarks/reports/<date>.json, as benchmarks/run.py does.
 */
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { expect, test } from './test';

import { TOKEN } from '../playwright.config';
import { serve } from './serve';

const PAN_SECONDS = 5;
// S1 to S3 are set for 1 million cells; above that, 30 s and 20 fps are
// enough. Larger datasets are not part of the measured range.
const targetsFor = (cells: number) =>
  cells > 1_000_000
    ? { firstView: 30, fps: 20, recolour: null }
    : { firstView: 10, fps: 30, recolour: 1 };
const S3_GENES = 20;
const REPORTS = path.resolve(import.meta.dirname, '../../benchmarks/reports');
const dataset = process.env.TESSELLUM_DATASET ?? '../benchmarks/fixtures/small.h5ad';

function appendRow(row: Record<string, unknown>) {
  mkdirSync(REPORTS, { recursive: true });
  const file = path.join(REPORTS, `${new Date().toISOString().slice(0, 10)}.json`);
  const report = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { rows: [] };
  let commit = '';
  try {
    commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
  } catch {
    // not a git checkout
  }
  report.rows.push({
    ...row,
    status: 'measured',
    size: path.basename(dataset),
    fixture: dataset.replace(/^\.\.\//, ''),
    timestamp: new Date().toISOString().replace(/\.\d+Z$/, '+00:00'),
    commit,
    machine: {
      platform: `${os.platform()}-${os.release()}-${os.arch()}`,
      processor: os.arch(),
      cpus: os.cpus().length,
      memory_gib: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
      browser: 'chromium (Playwright)',
    },
  });
  writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
}

test('S1 first view and S2 pan frame rate', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.view().firstFrameAt != null, null, {
    timeout: 60_000,
  });
  const firstView = await page.evaluate(() => window.__tessellum!.view().firstFrameAt! / 1000);
  const cells = await page.evaluate(() => window.__tessellum!.view().coords!.length / 2);
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  });

  const box = (await page.getByTestId('embedding-canvas').boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  const before = await page.evaluate(() => window.__tessellum!.frames());
  const start = Date.now();
  let step = 0;
  while (Date.now() - start < PAN_SECONDS * 1000) {
    const angle = step++ / 20;
    await page.mouse.move(cx + 80 * Math.cos(angle), cy + 80 * Math.sin(angle));
  }
  const elapsed = (Date.now() - start) / 1000;
  const frames = (await page.evaluate(() => window.__tessellum!.frames())) - before;
  await page.mouse.up();
  const fps = frames / elapsed;
  const targets = targetsFor(cells);

  const scope = `${cells.toLocaleString('en')} cells; ${renderer}`;
  appendRow({
    target: 'S1',
    metric: 'first_view',
    value: firstView,
    unit: 's',
    threshold: targets.firstView,
    better: 'lower',
    met: firstView <= targets.firstView,
    scope: `navigation to first drawn frame; ${scope}`,
  });
  appendRow({
    target: 'S2',
    metric: 'pan_fps',
    value: fps,
    unit: 'fps',
    threshold: targets.fps,
    better: 'higher',
    met: fps >= targets.fps,
    scope: `frames drawn during a scripted ${PAN_SECONDS} s pan; ${scope}`,
  });
  console.log(`S1 ${firstView.toFixed(2)} s, S2 ${fps.toFixed(1)} fps, ${scope}`);
  expect(frames).toBeGreaterThan(0);
});

test('S3 gene choice to drawn frame', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.view().firstFrameAt != null, null, {
    timeout: 60_000,
  });
  const cells = await page.evaluate(() => window.__tessellum!.view().coords!.length / 2);
  // Genes spread through the matrix, each read once, so no cache helps.
  const genes: string[] = [];
  for (let k = 0; genes.length < S3_GENES; k++) {
    const response = await page.request.get(`/api/genes?query=${k}5`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    const found = (await response.json()).genes.map((g: { name: string }) => g.name);
    const fresh = found.find((name: string) => !genes.includes(name));
    if (fresh) genes.push(fresh);
  }
  const times: number[] = [];
  for (const gene of genes) {
    times.push(
      await page.evaluate(async (name) => {
        const hook = window.__tessellum!;
        // An idle deck.gl canvas draws nothing, so the next frame is the new one.
        const before = hook.frames();
        const start = performance.now();
        await hook.view().setGene(name);
        await new Promise<void>((resolve) => {
          const tick = () => (hook.frames() > before ? resolve() : requestAnimationFrame(tick));
          tick();
        });
        return (performance.now() - start) / 1000;
      }, gene),
    );
  }
  const sorted = [...times].sort((a, b) => a - b);
  const p95 = sorted[Math.ceil(0.95 * sorted.length) - 1]!;
  appendRow({
    target: 'S3',
    metric: 'recolour_p95',
    value: p95,
    unit: 's',
    threshold: targetsFor(cells).recolour,
    better: 'lower',
    met: cells > 1_000_000 ? null : p95 < 1,
    scope: `p95 of ${genes.length} genes, choice to drawn frame in the browser; ${cells.toLocaleString('en')} cells`,
  });
  console.log(`S3 p95 ${p95.toFixed(3)} s; each: ${times.map((t) => t.toFixed(3)).join(', ')}`);
  expect(times.length).toBe(S3_GENES);
});

test('selecting every cell, request to highlighted frame', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.view().firstFrameAt != null, null, {
    timeout: 60_000,
  });
  const cells = await page.evaluate(() => window.__tessellum!.view().coords!.length / 2);
  const times: number[] = [];
  for (let run = 0; run < 5; run++) {
    times.push(
      await page.evaluate(async () => {
        const hook = window.__tessellum!;
        const view = hook.view();
        let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
        const coords = view.coords!;
        for (let i = 0; i < coords.length; i += 2) {
          x0 = Math.min(x0, coords[i]!);
          x1 = Math.max(x1, coords[i]!);
          y0 = Math.min(y0, coords[i + 1]!);
          y1 = Math.max(y1, coords[i + 1]!);
        }
        hook.selection().clear();
        await new Promise((r) => setTimeout(r, 500));
        const before = hook.frames();
        const start = performance.now();
        const box: [number, number][] = [
          [x0 - 1, y0 - 1],
          [x1 + 1, y0 - 1],
          [x1 + 1, y1 + 1],
          [x0 - 1, y1 + 1],
        ];
        await hook.selection().select('embedding', view.embedding!, box, 'new');
        // Wait for the highlight to be computed and drawn.
        await new Promise<void>((resolve) => {
          const tick = () =>
            hook.view().selected !== null && hook.frames() > before
              ? resolve()
              : requestAnimationFrame(tick);
          tick();
        });
        return (performance.now() - start) / 1000;
      }),
    );
  }
  const worst = Math.max(...times);
  appendRow({
    target: 'P1-10',
    metric: 'select_all_max',
    value: worst,
    unit: 's',
    threshold: 1,
    better: 'lower',
    met: worst <= 1,
    scope: `slowest of 5 selections of every cell, request to highlighted frame; ${cells.toLocaleString('en')} cells`,
  });
  console.log(`selection: ${times.map((t) => t.toFixed(3)).join(', ')} s`);
  const count = await page.evaluate(() => window.__tessellum!.selection().cells!.length);
  expect(count).toBe(cells);
});

test('S2 while the range of four full-screen channels changes', async ({ page }) => {
  test.setTimeout(600_000);
  const folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-bench-'));
  const store = path.join(folder, 'stains.tessellum.zarr');
  const settings = path.join(folder, 'settings.json');
  writeFileSync(settings, '{"stains": {}, "decimals": {}}');
  const size = ['3000', '4000', '1000000']; // height, width, cells
  execFileSync('uv', ['run', 'python', 'e2e/channels.py', store, settings, folder, ...size]);
  const server = await serve(store, 8838);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${server.url}/?token=${TOKEN}`);
    await page.waitForFunction(() => window.__tessellum?.spatial().firstFrameAt != null);
    await page.getByRole('button', { name: 'Maximise the spatial view' }).click();
    const channels = ['DAPI', 'Boundary', 'Interior RNA', 'Interior protein'];
    await page.evaluate(async (names) => {
      const hook = window.__tessellum!;
      await hook.spatial().setImage('stains');
      for (const name of names) hook.channels().setChannel('stains', name, { visible: true });
      // One pixel of the image to one of the screen: the most tiles.
      const { target } = hook.spatial().camera!;
      hook.spatial().setCamera({ target, zoom: -1 });
    }, channels);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);
    const found = await page.evaluate(
      async ({ names, seconds }) => {
        const hook = window.__tessellum!;
        const gaps: number[] = [];
        const start = performance.now();
        let last = start;
        while (last - start < seconds * 1000) {
          const low = 100 * (gaps.length % 100);
          for (const name of names)
            hook.channels().setChannel('stains', name, { range: [low, 50_000] });
          await new Promise(requestAnimationFrame);
          const gl = document.querySelector<HTMLCanvasElement>(
            '[data-testid=spatial-canvas] canvas',
          )!;
          // Reading a pixel waits until the graphics card is done.
          gl.getContext('webgl2')!.readPixels(0, 0, 1, 1, 6408, 5121, new Uint8Array(4));
          const now = performance.now();
          gaps.push(now - last);
          last = now;
        }
        const sorted = [...gaps].sort((a, b) => a - b);
        const { width, height } = document
          .querySelector('[data-testid=spatial-canvas]')!
          .getBoundingClientRect();
        return {
          fps: (1000 * gaps.length) / (last - start),
          p95: sorted[Math.floor(0.95 * sorted.length)]!,
          size: `${Math.round(width)} x ${Math.round(height)}`,
        };
      },
      { names: channels, seconds: PAN_SECONDS },
    );
    appendRow({
      target: 'S2',
      metric: 'channel_range_fps',
      value: found.fps,
      unit: 'fps',
      threshold: 30,
      better: 'higher',
      met: found.fps >= 30,
      scope: `the range of 4 channels changed every frame for ${PAN_SECONDS} s, ${found.size}, 1 million cells`,
    });
    console.log(
      `channels: ${found.fps.toFixed(1)} fps, 95% of frames within ${found.p95.toFixed(1)} ms, ${found.size}`,
    );
    expect(found.fps).toBeGreaterThan(0);
  } finally {
    server.stop();
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
});
