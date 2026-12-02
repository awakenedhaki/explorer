/** The test hook, built in with `--mode e2e` (src/main.tsx), as tests use it. */
export {};

interface TestView {
  coords: Float32Array | null;
  codes: Int32Array | null;
  values: Float32Array | null;
  order: Uint32Array | null;
  positions: Float32Array | null;
  shownRange: { min: number; max: number } | null;
  colourBy: string | null;
  categories: string[];
  colours: Uint8Array | null;
  camera: { target: [number, number, number]; zoom: number } | null;
  firstFrameAt: number | null;
  setGene: (name: string) => Promise<void>;
}

interface TestSpatial {
  sample: string | null;
  info: { kind: string; radius: number; units: string; microns_per_unit: number | null } | null;
  coords: Float32Array | null;
  indices: Int32Array | null;
  colours: Uint8Array | null;
  positions: Float32Array | null;
  cells: Uint32Array | null;
  camera: { target: [number, number, number]; zoom: number } | null;
  firstFrameAt: number | null;
  setSample: (name: string) => Promise<void>;
}

declare global {
  interface Window {
    __explorer?: {
      dataset: () => { status: string };
      view: () => TestView;
      spatial: () => TestSpatial;
      frames: () => number;
    };
  }
}
