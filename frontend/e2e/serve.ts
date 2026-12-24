/** Launch the backend on another fixture, for tests that need one. */
import { spawn } from 'node:child_process';

import { DATA_DIR, TOKEN } from '../playwright.config';

const explorer = process.env.EXPLORER_CMD ?? 'uv run explorer';

export interface Server {
  url: string;
  stop: () => void;
}

/**
 * Start `explorer launch <dataset> --dev` on `port` and wait until it answers.
 *
 * @param dataDir Where it keeps sessions; tests that save any give their own.
 */
export async function serve(dataset: string, port: number, dataDir = DATA_DIR): Promise<Server> {
  const child = spawn(`${explorer} launch ${dataset} --dev --port ${port}`, {
    shell: true,
    detached: process.platform !== 'win32',
    env: { ...process.env, EXPLORER_DEV_TOKEN: TOKEN, EXPLORER_DATA_DIR: dataDir },
    stdio: 'ignore',
  });
  const stop = () => {
    if (child.pid === undefined) return;
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    else process.kill(-child.pid);
  };
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${url}/api/health`)).ok) return { url, stop };
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  stop();
  throw new Error(`explorer did not start on ${dataset}`);
}
