/** The test hook, built in with `--mode e2e` (src/main.tsx), as tests use it. */
export {};

interface TestView {
  coords: Float32Array | null;
  codes: Int32Array | null;
  values: Float32Array | null;
  order: Uint32Array | null;
  visible: Float32Array | null;
  selected: Uint8Array | null;
  hidden: boolean[];
  zerosGrey: boolean;
  colourMap: string;
  range: { min: number; max: number } | null;
  pointSize: number;
  opacity: number;
  embedding: string | null;
  positions: Float32Array | null;
  shownRange: { min: number; max: number } | null;
  colourBy: string | null;
  categories: string[];
  colours: Uint8Array | null;
  camera: { target: [number, number, number]; zoom: number } | null;
  firstFrameAt: number | null;
  setGene: (name: string) => Promise<void>;
  setOpacity: (opacity: number) => void;
  setPointSize: (size: number) => void;
  setColourMap: (map: 'viridis' | 'cividis' | 'magma') => void;
  setColourBy: (name: string | null) => Promise<void>;
  setRange: (range: { min: number; max: number } | null) => void;
  setZerosGrey: (on: boolean) => void;
  toggleCategory: (code: number) => void;
  setCamera: (camera: { target: [number, number, number]; zoom: number }) => void;
}

interface TestImages {
  camera: { target: [number, number, number]; zoom: number } | null;
  transforms: { matrix: number[][] }[];
  shown: string | null;
  addPoint: (side: 'image' | 'sample', at: [number, number]) => void;
  setCamera: (camera: { target: [number, number, number]; zoom: number }) => void;
  placing: { pairs: { image?: [number, number]; sample?: [number, number] }[] } | null;
}

interface TestSpatial {
  sample: string | null;
  info: { kind: string; radius: number; units: string; microns_per_unit: number | null } | null;
  coords: Float32Array | null;
  indices: Int32Array | null;
  colours: Uint8Array | null;
  positions: Float32Array | null;
  cells: Uint32Array | null;
  visible: Float32Array | null;
  camera: { target: [number, number, number]; zoom: number } | null;
  firstFrameAt: number | null;
  setSample: (name: string) => Promise<void>;
  setImage: (name: string) => Promise<void>;
  setCamera: (camera: { target: [number, number, number]; zoom: number }) => void;
  image: {
    levels: unknown[];
    source: string;
    to_sample: number[][];
    channels: { auto: [number, number] }[];
  } | null;
  showImage: boolean;
  imageOpacity: number;
  setShowImage: (show: boolean) => void;
  setImageOpacity: (opacity: number) => void;
  cellStyle: 'colour' | 'neutral' | 'hidden';
  setCellStyle: (style: 'colour' | 'neutral' | 'hidden') => void;
}

interface TestSelection {
  setTool: (tool: 'pan' | 'box' | 'lasso') => void;
  cells: Uint32Array | null;
  busy: boolean;
  clear: () => void;
  saveSet: (name: string) => void;
  restore: (
    cells: Uint32Array | null,
    sets: { name: string; cells: Uint32Array }[],
    n: number,
  ) => void;
  sets: { id: number; name: string; cells: Uint32Array }[];
  select: (
    space: 'embedding' | 'spatial',
    name: string,
    polygon: [number, number][],
    mode: 'new' | 'add' | 'subtract' | 'intersect',
  ) => Promise<void>;
}

interface TestLod {
  budget: number;
  drawn: Record<
    'embedding' | 'spatial',
    { cells: Uint32Array; mode: 'sample' | 'view'; total: number } | null
  >;
  setBudget: (budget: number) => void;
}

interface TestSession {
  status: 'checking' | 'offered' | 'restoring' | 'on';
  savedAt: string | null;
  error: string | null;
}

interface TestSummaries {
  composition: Record<string, unknown> | null;
  expression: Record<string, unknown> | null;
  ranking: { auc: number[]; genes: string[]; caveat: string; exploratory: boolean } | null;
  job: { state: string; progress: number } | null;
}

declare global {
  interface Window {
    __tessellum?: {
      dataset: () => { status: string; run: string | null; info: { samples: string[] } | null };
      view: () => TestView;
      spatial: () => TestSpatial;
      selection: () => TestSelection;
      lod: () => TestLod;
      session: () => TestSession;
      summaries: () => TestSummaries;
      images: () => TestImages;
      channels: () => {
        images: Record<
          string,
          {
            channels: Record<string, Record<string, unknown>>;
            solo: string | null;
            stains: Record<
              string,
              { colour?: string; range?: [number, number]; vector?: number[] | null }
            >;
            other: string[];
            background: number[] | null;
          }
        >;
        opacities: Record<string, number>;
        setChannel: (image: string, channel: string, change: object) => void;
        setType: (image: string, type: string) => void;
        setView: (image: string, view: string) => void;
        setStain: (image: string, stain: string, change: object) => void;
        setOther: (image: string, names: string[]) => void;
        setBackground: (image: string, background: number[] | null) => void;
      };
      workflow: () => { steps: unknown[] };
      layout: () => {
        left_tab: string;
        centre: string;
        step?: string | null;
        left_width: number;
        right_width: number;
        code_height: number;
        left_open: boolean;
        right_open: boolean;
        code_open: boolean;
        theme: string;
      };
      frames: () => number;
    };
  }
}
