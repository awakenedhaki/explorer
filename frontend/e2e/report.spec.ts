import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import type { RunState } from '../src/api/client';
import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test } from './test';

/** The whole workflow, in order. */
const STEPS: [string, Record<string, unknown>][] = [
  [
    'sample_metadata',
    { samples: { file: 'donors.csv', key: 'id', dataset_key: 'sample', name_columns: [] } },
  ],
  [
    'regions',
    {
      drawn: [
        {
          id: 'left <b>',
          sample: 's1',
          // prettier-ignore
          polygon: [[[-1e6, -1e6], [500, -1e6], [500, 1e6], [-1e6, 1e6], [-1e6, -1e6]]],
        },
      ],
    },
  ],
  ['qc', { sample_column: 'sample' }],
  ['normalise', { method: 'pearson_residuals' }],
  ['features', { n_top_genes: 300 }],
  ['pca', { n_comps: 15 }],
  ['neighbours', { n_pcs: 10 }],
  ['umap_a', {}],
  ['umap_b', { min_dist: 0.1, start: 'pca' }],
  ['clustering', { resolutions: [0.5, 1], sample_column: 'sample' }],
  ['markers', { group_column: 'leiden_r0.5' }],
  ['labels_manual', { groups: { column: 'leiden_r0.5', labels: { '0': 'T cells', '1': 'B' } } }],
  [
    'de',
    {
      group_column: 'cell_label',
      sample_column: 'sample',
      condition_column: 'condition',
      reference: 'control',
      test: 'treated',
    },
  ],
];

let folder: string;
let server: Server;
const headers = { Authorization: `Bearer ${TOKEN}` };

async function call<T>(url: string, data?: unknown): Promise<T> {
  const answer = await fetch(`${server.url}/api${url}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!answer.ok) throw new Error(`${url}: ${await answer.text()}`);
  return (await answer.json()) as T;
}

test.beforeAll(async () => {
  test.setTimeout(1_500_000);
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-report-'));
  server = await serve('../benchmarks/fixtures/small.h5ad', 8818, folder);
  await call('/runs', { name: 'all' });
  const text = 'id,donor\ns1,d1\ns2,d2\ns3,d3\ns4,d1\ns5,d2\n';
  await call('/runs/all/tables', { name: 'donors.csv', text });
  for (const [step, params] of STEPS) {
    await call(`/runs/all/steps/${step}`, { params, seed: 3 });
    await expect
      .poll(
        async () => {
          const run = await call<RunState>('/runs/all');
          const state = run.steps.find((s) => s.name === step);
          if (state?.status === 'failed') throw new Error(JSON.stringify(state.job));
          return state?.status;
        },
        { timeout: 600_000 },
      )
      .toBe('done');
  }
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
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await page.locator('#run-picker').click();
  await page.getByRole('option', { name: 'all', exact: true }).click();
}

async function exported(page: Page, item: string) {
  await page.getByRole('button', { name: 'Export run' }).click();
  const waiting = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('menuitem', { name: item }).click();
  const download = await waiting;
  const file = path.join(folder, download.suggestedFilename());
  await download.saveAs(file);
  return file;
}

test('the script is downloaded from the run', async ({ page }) => {
  await open(page);
  const file = await exported(page, 'Python script');
  expect(path.basename(file)).toBe('all.py');
  const text = readFileSync(file, 'utf-8');
  for (const step of ['sample_metadata', 'regions', 'qc', 'umap', 'markers', 'de'])
    expect(text).toContain(`    api.${step}(\n`);
});

test('the report has every diagnostic, flag and note, and needs nothing else', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120_000);
  await open(page);
  const file = await exported(page, 'HTML report');
  expect(path.basename(file)).toBe('all-report.html');
  const html = readFileSync(file, 'utf-8');
  info.annotations.push({ type: 'size', description: `${(html.length / 1e6).toFixed(1)} MB` });
  expect(html).not.toMatch(/<(script|img|link|iframe|canvas|button|input)\b/);
  expect(html).not.toMatch(/url\(|@import|src=/);

  const report = await context.newPage();
  const requests: string[] = [];
  const problems: string[] = [];
  report.on('request', (request) => requests.push(request.url()));
  report.on('console', (message) => problems.push(message.text()));
  await report.goto(pathToFileURL(file).href);
  const run = await call<RunState>('/runs/all');
  for (const { name, flags, status } of run.steps) {
    expect(status, name).toBe('done');
    const section = report.locator(`#${name}`);
    await expect(section.getByTestId('reading-note')).toHaveCount(1);
    await expect(section.locator('.step-report, .match-report')).toHaveCount(1);
    for (const flag of flags) await expect(section).toContainText(flag.message);
  }
  expect(run.steps.flatMap((s) => s.flags).length).toBeGreaterThan(3);
  // A plot for each choice that has to be made on screen.
  await expect(report.locator('#qc .log-histogram')).toHaveCount(18);
  await expect(report.locator('#de .plot')).toHaveCount(4);
  await expect(report.locator('#umap_a .plot path').first()).toBeVisible();
  await expect(report.locator('#regions')).toContainText('left <b>');
  expect(requests).toEqual([pathToFileURL(file).href]);
  expect(problems).toEqual([]);

  const axe = await new AxeBuilder({ page: report }).analyze();
  expect(axe.violations.map((v) => [v.id, v.nodes.map((n) => n.html)])).toEqual([]);
  if (process.env.SHOTS) {
    await report.setViewportSize({ width: 1100, height: 900 });
    for (const { name } of run.steps)
      await report
        .locator(`#${name}`)
        .screenshot({ path: `${process.env.SHOTS}/report-${name}.png` });
    await report.evaluate(() => scrollTo(0, 0));
    await report.screenshot({ path: `${process.env.SHOTS}/report-top.png` });
  }
});

test('each diagnostic has its note in the panel', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /^Quality control/ }).click();
  const step = page
    .locator('.cds--accordion__item')
    .filter({ has: page.getByRole('button', { name: /^Quality control/ }) });
  const note = step.getByTestId('reading-note');
  await expect(note.getByText('What it cannot tell')).toBeHidden();
  await note.getByText('How to read this').press('Enter');
  await expect(note.getByText('What it cannot tell')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include('.workflow-panel').analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  if (process.env.SHOTS) {
    await page.getByRole('button', { name: 'Export run' }).click();
    await page.screenshot({ path: `${process.env.SHOTS}/report-menu.png` });
  }
});
