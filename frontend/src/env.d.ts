import type { useChannels } from './state/channels';
import type { useDataset } from './state/dataset';
import type { useImages } from './state/images';
import type { Layout } from './state/layout';
import type { useLod } from './state/lod';
import type { useSelection } from './state/selection';
import type { useSession } from './state/session';
import type { useSpatial } from './state/spatial';
import type { useSummaries } from './state/summaries';
import type { useWorkflow } from './state/workflow';
import type { useView } from './state/view';

declare global {
  interface Window {
    /** Test hook, present only in builds made with `--mode e2e`. */
    __tessellum?: {
      dataset: () => ReturnType<typeof useDataset.getState>;
      view: () => ReturnType<typeof useView.getState>;
      spatial: () => ReturnType<typeof useSpatial.getState>;
      selection: () => ReturnType<typeof useSelection.getState>;
      lod: () => ReturnType<typeof useLod.getState>;
      session: () => ReturnType<typeof useSession.getState>;
      summaries: () => ReturnType<typeof useSummaries.getState>;
      workflow: () => ReturnType<typeof useWorkflow.getState>;
      images: () => ReturnType<typeof useImages.getState>;
      channels: () => ReturnType<typeof useChannels.getState>;
      layout: () => Layout;
      frames: () => number;
    };
  }
}
