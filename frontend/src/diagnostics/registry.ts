import type { ComponentType } from 'react';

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
export const CHARTS: Record<string, ComponentType<{ data: never }>> = {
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
