import { expect, it } from 'vitest';

import type { StepInfo, StepRecord, StepState } from '../api/client';
import { renderReport } from './build';
import type { ReportHead, ReportStep } from './RunReport';

const head: ReportHead = {
  run: 'first',
  dataset: '</title><script>alert(1)</script>.h5ad',
  checksum: 'abc',
  cells: 10,
  genes: 5,
  created: '2026-01-01T00:00:00Z',
  written: '2026-01-02T00:00:00Z',
};

const flags = [{ code: 'x', level: 'warning' as const, message: 'Look at <this>.' }];
const step: ReportStep = {
  info: { name: 'neighbours', title: 'Neighbour graph', random: true } as StepInfo,
  state: { name: 'neighbours', outputs: 'stale' } as StepState,
  record: {
    parameters: { n_pcs: 30 },
    seed: 7,
    versions: { numpy: '2.0' },
    finished: '2026-01-01T00:00:00Z',
    flags,
  } as unknown as StepRecord,
  data: { facts: { cells: 10, links: 40, pieces: 1, largest_piece: 10 } },
};

it('writes flags, parameters, the seed, the note and what is out of date or missing', () => {
  const html = renderReport(head, [step], ['Clustering'], { markers: {}, de: {}, umaps: {} });
  const page = new DOMParser().parseFromString(html, 'text/html');
  const text = page.body.textContent ?? '';
  for (const part of ['Out of date.', 'Look at <this>.', 'N pcs30', 'Random seed7', '40 links'])
    expect(text).toContain(part);
  for (const part of ['What it cannot tell', 'Not runClustering', 'numpy2.0'])
    expect(text).toContain(part);
  // A name from the data stays text.
  expect(page.querySelector('script')).toBeNull();
  expect(text).toContain('<script>alert(1)</script>.h5ad');
});
