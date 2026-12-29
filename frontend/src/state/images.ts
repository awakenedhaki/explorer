/** The images added to the open run, where they lie, and placing one by landmarks. */
import { create } from 'zustand';

import {
  cancelJob,
  fetchImages,
  fetchJob,
  fetchTransforms,
  fitLandmarks,
  parseMatrix,
  putTransform,
  startImage,
  type JobStatus,
  type Transform,
} from '../api/client';
import {
  addPoint,
  complete,
  movePoint,
  NEEDED,
  placeImage,
  type FitResult,
  type FromLandmarks,
  type FromMatrix,
  type Model,
  type Pair,
  type RunImageInfo,
  type ShownImage,
  type Side,
} from '../lib/landmarks';
import type { Point } from '../lib/imageTiles';
import { useRegions } from './regions';
import { useSelection } from './selection';
import { useSpatial } from './spatial';
import type { Camera } from './view';
import { useWorkflow } from './workflow';

const POLL_MS = 400;

/** An image being placed on a sample. */
export interface Placing {
  image: RunImageInfo;
  sample: string;
  model: Model;
  mirrored: boolean;
  pairs: Pair[];
  /** The fit to the pairs as they are now; null while there is none. */
  fit: FitResult | null;
  /** Why there is no fit, when there are enough pairs. */
  problem: string | null;
}

interface ImagesState {
  images: RunImageInfo[];
  transforms: Transform[];
  /** The image being copied into the run. */
  job: JobStatus | null;
  /** The added image shown under the cells; null for the sample's own. */
  shown: string | null;
  placing: Placing | null;
  /** The camera of the image pane. */
  camera: Camera | null;
  /** Read the run's images and transforms again. */
  load: () => Promise<void>;
  add: (path: string, name: string) => Promise<void>;
  cancel: () => Promise<void>;
  show: (name: string | null) => void;
  /** Place an image by a matrix from a file. */
  readMatrix: (name: string, sample: string, file: File) => Promise<void>;
  save: (name: string, sample: string, origin: FromLandmarks | FromMatrix) => Promise<void>;
  /** Start landmarks for an image, from those it has. */
  place: (name: string, sample: string) => void;
  setFit: (model: Model, mirrored: boolean) => void;
  addPoint: (side: Side, at: Point) => void;
  movePoint: (i: number, side: Side, at: Point) => void;
  removePair: (i: number) => void;
  /** Keep the fit with the run, and stop placing. */
  finish: () => Promise<void>;
  stop: () => void;
  setCamera: (camera: Camera) => void;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function openRun(): string {
  const run = useWorkflow.getState().run?.name;
  if (run === undefined) throw new Error('open a run first');
  return run;
}

export const useImages = create<ImagesState>((set, get) => {
  /** Latest-wins guard for fitting. */
  let fitSeq = 0;

  async function load(): Promise<void> {
    const run = useWorkflow.getState().run?.name;
    if (run === undefined) return;
    const [images, transforms] = await Promise.all([fetchImages(run), fetchTransforms(run)]);
    if (useWorkflow.getState().run?.name === run) set({ images, transforms });
  }

  async function poll(id: string): Promise<void> {
    const { attempt } = useWorkflow.getState();
    await attempt(async () => {
      const job = await fetchJob(id);
      if (get().job?.id !== id) return;
      if (job.state === 'done') {
        await load();
        set({ job: null });
        return;
      }
      set({ job });
      if (job.state === 'queued' || job.state === 'running') {
        window.setTimeout(() => void poll(id), POLL_MS);
      }
    });
  }

  /** Change what is being placed, and fit again. */
  async function change(next: Partial<Placing>): Promise<void> {
    const before = get().placing;
    if (before === null) return;
    const seq = ++fitSeq;
    const placing = { ...before, ...next };
    const landmarks = complete(placing.pairs);
    if (landmarks.length < NEEDED[placing.model]) {
      set({ placing: { ...placing, fit: null, problem: null } });
      return;
    }
    set({ placing });
    const { model, mirrored } = placing;
    let found: Pick<Placing, 'fit' | 'problem'>;
    try {
      const fit = await fitLandmarks({ kind: 'landmarks', model, mirrored, landmarks });
      found = { fit, problem: null };
    } catch (error) {
      found = { fit: null, problem: message(error) };
    }
    const now = get().placing;
    if (seq === fitSeq && now !== null) set({ placing: { ...now, ...found } });
  }

  useWorkflow.subscribe(({ run }, previous) => {
    if (run?.name === previous.run?.name) return;
    set({ images: [], transforms: [], job: null, shown: null, placing: null });
    void useWorkflow.getState().attempt(load);
  });

  return {
    images: [],
    transforms: [],
    job: null,
    shown: null,
    placing: null,
    camera: null,

    load,
    add: async (path, name) => {
      const job = await startImage(openRun(), path, name);
      set({ job });
      void poll(job.id);
    },
    cancel: async () => {
      const { job } = get();
      if (job !== null) await cancelJob(job.id);
    },
    show: (shown) => set({ shown }),
    readMatrix: async (name, sample, file) => {
      await get().save(name, sample, await parseMatrix(file.name, await file.text()));
    },
    save: async (name, sample, origin) => {
      const saved = await putTransform(openRun(), name, { sample, origin });
      set({
        transforms: [...get().transforms.filter((t) => t.name !== name), saved],
        // To check it over the cells.
        shown: get().images.some((image) => image.name === name) ? name : get().shown,
      });
      useSpatial.getState().setShowImage(true);
      await useWorkflow.getState().refresh(); // steps that used the old one are stale
    },

    place: (name, sample) => {
      const image = get().images.find((i) => i.name === name);
      if (image === undefined) return;
      // The clicks are for landmarks now.
      useSelection.getState().setTool('pan');
      void useRegions.getState().setTool(null);
      const origin = get().transforms.find((t) => t.name === name && t.sample === sample)?.origin;
      const from = origin?.kind === 'landmarks' ? origin : null;
      set({
        camera: null,
        placing: {
          image,
          sample,
          model: from?.model ?? 'similarity',
          mirrored: from?.mirrored ?? false,
          pairs: from?.landmarks ?? [],
          fit: null,
          problem: null,
        },
      });
      void change({});
    },
    setFit: (model, mirrored) => void change({ model, mirrored }),
    addPoint: (side, at) => {
      const { placing } = get();
      if (placing) void change({ pairs: addPoint(placing.pairs, side, at) });
    },
    movePoint: (i, side, at) => {
      const { placing } = get();
      if (placing) void change({ pairs: movePoint(placing.pairs, i, side, at) });
    },
    removePair: (i) => {
      const { placing } = get();
      if (placing) void change({ pairs: placing.pairs.filter((_, j) => j !== i) });
    },
    finish: async () => {
      const { placing } = get();
      if (placing === null) return;
      const { image, sample, model, mirrored, pairs } = placing;
      const landmarks = complete(pairs);
      await get().save(image.name, sample, { kind: 'landmarks', model, mirrored, landmarks });
      set({ placing: null });
    },
    stop: () => set({ placing: null }),
    setCamera: (camera) => set({ camera }),
  };
});

/** The image to draw under a sample's cells: its own, or one that was added. */
export function shownImage(
  {
    images,
    transforms,
    shown,
    placing,
  }: Pick<ImagesState, 'images' | 'transforms' | 'shown' | 'placing'>,
  sample: string | null,
  own: ShownImage | null,
): ShownImage | null {
  const run = useWorkflow.getState().run?.name;
  const image = images.find((i) => i.name === shown);
  if (sample === null || image === undefined || run === undefined) return own;
  const draft = placing?.image.name === shown ? placing.fit?.matrix : undefined;
  const saved = transforms.find((t) => t.name === shown && t.sample === sample)?.matrix;
  const matrix = draft ?? saved;
  return matrix ? placeImage(image, matrix, run, sample) : own;
}
