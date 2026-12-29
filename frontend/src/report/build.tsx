import { renderToStaticMarkup } from 'react-dom/server';

import {
  fetchArray,
  fetchDataset,
  fetchDe,
  fetchDeGenes,
  fetchDiagnostic,
  fetchMarkers,
  fetchRecord,
  fetchRun,
  fetchRuns,
  fetchSteps,
  runQuery,
} from '../api/client';
import type { DeData } from '../diagnostics/de/data';
import type { MarkersData } from '../diagnostics/markers/MarkersReport';
import { ReportContext, type ReportData } from './context';
import css from './report.scss?inline';
import { RunReport, type ReportHead, type ReportStep } from './RunReport';

const GENES = 20;

/** Write a page as text. */
export function renderReport(
  head: ReportHead,
  steps: ReportStep[],
  missing: string[],
  data: ReportData,
): string {
  const page = <RunReport head={head} steps={steps} missing={missing} css={css} />;
  const context = <ReportContext value={data}>{page}</ReportContext>;
  return `<!doctype html>\n${renderToStaticMarkup(context)}\n`;
}

/** Make the report of a run, with every step that has results. */
export async function buildReport(run: string): Promise<Blob> {
  const [infos, state, runs, dataset] = await Promise.all([
    fetchSteps(),
    fetchRun(run),
    fetchRuns(),
    fetchDataset(run),
  ]);
  const steps: ReportStep[] = [];
  const missing: string[] = [];
  for (const info of infos) {
    const found = state.steps.find((s) => s.name === info.name);
    if (!found?.outputs) {
      missing.push(info.title);
      continue;
    }
    const [record, diagnostic] = await Promise.all([
      fetchRecord(run, info.name),
      fetchDiagnostic(run, info.name),
    ]);
    steps.push({ info, state: found, record, diagnostic });
  }
  const head: ReportHead = {
    run,
    dataset: dataset.name,
    checksum: dataset.checksum,
    cells: dataset.n_obs,
    genes: dataset.n_vars,
    created: runs.find((r) => r.name === run)?.created ?? '',
    written: new Date().toISOString(),
  };
  const page = renderReport(head, steps, missing, await gather(run, steps, dataset));
  return new Blob([page], { type: 'text/html' });
}

/** Fetch what the diagnostics would ask for themselves on screen. */
async function gather(
  run: string,
  steps: ReportStep[],
  dataset: Awaited<ReturnType<typeof fetchDataset>>,
): Promise<ReportData> {
  const found: ReportData = { markers: {}, de: {}, umaps: {} };
  for (const { info, diagnostic } of steps) {
    const { data } = diagnostic;
    if (info.name === 'markers') {
      for (const group of (data as unknown as MarkersData).facts.groups)
        found.markers[group] = await fetchMarkers(run, { group, limit: GENES });
    }
    if (info.name === 'de') {
      for (const { name, problem } of (data as unknown as DeData).groups) {
        if (problem !== null) continue;
        const [rows, genes] = await Promise.all([
          fetchDe(run, name, GENES),
          fetchDeGenes(run, name),
        ]);
        found.de[name] = { rows, genes };
      }
    }
    // The name differs from the one stored when the source has the same.
    const shown = Object.entries(dataset.embedding_steps).find(([, by]) => by === info.name)?.[0];
    if (info.name.startsWith('umap_') && shown !== undefined) {
      const path = { name: shown };
      const { data: coords } = await fetchArray('/api/embeddings/{name}', {
        path,
        query: runQuery(run),
      });
      found.umaps[info.name] = coords as Float32Array;
    }
  }
  return found;
}
