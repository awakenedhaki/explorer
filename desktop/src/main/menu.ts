import { app, BrowserWindow, Menu, shell, type MenuItemConstructorOptions } from 'electron';

import { showInterface, type Current } from './window';

const GUIDE = 'https://explorer.awakenedhaki.dev/';

/** Set the application menu. */
export function buildMenu(current: Current, logs: string): void {
  const mac = process.platform === 'darwin';
  const view: MenuItemConstructorOptions[] = [
    {
      id: 'reload',
      label: 'Reload',
      accelerator: 'CmdOrCtrl+R',
      click: () => {
        const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
        if (window) showInterface(window, current);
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
    { id: 'logs', label: 'Show Logs', click: () => void shell.openPath(logs) },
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
