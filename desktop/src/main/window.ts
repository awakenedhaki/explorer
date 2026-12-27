import path from 'node:path';

import { BrowserWindow, shell, type Session } from 'electron';

import { interfaceUrl, type Backend } from './backend';

/** Open a window on the interface, which can show nothing but the backend. */
export function openWindow(backend: Backend): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  window.once('ready-to-show', () => window.show());
  stayWith(backend, window);
  refusePermissions(window.webContents.session);
  // The spelling checker would download its dictionaries.
  window.webContents.session.setSpellCheckerEnabled(false);
  showInterface(window, backend);
  return window;
}

/** Load the interface from the start. A plain reload would lose the token. */
export function showInterface(window: BrowserWindow, backend: Backend): void {
  // It fails when the backend is gone, or when another load takes over.
  window.loadURL(interfaceUrl(backend)).catch((error: unknown) => console.error(error));
}

/** Block every other origin, and give web links to the user's browser. */
function stayWith({ url }: Backend, { webContents }: BrowserWindow): void {
  const guard = (event: Electron.Event<{ url: string }>) => {
    if (!URL.canParse(event.url) || new URL(event.url).origin !== url.origin) {
      event.preventDefault();
    }
  };
  webContents.on('will-navigate', guard);
  webContents.on('will-frame-navigate', guard);
  webContents.on('will-redirect', guard);
  webContents.on('will-attach-webview', (event) => event.preventDefault());
  webContents.setWindowOpenHandler(({ url: link }) => {
    if (URL.canParse(link) && ['http:', 'https:'].includes(new URL(link).protocol)) {
      void shell.openExternal(link);
    }
    return { action: 'deny' };
  });
}

/** The interface needs no camera, location, notifications or devices. */
function refusePermissions(session: Session): void {
  session.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);
}
