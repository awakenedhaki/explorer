import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { app } from 'electron';

const START_SECONDS = 60;
/** The system may check every file of a new version; about 45 s on a Mac. */
const FIRST_START_SECONDS = 180;

/** The Python that runs the backend: the app's own, or while developing the repository's. */
export function python(): string {
  const windows = process.platform === 'win32';
  if (app.isPackaged) {
    const own = path.join(process.resourcesPath, 'python');
    return windows ? path.join(own, 'python.exe') : path.join(own, 'bin', 'python3');
  }
  const environment = path.join(app.getAppPath(), '..', '.venv');
  return (
    process.env.TESSELLUM_PYTHON ??
    path.join(environment, ...(windows ? ['Scripts', 'python.exe'] : ['bin', 'python']))
  );
}

/** The backend's environment, without what would change how Python or it works. */
export function backendEnvironment(): NodeJS.ProcessEnv {
  const unwanted = app.isPackaged ? /^(PYTHON|TESSELLUM_)/i : /^PYTHON/i;
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !unwanted.test(name)));
}

const startedFile = () => path.join(app.getPath('userData'), 'started-version');

/** Whether this version has not started here before, so that it takes longer. */
export function isFirstStart(): boolean {
  try {
    return readFileSync(startedFile(), 'utf8') !== app.getVersion();
  } catch {
    return true;
  }
}

export function rememberStart(): void {
  writeFileSync(startedFile(), app.getVersion());
}

export function startSeconds(first: boolean): number {
  const given = app.isPackaged ? 0 : Number(process.env.TESSELLUM_START_SECONDS);
  return given || (first ? FIRST_START_SECONDS : START_SECONDS);
}
