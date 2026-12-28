import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

import { BACKEND, TOKEN } from '../playwright.config';
import type { TessellumDesktop } from '../src/preload/preload';

let profile: string;
let app: ElectronApplication;
let page: Page;
/** Stands for the rest of the web, and remembers what was asked of it. */
let outside: Server;
let elsewhere: string;
const asked: string[] = [];

test.beforeAll(async () => {
  outside = createServer((request, response) => {
    asked.push(request.url ?? '');
    response.end('outside');
  });
  await new Promise<void>((ready) => outside.listen(0, '127.0.0.1', ready));
  elsewhere = `http://127.0.0.1:${(outside.address() as AddressInfo).port}`;

  profile = mkdtempSync(path.join(os.tmpdir(), 'tessellum-desktop-'));
  app = await _electron.launch({
    args: [
      path.join(__dirname, '..'),
      `--user-data-dir=${profile}`,
      // Without a camera, asking for one fails before the app can refuse it.
      '--use-fake-device-for-media-stream',
    ],
    chromiumSandbox: true, // or Playwright turns it off on Linux
    env: { ...process.env, TESSELLUM_BACKEND_URL: BACKEND, TESSELLUM_TOKEN: TOKEN } as Record<
      string,
      string
    >,
  });
  page = await app.firstWindow();
});
test.afterAll(async () => {
  await app?.close();
  outside?.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
});
test.beforeEach(() => {
  asked.length = 0;
});

/**
 * Wait for the data. Read directly, because Playwright's locators wait for
 * ever once the app has refused a navigation.
 */
const isShown = () =>
  expect
    .poll(() =>
      page.evaluate(() => document.querySelector('[data-testid="cell-count"]')?.textContent),
    )
    .toBe('10,000');

test('the window shows the interface of the backend', async () => {
  const blocked: string[] = [];
  page.on('console', (message) => {
    if (/content security policy/i.test(message.text())) blocked.push(message.text());
  });
  await isShown();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('small.h5ad');
  expect(page.url()).toBe(`${BACKEND}/`); // the token is gone from the address
  await expect(page.locator('canvas').first()).toBeVisible();
  expect(blocked).toEqual([]);
  await page.screenshot({ path: 'test-results/window.png' });
});

test('the page is isolated from Node and from the app', async () => {
  const preferences = await app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    // Not in Electron's types.
    const contents = window?.webContents as unknown as {
      getLastWebPreferences: () => Electron.WebPreferences;
    };
    const found = contents.getLastWebPreferences();
    return {
      contextIsolation: found.contextIsolation,
      nodeIntegration: found.nodeIntegration,
      sandbox: found.sandbox,
      webSecurity: found.webSecurity,
      webviewTag: found.webviewTag,
      spellcheck: window?.webContents.session.isSpellCheckerEnabled(),
    };
  });
  expect(preferences).toEqual({
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    webviewTag: false,
    spellcheck: false,
  });
  const seen = await page.evaluate(() => ({
    node: ['require', 'process', 'module', 'Buffer'].filter((name) => name in window),
    bridge: Object.keys((window as unknown as { tessellumDesktop: object }).tessellumDesktop),
  }));
  expect(seen).toEqual({ node: [], bridge: ['appInfo'] });
});

test('the bridge tells the versions', async () => {
  const info = await page.evaluate(() =>
    (window as unknown as { tessellumDesktop: TessellumDesktop }).tessellumDesktop.appInfo(),
  );
  const health = (await (await fetch(`${BACKEND}/api/health`)).json()) as { version: string };
  expect(info.backend).toBe(health.version);
  expect(info.app).toMatch(/^\d+\.\d+\.\d+$/);
});

test('no other origin can be loaded', async () => {
  await isShown();
  for (const address of [elsewhere, 'file:///etc/hosts', 'https://example.com/']) {
    await page.evaluate((to) => window.location.assign(to), address);
    await page.waitForTimeout(500);
    expect(page.url()).toBe(`${BACKEND}/`);
  }
  // Nor inside the page, nor in the background.
  const reached = await page.evaluate(async (to) => {
    const frame = document.createElement('iframe');
    frame.src = `${to}/frame`;
    document.body.append(frame);
    const answer = await fetch(`${to}/fetch`, { mode: 'no-cors' }).then(
      () => 'reached',
      () => 'blocked',
    );
    await new Promise((later) => setTimeout(later, 500));
    frame.remove();
    return answer;
  }, elsewhere);
  expect(reached).toBe('blocked');
  expect(asked).toEqual([]);
  await isShown();
});

test('web links go to the browser, and nothing opens a window', async () => {
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as unknown as { opened: string[] }).opened = opened;
    shell.openExternal = async (link: string) => void opened.push(link);
  });
  const windows = await page.evaluate(() =>
    ['https://example.com/', 'file:///etc/hosts', 'javascript:alert(1)'].map(
      (link) => window.open(link) === null,
    ),
  );
  expect(windows).toEqual([true, true, true]);
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('guide')?.click());
  const opened = await app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
  expect(opened).toEqual(['https://example.com/', 'https://explorer.awakenedhaki.dev/']);
  expect(app.windows()).toHaveLength(1);
});

test('every permission is refused', async () => {
  const answers = await page.evaluate(async () => ({
    notifications: await Notification.requestPermission(),
    camera: await navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(
      () => 'granted',
      (error: DOMException) => error.name,
    ),
    location: await new Promise((answer) =>
      navigator.geolocation.getCurrentPosition(
        () => answer('granted'),
        (error) => answer(error.code === error.PERMISSION_DENIED ? 'denied' : error.message),
      ),
    ),
  }));
  expect(answers).toEqual({
    notifications: 'denied',
    camera: 'NotAllowedError',
    location: 'denied',
  });
});

test('Reload in the menu keeps the token', async () => {
  await isShown();
  await page.evaluate(() => ((window as unknown as { old: boolean }).old = true));
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('reload')?.click());
  await page.waitForFunction(() => !('old' in window));
  await isShown();
});
