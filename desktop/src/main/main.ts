import path from 'node:path';

import { app, BrowserWindow, dialog } from 'electron';

import { backendFromEnvironment, launchBackend, type Backend, type OwnBackend } from './backend';
import { serveAppInfo } from './ipc';
import { openLog, type Log } from './log';
import { buildMenu } from './menu';
import { backendEnvironment, isFirstStart, python, rememberStart, startSeconds } from './runtime';
import { openSplash, openWindow, showInterface } from './window';

/** The backend this app runs, from the moment it is started. */
let own: OwnBackend | null = null;
/** The backend to show, once one is ready. */
let shown: Backend | null = null;
let window: BrowserWindow | null = null;
let quitting = false;

const current = () => shown;

function show(): void {
  if (window) showInterface(window, current);
  else {
    window = openWindow(current);
    window.on('closed', () => (window = null));
  }
}

/** Start a backend and show it; ask what to do when that fails, or when it ends. */
async function run(log: Log): Promise<void> {
  for (;;) {
    let problem = 'It stopped unexpectedly.';
    const first = isFirstStart();
    const splash = window ? null : openSplash(first);
    own = launchBackend({
      python: python(),
      workspace: path.join(app.getPath('userData'), 'workspace'),
      env: backendEnvironment(),
      seconds: startSeconds(first),
      log,
    });
    try {
      shown = await own.ready;
      rememberStart();
      show();
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    splash?.destroy(); // after the window has opened, or the app would quit
    await own.ended;
    shown = null;
    if (quitting) return;
    if (!(await wantsRestart(problem, log))) {
      app.quit();
      return;
    }
  }
}

async function wantsRestart(problem: string, log: Log): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: 'error',
    message: "Tessellum's analysis engine is not running",
    detail: `${problem}\n\nThe full log is in ${log.folder}. It ends with:\n\n${log.recent()}`,
    buttons: ['Restart', 'Quit'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

function start(): void {
  // On a Mac the log folder is not among the app's own data; a trial's should be.
  if (!app.isPackaged) app.setAppLogsPath(path.join(app.getPath('userData'), 'logs'));
  const log = openLog(app.getPath('logs'));
  serveAppInfo(current);
  buildMenu(current, log.folder);
  // macOS keeps an app running without windows, and asks for one again.
  app.on('activate', () => {
    if (!window && shown) show();
  });
  shown = app.isPackaged ? null : backendFromEnvironment(process.env);
  if (shown) show();
  else void run(log);
}

app.enableSandbox();

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    } else if (shown) show();
  });
  app.on('window-all-closed', () => {
    // While a dialog asks what to do, there may be no window.
    if (process.platform !== 'darwin' && (shown || quitting)) app.quit();
  });
  app.on('before-quit', () => (quitting = true));
  // The windows have closed by now, so nothing asks the backend for more.
  app.on('will-quit', (event) => {
    if (!own) return;
    event.preventDefault();
    void own.stop().then(() => app.exit());
  });
  process.on('exit', () => own?.kill());
  void app.whenReady().then(() => {
    try {
      start();
    } catch (error) {
      dialog.showErrorBox('Tessellum cannot start', String(error));
      app.exit(1);
    }
  });
} else app.exit();
