import type { useDataset } from './state/dataset';

declare global {
  interface Window {
    /** Test hook, present only in builds made with `--mode e2e`. */
    __explorer?: { dataset: () => ReturnType<typeof useDataset.getState> };
  }
}
