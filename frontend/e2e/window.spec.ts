/** The window: menus, tabs and dividers by keyboard alone, its size, and what a session keeps. */
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test } from './test';
import { command, openTab } from './window';

let folder: string;
let server: Server;
test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-window-'));
  const dataset = path.join(folder, 'small.h5ad');
  copyFileSync('../benchmarks/fixtures/small.h5ad', dataset);
  server = await serve(dataset, 8866, path.join(folder, 'data'));
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

async function open(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(
    () =>
      window.__tessellum?.view().firstFrameAt != null &&
      window.__tessellum.spatial().firstFrameAt != null &&
      window.__tessellum.workflow().steps.length > 0 &&
      window.__tessellum.session().status !== 'checking',
  );
}
const layout = (page: Page) => page.evaluate(() => window.__tessellum!.layout());
const menu = (page: Page, name: string) => page.getByRole('menu', { name });
const selectAll = (page: Page) =>
  page.evaluate(() => {
    const square: [number, number][] = [
      [-1e4, -1e4],
      [1e4, -1e4],
      [1e4, 1e4],
      [-1e4, 1e4],
    ];
    return window.__tessellum!.selection().select('embedding', 'X_umap', square, 'new');
  });

test('every menu opens and closes by keyboard', async ({ page }) => {
  await open(page);
  const bar = page.getByRole('menubar', { name: 'Menus' });
  await page.keyboard.press('Tab');
  await expect(bar.getByRole('menuitem', { name: 'File' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  for (const name of ['File', 'Edit', 'View', 'Analyse', 'Cells', 'Script', 'Help']) {
    await expect(menu(page, name)).toBeVisible();
    await expect(page.getByRole('menu')).toHaveCount(1);
    await page.keyboard.press('ArrowRight');
  }
  // Round to the first; back to the last; and Escape gives its button the focus.
  await expect(menu(page, 'File')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(menu(page, 'Help')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(bar.getByRole('menuitem', { name: 'Help' })).toBeFocused();

  // A command, from the keyboard alone.
  await page.keyboard.press('Enter');
  await expect(menu(page, 'Help').getByRole('menuitem')).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toContainText('Clear selection');
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
});

test('a second press closes a menu, and another opens in its place', async ({ page }) => {
  await open(page);
  const bar = page.getByRole('menubar');
  await bar.getByRole('menuitem', { name: 'File' }).click();
  await expect(menu(page, 'File')).toBeVisible();
  await bar.getByRole('menuitem', { name: 'View' }).click();
  await expect(menu(page, 'View')).toBeVisible();
  await expect(menu(page, 'File')).toHaveCount(0);
  await bar.getByRole('menuitem', { name: 'View' }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('tabs and switches work by keyboard', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: 'Project' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByLabel('Memory for each step (GB)')).toBeHidden(); // no analysis yet
  await expect(page.getByRole('button', { name: 'Go to analyses' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('None yet.')).toBeVisible();
  expect((await layout(page)).left_tab).toBe('sets');

  await page.getByRole('tab', { name: 'Map' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('region', { name: 'Plots' })).toBeVisible();
  await expect(page.getByTestId('spatial-canvas')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('spatial-canvas')).toBeHidden();
  // A tool that draws brings the map back.
  await page.getByRole('tab', { name: 'Move' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('embedding-selection-overlay')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Mode' })).toBeVisible();
});

test('dividers move by keyboard and by dragging, within limits', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Show code' }).press('Enter');
  const dividers = [
    ['project', '#left-panel', 'width', 'ArrowRight', 'ArrowLeft'],
    ['settings', '#right-panel', 'width', 'ArrowLeft', 'ArrowRight'],
    ['code', '#code-dock', 'height', 'ArrowUp', 'ArrowDown'],
  ] as const;
  for (const [name, panel, side, grow, shrink] of dividers) {
    const divider = page.getByRole('separator', { name: new RegExp(`^Resize ${name}`) });
    const size = async () => (await page.locator(panel).boundingBox())![side];
    const before = await size();
    await divider.focus();
    await page.keyboard.press(grow);
    expect(await size()).toBe(before + 16);
    await page.keyboard.press(shrink);
    expect(await size()).toBe(before);
    for (const [key, limit] of [
      ['Home', 'aria-valuemin'],
      ['End', 'aria-valuemax'],
    ] as const) {
      await page.keyboard.press(key);
      const edge = Number(await divider.getAttribute(limit));
      await expect(divider).toHaveAttribute('aria-valuenow', String(edge));
      expect(await size()).toBe(edge);
      await page.keyboard.press(key === 'Home' ? shrink : grow);
      expect(await size()).toBe(edge);
    }
    await page.keyboard.press('Home');
  }
  const box = (await page.getByRole('separator', { name: /^Resize project/ }).boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 82, box.y + 240, { steps: 4 });
  await page.mouse.up();
  expect((await layout(page)).left_width).toBe(280);
});

test('Escape clears the selection, but not while a field has the focus', async ({ page }) => {
  await open(page);
  await selectAll(page);
  await expect(page.getByTestId('selection-status')).toContainText('10,000 selected');
  await page.getByLabel('Name', { exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('selection-status')).toContainText('10,000 selected');
  await page.getByTestId('spatial-canvas').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('selection-status')).toBeEmpty();
});

test('the layout comes back after a reload', async ({ page }) => {
  await page.unroute('**/api/session');
  await open(page);
  await command(page, 'View', 'Dark theme');
  await command(page, 'View', 'Plots and map');
  await command(page, 'View', 'Code');
  await command(page, 'Analyse', 'Quality control');
  await page.getByRole('separator', { name: /^Resize settings/ }).press('ArrowLeft');
  await expect(page.getByTestId('session-saved')).toHaveText('Changes not saved yet');
  await expect(page.getByTestId('session-saved')).toContainText('Session saved', {
    timeout: 15_000,
  });
  const before = await layout(page);
  expect(before).toMatchObject({
    left_tab: 'workflow',
    centre: 'both',
    step: 'qc',
    right_width: 316,
    code_open: true,
    theme: 'dark',
  });

  await open(page);
  expect(await layout(page)).not.toEqual(before);
  await page.getByRole('button', { name: 'Restore' }).click();
  await page.waitForFunction(() => window.__tessellum!.session().status === 'on');
  expect(await layout(page)).toEqual(before);
  await expect(page.locator('.app.cds--g100')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Code' })).toBeVisible();
});

test('the page does not scroll at 1280 by 800, and scrolls sideways below 1100', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => window.__tessellum!.selection().setTool('lasso'));
  await selectAll(page);
  const overflow = () =>
    page.evaluate(() => {
      const root = document.getElementById('root')!;
      const html = document.documentElement;
      return {
        across: Math.max(root.scrollWidth - root.clientWidth, html.scrollWidth - innerWidth),
        down: Math.max(root.scrollHeight - root.clientHeight, html.scrollHeight - innerHeight),
      };
    });
  for (const centre of ['Plots', 'Both', 'Map']) {
    await openTab(page, centre);
    expect(await overflow()).toEqual({ across: 0, down: 0 });
  }
  // One row of tools, at the most there can be in it.
  expect((await page.getByRole('region', { name: 'Tools' }).boundingBox())!.height).toBeLessThan(
    48,
  );
  await page.setViewportSize({ width: 900, height: 800 });
  expect((await overflow()).across).toBe(200);
});

test('the status bar says when the engine does not answer, and when it does again', async ({
  page,
}) => {
  await open(page);
  const status = page.getByRole('contentinfo', { name: 'Status' });
  await expect(status).toContainText('Analysis engine ready');
  await page.route('**/api/**', (route) => route.abort());
  await page.evaluate(() => window.__tessellum!.view().setGene('MT-CO1'));
  await expect(status).toContainText('does not answer');
  await page.unroute('**/api/**');
  await expect(status).toContainText('Analysis engine ready', { timeout: 10_000 });
});

for (const theme of ['Light', 'Dark']) {
  test(`axe finds no fault in the window, ${theme.toLowerCase()}`, async ({ page }) => {
    // Against the system's, so that the menu is what decides.
    await page.emulateMedia({ colorScheme: theme === 'Dark' ? 'light' : 'dark' });
    await open(page);
    await command(page, 'View', `${theme} theme`);
    await command(page, 'View', 'Code');
    await openTab(page, 'Lasso');
    await selectAll(page);
    await page.evaluate(() => window.__tessellum!.selection().saveSet('all'));
    await openTab(page, 'Both');
    const faults = async () => {
      await page.mouse.move(640, 790);
      await page.waitForTimeout(300); // colours fade
      const { violations } = await new AxeBuilder({ page }).analyze();
      return violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`));
    };
    for (const tab of ['Project', 'Workflow', 'Cell sets']) {
      await openTab(page, tab);
      expect(await faults()).toEqual([]);
    }
    await page.getByRole('menuitem', { name: 'View' }).click();
    expect(await faults()).toEqual([]);
  });
}
