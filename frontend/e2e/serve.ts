/** Launch the backend on another fixture, for tests that need one. */
import { spawn } from 'node:child_process';

import { DATA_DIR, TOKEN } from '../playwright.config';

const tessellum = process.env.TESSELLUM_CMD ?? 'uv run tessellum';

export interface Server {
  url: string;
  stop: () => void;
}

/**
 * Start `tessellum launch <dataset> --dev` on `port` and wait until it answers.
 *
 * @param dataDir Where it keeps sessions; tests that save any give their own.
 * @param env More environment variables for the server.
 */
export async function serve(
  dataset: string,
  port: number,
  dataDir = DATA_DIR,
  env: Record<string, string> = {},
): Promise<Server> {
  const child = spawn(`${tessellum} launch ${dataset} --dev --port ${port}`, {
    shell: true,
    detached: process.platform !== 'win32',
    env: { ...process.env, TESSELLUM_DEV_TOKEN: TOKEN, TESSELLUM_WORKSPACE: dataDir, ...env },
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
  throw new Error(`tessellum did not start on ${dataset}`);
}
