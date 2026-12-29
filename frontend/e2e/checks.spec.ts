import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';
import { checkFits } from './window';

// The tests share an analysis, and run in order.
test.describe.configure({ mode: 'serial' });
let folder: string;
let server: Server;

test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-checks-'));
  server = await serve('../benchmarks/fixtures/small.h5ad', 8868, folder);
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

const row = (page: Page, name: string) =>
  page.locator('#left-panel').getByRole('button', { name: new RegExp(`^${name}`) });
const checks = (page: Page) => page.locator('.step-checks');
const run = (page: Page) =>
  page.locator('.step-head').getByRole('button', { name: /^Run( again)?$/ });
/** Every file the steps wrote. */
const files = () => {
  const steps = path.join(folder, 'runs', 'small', 'checks.analysis.zarr', 'steps');
  return readdirSync(steps, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => path.join(f.parentPath, f.name))
    .sort()
    .map((f) => [f, readFileSync(f).toString('base64')]);
};

async function open(page: Page, first = false) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.view().firstFrameAt != null);
  await page.getByRole('tab', { name: 'Project' }).click();
  if (first) {
    await page.getByLabel('New analysis').fill('checks');
    await page.getByRole('button', { name: 'Create' }).click();
  } else {
    await page.locator('#run-picker').click();
    await page.getByRole('option', { name: 'checks', exact: true }).click();
    await page.getByRole('tab', { name: 'Workflow' }).click();
  }
}

async function finish(page: Page, name: string) {
  await run(page).click();
  await expect(row(page, name)).toContainText('running');
  await expect(row(page, name)).toContainText('done', { timeout: 60_000 });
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
      .analyze();
    const found = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(found, `${name}, ${colorScheme}`).toEqual([]);
    await page.screenshot({ path: `test-results/checks-${name}-${colorScheme}.png` });
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await checkFits(page);
}

test('everything that was looked at is listed, flagged or not', async ({ page }) => {
  await open(page, true);
  await row(page, 'Quality control').click();
  await expect(checks(page)).toHaveCount(0);
  await finish(page, 'Quality control');
  await expect(checks(page).getByRole('heading')).toHaveText('Checks1 to look at');
  await expect(checks(page).locator('li').first()).toContainText('Samples were not told apart');
  const quiet = checks(page).locator('li[data-level=none]');
  await expect(quiet).toHaveCount(3);
  const loss = quiet.filter({ hasText: 'No sample loses more than 30% of its cells' });
  await expect(loss.getByText('The largest share is 3.7%')).toBeHidden();
  await loss.locator('summary').press('Enter');
  await expect(loss.getByText('The largest share is 3.7%')).toBeVisible();
  await picture(page, 'flagged');
});

test('a step that reads unreviewed flags says so, and is not held up', async ({ page }) => {
  await open(page);
  await row(page, 'Normalisation').click();
  const reminder = page.getByTestId('unreviewed');
  await expect(reminder).toContainText('You have not reviewed the flags in Quality control.');
  await expect(run(page)).toBeEnabled();
  await picture(page, 'reminder');
  await finish(page, 'Normalisation');
  await expect(checks(page).getByRole('heading')).toHaveText('ChecksNot flagged');
  await expect(checks(page)).toContainText('This does not show that the result is right.');
  await expect(checks(page).getByRole('button')).toHaveCount(0); // nothing to review

  await reminder.getByRole('button', { name: 'Dismiss' }).click();
  await expect(reminder).toHaveCount(0);
  await row(page, 'Quality control').click();
  await row(page, 'Normalisation').click();
  await expect(reminder).toHaveCount(0);
  // Another step has a reminder of its own, which leads to the flags.
  await row(page, 'Variable genes').click();
  await reminder.getByRole('button', { name: 'Review' }).click();
  await expect(checks(page)).toContainText('Samples were not told apart');
});

test('a review survives opening the dataset again, and changes no result', async ({ page }) => {
  await open(page);
  await row(page, 'Quality control').click();
  const before = files();
  await checks(page).getByRole('button', { name: 'Mark as reviewed' }).click();
  await expect(checks(page).getByText(/^Reviewed /)).toBeVisible();
  await expect(row(page, 'Quality control')).toContainText('1 flag, reviewed');
  await expect(row(page, 'Normalisation')).toContainText('done');
  expect(files()).toEqual(before);
  await picture(page, 'reviewed');

  // As when the app is closed: another engine reads what the first one wrote.
  server.stop();
  server = await serve('../benchmarks/fixtures/small.h5ad', 8869, folder);
  await open(page);
  await expect(row(page, 'Quality control')).toContainText('1 flag, reviewed');
  await expect(row(page, 'Normalisation')).toContainText('done');
  await row(page, 'Normalisation').click();
  await expect(checks(page)).toBeVisible();
  await expect(page.getByTestId('unreviewed')).toHaveCount(0);
});

test('a review can be taken back, and running again clears it', async ({ page }) => {
  await open(page);
  await row(page, 'Quality control').click();
  await checks(page).getByRole('button', { name: 'Take back' }).click();
  const mark = checks(page).getByRole('button', { name: 'Mark as reviewed' });
  await mark.click();
  await expect(row(page, 'Quality control')).toContainText('reviewed');
  await finish(page, 'Quality control');
  await expect(mark).toBeVisible();
  await expect(row(page, 'Quality control')).not.toContainText('reviewed');
  await row(page, 'Normalisation').click();
  await expect(page.getByTestId('unreviewed')).toBeVisible();
});
