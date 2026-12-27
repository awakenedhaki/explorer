/** The only bridge between the page and the app; it grows with P3-04. */
import { contextBridge, ipcRenderer } from 'electron';

/** Versions of the app and of the backend it shows. */
export interface AppInfo {
  app: string;
  backend: string;
}

const desktop = {
  appInfo: (): Promise<AppInfo> => ipcRenderer.invoke('app-info') as Promise<AppInfo>,
};

/** What the page finds as `window.tessellumDesktop`. */
export type TessellumDesktop = typeof desktop;

contextBridge.exposeInMainWorld('tessellumDesktop', desktop);
