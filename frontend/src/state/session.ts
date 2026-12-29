/**
 * Saving and restoring what the interface shows.
 *
 * The other stores hold the state; this one reads it into a `Session`, saves
 * it through the backend 5 s after the last change, and puts one back.
 */
import { create } from 'zustand';

import {
  exportAnnotations,
  exportCells,
  getSession,
  putSession,
  type Session,
} from '../api/client';
import { decodeCells, encodeCells } from '../lib/bitmask';
import { downloadBlob, fileName } from '../lib/download';
import { restoreDisplays, savedDisplays, useChannels } from './channels';
import { useDataset } from './dataset';
import { useImages } from './images';
import { useLayout } from './layout';
import { imageOn, keyOf } from './imageSwitch';
import { useSelection, type SelectionSet } from './selection';
import { useSpatial } from './spatial';
import { useView } from './view';
import { useWorkflow } from './workflow';

export const AUTOSAVE_MS = 5_000;

interface SessionState {
  /** Nothing is saved until the user has answered an offered session. */
  status: 'checking' | 'offered' | 'restoring' | 'on';
  offered: Session | null;
  /** When the session was last saved or restored, as an ISO time. */
  savedAt: string | null;
  /** Whether there are changes that are not saved yet. */
  unsaved: boolean;
  error: string | null;
  /** Look for a session saved for this dataset, and offer it. */
  start: () => Promise<void>;
  restoreOffered: () => Promise<void>;
  startFresh: () => void;
  /** Save now, and download the session file. */
  download: () => Promise<void>;
  open: (file: File) => Promise<void>;
  /** Save changes that are waiting to be saved. */
  flush: () => Promise<void>;
  exportSet: (set: SelectionSet) => Promise<void>;
  exportSets: () => Promise<void>;
  /** Run an action, showing its error if it fails. */
  attempt: (action: () => Promise<unknown>) => Promise<void>;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function datasetInfo() {
  const { info } = useDataset.getState();
  if (info === null) throw new Error('no dataset is open');
  return info;
}

function encodeSets(sets: SelectionSet[], n: number) {
  return Promise.all(
    sets.map(async ({ name, cells }) => ({ name, cells: await encodeCells(cells, n) })),
  );
}

/** The interface's state as a session. */
async function snapshot(): Promise<Session> {
  const { checksum, n_obs } = datasetInfo();
  const view = useView.getState();
  const spatial = useSpatial.getState();
  const { cells, sets } = useSelection.getState();
  return {
    schema_version: 1,
    dataset_checksum: checksum,
    run: useDataset.getState().run,
    embedding: { name: view.embedding, camera: view.camera },
    spatial: {
      sample: spatial.sample,
      camera: spatial.camera,
      show_image: spatial.showImage,
      image_opacity: spatial.imageOpacity,
      image: keyOf(imageOn()),
      images: savedDisplays(),
      cells: spatial.cellStyle,
    },
    colouring: {
      kind: view.colourKind,
      name: view.colourBy,
      layer: view.layer,
      colour_map: view.colourMap,
      value_range: view.range && [view.range.min, view.range.max],
      zeros_grey: view.zerosGrey,
      hidden: view.categories.filter((_, code) => view.hidden[code]),
    },
    point_size: view.pointSize,
    opacity: view.opacity,
    selection: cells && (await encodeCells(cells, n_obs)),
    sets: await encodeSets(sets, n_obs),
    layout: useLayout.getState().layout,
  };
}

/** Show a session the backend has accepted for this dataset. */
async function apply(session: Session): Promise<void> {
  const { n_obs } = datasetInfo();
  const cells = session.selection ? await decodeCells(session.selection, n_obs) : null;
  const sets = await Promise.all(
    session.sets.map(async (s) => ({ name: s.name, cells: await decodeCells(s.cells, n_obs) })),
  );
  // First, since the views may show the run's outputs.
  await useWorkflow.getState().open(session.run ?? null);
  if (session.layout) useLayout.getState().change(session.layout);
  const { image, images } = session.spatial;
  if (image?.added) await useImages.getState().load();
  useImages.getState().show(image?.added ? image.name : null);
  restoreDisplays(images);
  await Promise.all([
    useView.getState().restore(session),
    useSpatial.getState().restore(session.spatial),
  ]);
  useSelection.getState().restore(cells, sets, n_obs);
  const problem = useView.getState().error ?? useSpatial.getState().error;
  if (problem !== null) throw new Error(`Part of the session could not be restored: ${problem}`);
}

/** Everything a session holds; a change in any entry is saved. */
function watched(): unknown[] {
  const view = useView.getState();
  const spatial = useSpatial.getState();
  const channels = useChannels.getState();
  const { cells, sets } = useSelection.getState();
  return [
    useDataset.getState().run,
    ...[view.embedding, view.camera, view.colourBy, view.colourKind, view.layer, view.colourMap],
    ...[view.range, view.zerosGrey, view.hidden, view.pointSize, view.opacity],
    ...[spatial.sample, spatial.camera, spatial.showImage, spatial.imageOpacity],
    ...[spatial.image?.source, spatial.cellStyle, useImages.getState().shown],
    ...[channels.images, channels.opacities],
    ...[cells, sets, useLayout.getState().layout],
  ];
}

/** Whether the first view has loaded; until then, changes are not the user's. */
function settled(): boolean {
  const info = useDataset.getState().info;
  if (info === null) return false;
  const spatialReady = info.samples.length === 0 || useSpatial.getState().firstFrameAt !== null;
  const embeddingReady = info.embeddings.length === 0 || useView.getState().firstFrameAt !== null;
  return embeddingReady && spatialReady;
}

export const useSession = create<SessionState>((set, get) => {
  /** What was watched last; null until the first view has settled. */
  let last: unknown[] | null = null;
  let timer: number | undefined;

  async function save(): Promise<Session> {
    window.clearTimeout(timer);
    timer = undefined;
    const saved = await putSession(await snapshot());
    // A change made meanwhile has started the timer again.
    set({ savedAt: saved.saved_at ?? null, unsaved: timer !== undefined, error: null });
    return saved;
  }

  function noticeChanges() {
    if (get().status !== 'on') return;
    if (last === null && !settled()) return;
    const now = watched();
    const changed = last !== null && now.some((value, i) => !Object.is(value, last?.[i]));
    last = now;
    if (!changed) return;
    set({ unsaved: true });
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void attempt(save), AUTOSAVE_MS);
  }
  useDataset.subscribe(noticeChanges);
  useView.subscribe(noticeChanges);
  useSpatial.subscribe(noticeChanges);
  useChannels.subscribe(noticeChanges);
  useImages.subscribe(noticeChanges);
  useSelection.subscribe(noticeChanges);
  useLayout.subscribe(noticeChanges);

  async function attempt(action: () => Promise<unknown>) {
    set({ error: null });
    try {
      await action();
    } catch (error) {
      set({ error: message(error) });
    }
  }

  async function restore(session: Session) {
    window.clearTimeout(timer);
    timer = undefined;
    set({ status: 'restoring', offered: null, savedAt: session.saved_at ?? null, unsaved: false });
    try {
      await apply(session);
    } finally {
      last = watched(); // restoring is not a change to save
      set({ status: 'on' });
    }
  }

  return {
    status: 'checking',
    offered: null,
    savedAt: null,
    unsaved: false,
    error: null,
    attempt,

    start: () =>
      attempt(async () => {
        try {
          const offered = await getSession();
          set(offered === null ? { status: 'on' } : { status: 'offered', offered });
        } catch (error) {
          set({ status: 'on' });
          throw error;
        }
        noticeChanges();
      }),
    restoreOffered: () =>
      attempt(async () => {
        const { offered } = get();
        if (offered !== null) await restore(offered);
      }),
    startFresh: () => {
      set({ status: 'on', offered: null });
      noticeChanges();
    },

    download: () =>
      attempt(async () => {
        const text = JSON.stringify(await save(), null, 2);
        const blob = new Blob([text], { type: 'application/json' });
        downloadBlob(blob, `${fileName(datasetInfo().name)}.session.json`);
      }),
    open: (file) =>
      attempt(async () => {
        let session: Session;
        try {
          session = JSON.parse(await file.text()) as Session;
        } catch {
          throw new Error(`${file.name} is not a session file`);
        }
        // The backend checks its form and that it belongs to this dataset.
        await restore(await putSession(session));
      }),

    flush: async () => {
      if (timer !== undefined) await attempt(save);
    },

    exportSet: ({ name, cells }) =>
      attempt(async () => {
        const encoded = await encodeCells(cells, datasetInfo().n_obs);
        downloadBlob(await exportCells({ name, cells: encoded }), `${fileName(name)}.csv`);
      }),
    exportSets: () =>
      attempt(async () => {
        const { name, n_obs } = datasetInfo();
        const sets = await encodeSets(useSelection.getState().sets, n_obs);
        downloadBlob(await exportAnnotations(sets), `${fileName(name)}.annotations.csv`);
      }),
  };
});
