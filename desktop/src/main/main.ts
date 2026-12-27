import { app, BrowserWindow, dialog } from 'electron';

import { backendFromEnvironment, type Backend } from './backend';
import { serveAppInfo } from './ipc';
import { buildMenu } from './menu';
import { openWindow } from './window';

app.enableSandbox();

function start(backend: Backend): void {
  serveAppInfo(backend);
  buildMenu(backend);
  openWindow(backend);
  // macOS keeps an app running without windows, and asks for one again.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow(backend);
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

void app.whenReady().then(() => {
  try {
    start(backendFromEnvironment(process.env));
  } catch (error) {
    dialog.showErrorBox('Tessellum cannot start', error instanceof Error ? error.message : '');
    app.exit(1);
  }
});
