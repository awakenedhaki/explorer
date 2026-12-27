import { app, BrowserWindow, Menu, shell, type MenuItemConstructorOptions } from 'electron';

import type { Backend } from './backend';
import { showInterface } from './window';

const GUIDE = 'https://explorer.awakenedhaki.dev/';

/** Set the application menu. */
export function buildMenu(backend: Backend): void {
  const mac = process.platform === 'darwin';
  const view: MenuItemConstructorOptions[] = [
    {
      id: 'reload',
      label: 'Reload',
      accelerator: 'CmdOrCtrl+R',
      click: () => {
        const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
        if (window) showInterface(window, backend);
      },
    },
    { role: 'toggleDevTools' },
    { type: 'separator' },
    { role: 'resetZoom' },
    { role: 'zoomIn' },
    { role: 'zoomOut' },
    { type: 'separator' },
    { role: 'togglefullscreen' },
  ];
  const help: MenuItemConstructorOptions[] = [
    { id: 'guide', label: 'User Guide', click: () => void shell.openExternal(GUIDE) },
    // There are logs once the app runs its own backend (P3-03).
    { id: 'logs', label: 'Show Logs', enabled: false },
  ];
  if (!mac) help.push({ type: 'separator' }, { role: 'about', label: `About ${app.name}` });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac ? [{ role: 'appMenu' } as const] : []),
      { role: 'fileMenu' },
      { role: 'editMenu' },
      { label: 'View', submenu: view },
      { role: 'windowMenu' },
      { role: 'help', submenu: help },
    ]),
  );
}
