/** The test hook, built in with `--mode e2e` (src/main.tsx), as tests use it. */
export {};

interface TestView {
  coords: Float32Array | null;
  codes: Int32Array | null;
  categories: string[];
  colours: Uint8Array | null;
  camera: { target: [number, number, number]; zoom: number } | null;
  firstFrameAt: number | null;
}

declare global {
  interface Window {
    __explorer?: {
      dataset: () => { status: string };
      view: () => TestView;
      frames: () => number;
    };
  }
}
