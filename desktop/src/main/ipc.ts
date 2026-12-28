import { app, ipcMain } from 'electron';

import type { AppInfo } from '../preload/preload';
import type { Current } from './window';

/** Answer `appInfo()` of the preload script, for the interface only. */
export function serveAppInfo(current: Current): void {
  ipcMain.handle('app-info', async (event): Promise<AppInfo> => {
    const url = current()?.url;
    if (!url || event.senderFrame?.origin !== url.origin) throw new Error('not for this page');
    const response = await fetch(new URL('api/health', url));
    const { version } = (await response.json()) as { version: string };
    return { app: app.getVersion(), backend: version };
  });
}
