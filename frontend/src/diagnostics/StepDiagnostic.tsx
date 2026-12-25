import { useEffect, useState, type ComponentType } from 'react';

import { fetchDiagnostic } from '../api/client';
import { ClusteringReport } from './clustering/ClusteringReport';
import { DeReport } from './de/DeReport';
import { FeaturesReport } from './features/FeaturesReport';
import { LabelsReport } from './labels/LabelsReport';
import { MarkersReport } from './markers/MarkersReport';
import { NeighboursReport } from './neighbours/NeighboursReport';
import { NormaliseReport } from './normalise/NormaliseReport';
import { PcaReport } from './pca/PcaReport';
import { QcReport } from './qc/QcReport';
import { RegionsReport } from './regions/RegionsReport';
import { MatchReport } from './sample_metadata/MatchReport';
import { UmapReport } from './umap/UmapReport';

/** How each step's diagnostic is drawn; a step without an entry shows flags only. */
const CHARTS: Record<string, ComponentType<{ data: never }>> = {
  sample_metadata: MatchReport,
  regions: RegionsReport,
  qc: QcReport,
  normalise: NormaliseReport,
  features: FeaturesReport,
  pca: PcaReport,
  neighbours: NeighboursReport,
  umap_a: UmapReport,
  umap_b: UmapReport,
  clustering: ClusteringReport,
  markers: MarkersReport,
  labels_manual: LabelsReport,
  de: DeReport,
};

/** The diagnostic of a finished step. Give it a new key when the step is run again. */
export function StepDiagnostic({ run, step }: { run: string; step: string }) {
  const [data, setData] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const Chart = CHARTS[step];
  const drawn = Chart !== undefined;
  useEffect(() => {
    if (!drawn) return;
    let current = true;
    fetchDiagnostic(run, step).then(
      (found) => current && setData(found),
      (problem: unknown) =>
        current && setError(problem instanceof Error ? problem.message : String(problem)),
    );
    return () => {
      current = false;
    };
  }, [run, step, drawn]);
  if (error !== null) return <p className="selection-error">{error}</p>;
  // Each chart knows the shape its own step writes.
  return Chart && data !== null ? <Chart data={data as never} /> : null;
}
