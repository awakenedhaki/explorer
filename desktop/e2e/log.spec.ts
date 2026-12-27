import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { openLog } from '../src/main/log';

test('the log keeps five files of limited size, and the last fifty lines', () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-log-'));
  try {
    const log = openLog(folder, 1000);
    for (let i = 0; i < 400; i++) log.write(`line ${i}`);
    openLog(folder, 1000).write('from the next start');
    const files = readdirSync(folder).sort();
    expect(files).toEqual([1, 2, 3, 4].map((n) => `backend.${n}.log`).concat('backend.log'));
    for (const file of files) {
      expect(statSync(path.join(folder, file)).size).toBeLessThanOrEqual(1000);
    }
    expect(readFileSync(path.join(folder, 'backend.log'), 'utf8')).toMatch(
      /line 399\n.*from the next start\n$/,
    );
    const recent = log.recent().split('\n');
    expect([recent.length, recent[0], recent[49]]).toEqual([50, 'line 350', 'line 399']);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
