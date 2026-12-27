import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { createInterface } from 'node:readline';

import type { Log } from './log';

const HOST = '127.0.0.1';
const STOP_MS = 5000;
const WINDOWS = process.platform === 'win32';

/** The backend the window shows. */
export interface Backend {
  /** Where it is, without the token. */
  url: URL;
  token: string;
}

/** A backend this app started. */
export interface OwnBackend {
  /** Settles once it answers; fails if it ends before, or takes too long. */
  ready: Promise<Backend>;
  /** Settles once it has ended, for whatever reason. */
  ended: Promise<void>;
  /** Ask it to stop, and end it if it does not. */
  stop: () => Promise<void>;
  /** End it, and all it started, at once. */
  kill: () => void;
}

export interface LaunchOptions {
  python: string;
  workspace: string;
  env: NodeJS.ProcessEnv;
  /** How long it may take to be ready. */
  seconds: number;
  log: Log;
}

/**
 * Read which backend to show from the environment, where other users of the
 * computer cannot see the token, as they could on a command line.
 *
 * For work on the app: without the address, it starts its own backend.
 *
 * @throws If the address is not that of a web server.
 */
export function backendFromEnvironment(env: NodeJS.ProcessEnv): Backend | null {
  const address = env.TESSELLUM_BACKEND_URL;
  if (!address) return null;
  const url = URL.canParse(address) ? new URL(address) : null;
  if (url === null || !['http:', 'https:'].includes(url.protocol)) {
    throw new Error(`TESSELLUM_BACKEND_URL is not a web address: ${address}`);
  }
  return { url, token: env.TESSELLUM_TOKEN ?? '' };
}

/** The address that opens the interface; it takes the token out of it at once. */
export function interfaceUrl({ url, token }: Backend): string {
  const address = new URL(url);
  address.searchParams.set('token', token);
  return address.href;
}

/** Start a backend that ends with this app. */
export function launchBackend({ python, workspace, env, seconds, log }: LaunchOptions): OwnBackend {
  const token = randomBytes(32).toString('base64url');
  const child = spawn(
    python,
    [
      // -I: nothing of the user's own Python may be picked up.
      ...['-I', '-m', 'tessellum', 'serve', '--desktop', '--host', HOST, '--port', '0'],
      ...['--parent-pid', String(process.pid), '--ready-json', '--workspace', workspace],
    ],
    {
      env: { ...env, TESSELLUM_TOKEN: token, PYTHONUNBUFFERED: '1', PYTHONUTF8: '1' },
      detached: !WINDOWS, // a process group of its own, to end as a whole
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  log.write(`starting ${python}, process ${child.pid}`);
  const workers = new Set<number>();
  let over = false; // the system may give the process's number to another
  const kill = () => {
    if (child.pid !== undefined && !over) killAll(child.pid, workers);
  };
  let backend: Backend | null = null;

  const ended = new Promise<void>((settle) => {
    child.once('error', (error) => {
      log.write(`could not start: ${error.message}`);
      if (child.pid === undefined) settle();
    });
    child.once('exit', (code, signal) => {
      log.write(`the backend ended: ${signal ?? `exit code ${code}`}`);
      if (!WINDOWS) kill(); // what it may have left
      over = true;
      settle();
    });
  });
  const ready = new Promise<Backend>((resolve, reject) => {
    const limit = setTimeout(() => {
      reject(new Error(`It was not ready within ${seconds} seconds.`));
      kill();
    }, seconds * 1000);
    void ended.then(() => {
      clearTimeout(limit);
      reject(new Error('It stopped while starting.'));
    });
    read(child, log, (event) => {
      if (event.event === 'ready') {
        clearTimeout(limit);
        backend = { url: new URL(`http://${HOST}:${event.port}/`), token };
        resolve(backend);
      } else if (event.event === 'worker-started') workers.add(event.pid);
      else if (event.event === 'worker-ended') workers.delete(event.pid);
    });
  });
  ready.catch(() => undefined); // whoever waits for it is told as well

  const stop = async () => {
    const limit = setTimeout(kill, STOP_MS);
    if (backend) await askToStop(backend);
    else kill();
    await ended;
    clearTimeout(limit);
  };
  return { ready, ended, stop, kill };
}

type BackendEvent =
  { event: 'ready'; port: number } | { event: 'worker-started' | 'worker-ended'; pid: number };

/** Log what a backend prints, and pass on its events. */
function read(child: ChildProcess, log: Log, onEvent: (event: BackendEvent) => void): void {
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    createInterface({ input: stream }).on('line', (line) => {
      log.write(line);
      if (stream !== child.stdout || !line.startsWith('{"event": ')) return;
      try {
        onEvent(JSON.parse(line) as BackendEvent);
      } catch {
        // not one of ours
      }
    });
  }
}

async function askToStop({ url, token }: Backend): Promise<void> {
  try {
    await fetch(new URL('api/shutdown', url), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(STOP_MS),
    });
  } catch {
    // It is gone, or hangs; then it is killed.
  }
}

/**
 * End a backend and its workflow steps. Each step has a process group of its
 * own, and may not notice that the backend has gone.
 */
function killAll(pid: number, workers: Set<number>): void {
  if (WINDOWS) {
    spawnSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), [
      ...['/T', '/F', '/PID', String(pid)],
    ]);
    return; // the system ends the steps: see server/parent.py
  }
  for (const group of [pid, ...workers]) {
    try {
      process.kill(-group, 'SIGKILL');
    } catch {
      // nothing is left of it
    }
  }
  workers.clear();
}
