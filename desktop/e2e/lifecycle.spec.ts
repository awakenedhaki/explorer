/** The app starts its own backend, and never leaves a process behind. */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const ROOT = path.join(__dirname, '..');
const FAKE = path.join(__dirname, 'fake-backend.py');
const WINDOWS = process.platform === 'win32';

let profile: string;
let app: ElectronApplication;
let appPid: number | undefined;

/** What the tests keep in the app's main process. */
interface Asked {
  asked: { message: string; detail: string }[];
  answer: (button: number) => void;
}

test.beforeEach(() => {
  appPid = undefined;
  profile = mkdtempSync(path.join(os.tmpdir(), 'tessellum-lifecycle-'));
});
test.afterEach(async () => {
  for (const pid of [appPid, ...pids()]) {
    if (pid && isRunning(pid)) process.kill(pid, 'SIGKILL');
  }
  await new Promise((later) => setTimeout(later, 500));
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function launch(env: Record<string, string> = {}): Promise<void> {
  app = await _electron.launch({
    args: [ROOT, `--user-data-dir=${profile}`],
    chromiumSandbox: true, // or Playwright turns it off on Linux
    env: {
      ...(process.env as Record<string, string>),
      TESSELLUM_DATA_DIR: path.join(ROOT, '..', 'benchmarks', 'fixtures'),
      TESSELLUM_TEST_STEPS: '1',
      ...env,
    },
  });
  // Asked of the app itself: on Windows, Playwright's process is a shell around it.
  appPid = await app.evaluate(() => process.pid);
}

const log = () => {
  try {
    return readFileSync(path.join(profile, 'logs', 'backend.log'), 'utf8');
  } catch {
    return '';
  }
};
const found = (pattern: RegExp) => [...log().matchAll(pattern)].map((match) => Number(match[1]));
const backends = () => found(/starting .*, process (\d+)/g);
const workers = () => found(/"worker-started", "pid": (\d+)/g);
const pids = () => [...backends(), ...workers()];

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Wait until nothing the app started is left, and nothing answers at its address. */
async function nothingIsLeft(started: number[], url: string, ms: number): Promise<void> {
  expect(started.length).toBeGreaterThan(0);
  await expect.poll(() => started.filter(isRunning), { timeout: ms }).toEqual([]);
  await expect(fetch(url)).rejects.toThrow();
}

/** The window with the interface, which opens after the splash. */
async function interfaceWindow(): Promise<Page> {
  const isIt = (page: Page) => page.url().startsWith('http:');
  await expect.poll(() => app.windows().some(isIt), { timeout: 90_000 }).toBe(true);
  return app.windows().find(isIt) as Page;
}

/** Start a step that takes minutes, as the page would. */
async function runStep(page: Page): Promise<void> {
  const [request] = await Promise.all([
    page.waitForRequest('**/api/server'),
    app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('reload')?.click()),
  ]);
  const { authorization } = await request.allHeaders();
  const api = new URL('/api', page.url()).href;
  const post = async (route: string, body: object, dataset = '') => {
    const response = await fetch(api + route, {
      method: 'POST',
      headers: {
        authorization: authorization ?? '',
        'content-type': 'application/json',
        'x-tessellum-dataset': dataset,
      },
      body: JSON.stringify(body),
    });
    expect(response.ok, await response.clone().text()).toBe(true);
    return response.json();
  };
  const opened = await post('/datasets/open', { path: 'small.h5ad', prepare: false });
  await post('/runs', { name: 'first' }, opened.dataset);
  await post('/runs/first/steps/noop', { params: { seconds: 300 } }, opened.dataset);
  await expect.poll(workers).toHaveLength(1);
}

/** Answer the app's dialogs from the test, instead of showing them. */
const answerDialogs = () =>
  app.evaluate(({ dialog }) => {
    const kept = globalThis as unknown as Asked;
    kept.asked = [];
    dialog.showMessageBox = ((options: { message: string; detail: string }) => {
      kept.asked.push(options);
      return new Promise((resolve) => {
        kept.answer = (response) => resolve({ response, checkboxChecked: false });
      });
    }) as unknown as typeof dialog.showMessageBox;
  });
const asked = () => app.evaluate(() => (globalThis as unknown as Asked).asked);
const answer = (button: 'Restart' | 'Quit') =>
  app.evaluate(
    (_, chosen) => (globalThis as unknown as Asked).answer(chosen),
    ['Restart', 'Quit'].indexOf(button),
  );

test('nothing is left after quitting while a step runs', async () => {
  await launch();
  const splash = await app.firstWindow();
  await expect(splash.getByText('Starting for the first time')).toBeVisible();
  await splash.screenshot({ path: 'test-results/splash.png' });
  const page = await interfaceWindow();
  await expect(page.getByText('small.h5ad')).toBeVisible();
  expect(app.windows()).toHaveLength(1);
  await runStep(page);
  const [started, url] = [pids(), page.url()];
  expect(started).toHaveLength(2);
  const closed = app.waitForEvent('close');
  // It ends before it can answer.
  await app.evaluate(({ app }) => void setTimeout(() => app.quit(), 50));
  await closed;
  await nothingIsLeft(started, url, 1000);
  expect(log()).not.toContain('token');

  // The next start is not the first.
  await launch();
  await expect((await app.firstWindow()).getByText('Starting…')).toBeVisible();
});

test('closing the last window quits, except on a Mac', async () => {
  test.skip(process.platform === 'darwin');
  await launch();
  const page = await interfaceWindow();
  const [started, url] = [pids(), page.url()];
  const closed = app.waitForEvent('close');
  await app.evaluate(
    ({ BrowserWindow }) => void setTimeout(() => BrowserWindow.getAllWindows()[0]?.close(), 50),
  );
  await closed;
  await nothingIsLeft(started, url, 1000);
});

test('nothing is left when the app is killed', async () => {
  await launch();
  const page = await interfaceWindow();
  await runStep(page);
  const [started, url] = [pids(), page.url()];
  process.kill(appPid as number, 'SIGKILL');
  await nothingIsLeft(started, url, 5000);
});

test('a backend that stops is reported, and can be started again', async () => {
  await launch();
  const page = await interfaceWindow();
  await answerDialogs();
  await runStep(page);
  const [started, url] = [pids(), page.url()];
  process.kill(started[0] as number, 'SIGKILL');
  await expect.poll(asked).toHaveLength(1);
  expect((await asked())[0]?.detail).toContain('the backend ended');
  await nothingIsLeft(started, url, 3000);

  await answer('Restart');
  await expect.poll(() => page.url(), { timeout: 60_000 }).not.toBe(url);
  await expect
    .poll(() => page.evaluate(() => document.body.innerText), { timeout: 30_000 })
    .toContain('small.h5ad');
  expect(app.windows()).toHaveLength(1); // the same one
  expect(backends()).toHaveLength(2);
});

test('a backend that is not ready in time is reported', async () => {
  await launch({ TESSELLUM_START_SECONDS: '0.3' });
  await answerDialogs();
  await expect.poll(asked).toHaveLength(1);
  expect((await asked())[0]?.detail).toContain('not ready within 0.3 seconds');
  const started = backends();
  await expect.poll(() => started.filter(isRunning)).toEqual([]);
  const closed = app.waitForEvent('close');
  await answer('Quit').catch(() => undefined); // it may end before it can answer
  await closed;
});

test('a missing backend is reported', async () => {
  await launch({ TESSELLUM_PYTHON: path.join(profile, 'none'), TESSELLUM_START_SECONDS: '5' });
  await answerDialogs();
  // The first may have been shown before the test could answer it.
  const problem = () => log().includes('could not start');
  await expect.poll(problem).toBe(true);
});

test('a backend and a step that hang are ended', async () => {
  test.skip(WINDOWS, 'there, the system ends the steps');
  await launch({ TESSELLUM_PYTHON: FAKE });
  const page = await interfaceWindow();
  const [started, url] = [pids(), page.url()];
  expect(started).toHaveLength(2);
  const closed = app.waitForEvent('close');
  await app.evaluate(({ app }) => void setTimeout(() => app.quit(), 50));
  await closed;
  await nothingIsLeft(started, url, 1000);

  // The step does not notice that its backend was killed; the app ends it.
  await launch({ TESSELLUM_PYTHON: FAKE });
  await interfaceWindow();
  await answerDialogs();
  const again = pids().filter((pid) => !started.includes(pid));
  expect(again).toHaveLength(2);
  process.kill(again[0] as number, 'SIGKILL');
  await expect.poll(() => again.filter(isRunning)).toEqual([]);
});

test('a second start shows the window of the first', async () => {
  await launch();
  await interfaceWindow();
  await app.evaluate(({ app, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.minimize();
    app.on('second-instance', () => ((globalThis as { second?: boolean }).second = true));
  });
  const electron = await app.evaluate(() => process.execPath);
  const second = spawn(electron, [ROOT, `--user-data-dir=${profile}`], { stdio: 'ignore' });
  const code = await new Promise((ended) => second.once('exit', ended));
  expect(code).toBe(0);
  await expect
    .poll(() => app.evaluate(() => (globalThis as { second?: boolean }).second))
    .toBe(true);
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMinimized()),
    )
    .toBe(false);
  expect(backends()).toHaveLength(1);
});
