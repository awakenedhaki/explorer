import { create } from 'zustand';

import { selectCells, type SelectionRequest } from '../api/client';
import {
  combine,
  fromMask,
  keepVisible,
  MAX_SETS,
  toMask,
  type Mode,
  type Point,
} from '../lib/selection';
import { useDataset } from './dataset';
import { useView } from './view';

export type Tool = 'pan' | 'box' | 'lasso';

export interface SelectionSet {
  id: number;
  name: string;
  cells: Uint32Array;
}

interface SelectionState {
  tool: Tool;
  /** The toolbar mode; Shift and Alt override it for one drag. */
  mode: Mode;
  /** 1 per selected cell; null when nothing is selected. */
  mask: Uint8Array | null;
  /** Selected cells, sorted. */
  cells: Uint32Array | null;
  sets: SelectionSet[];
  busy: boolean;
  error: string | null;
  setTool: (tool: Tool) => void;
  setMode: (mode: Mode) => void;
  /** Ask the backend for the cells inside `polygon`, then combine. */
  select: (
    space: SelectionRequest['space'],
    name: string,
    polygon: readonly Point[],
    mode: Mode,
  ) => Promise<void>;
  clear: () => void;
  saveSet: (name: string) => void;
  renameSet: (id: number, name: string) => void;
  deleteSet: (id: number) => void;
  recallSet: (id: number) => void;
  /** Replace the selection and the sets with a session's. */
  restore: (
    cells: Uint32Array | null,
    sets: { name: string; cells: Uint32Array }[],
    n: number,
  ) => void;
}

/** Cells not hidden by a category filter; null when none are hidden. */
function visibleCells(): Uint8Array | null {
  const { codes, hidden } = useView.getState();
  if (codes === null || !hidden.some(Boolean)) return null;
  const visible = new Uint8Array(codes.length);
  for (let i = 0; i < codes.length; i++) visible[i] = hidden[codes[i] as number] ? 0 : 1;
  return visible;
}

let nextSetId = 1;
let selectSeq = 0;

export const useSelection = create<SelectionState>((set, get) => {
  function apply(mask: Uint8Array | null) {
    const cells = mask === null ? null : fromMask(mask);
    set({ mask, cells });
    useView.getState().setSelected(mask);
  }

  return {
    tool: 'pan',
    mode: 'new',
    mask: null,
    cells: null,
    sets: [],
    busy: false,
    error: null,

    setTool: (tool) => set({ tool }),
    setMode: (mode) => set({ mode }),

    select: async (space, name, polygon, mode) => {
      const n = useDataset.getState().info?.n_obs ?? 0;
      const seq = ++selectSeq;
      set({ busy: true, error: null });
      try {
        const found = await selectCells(
          { space, name, polygon: polygon.map(([x, y]) => [x, y]) },
          useDataset.getState().run,
        );
        if (seq !== selectSeq) return;
        // Hidden cells cannot be selected.
        const incoming = keepVisible(toMask(found, n), visibleCells());
        apply(combine(get().mask, incoming, mode));
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) });
      } finally {
        if (seq === selectSeq) set({ busy: false });
      }
    },

    clear: () => apply(null),

    saveSet: (name) => {
      const { cells, sets } = get();
      if (cells === null || sets.length >= MAX_SETS) return;
      set({ sets: [...sets, { id: nextSetId++, name, cells }] });
    },
    renameSet: (id, name) =>
      set({ sets: get().sets.map((s) => (s.id === id ? { ...s, name } : s)) }),
    deleteSet: (id) => set({ sets: get().sets.filter((s) => s.id !== id) }),
    recallSet: (id) => {
      const saved = get().sets.find((s) => s.id === id);
      const n = useDataset.getState().info?.n_obs ?? 0;
      if (saved) apply(toMask(saved.cells, n));
    },
    restore: (cells, sets, n) => {
      selectSeq++; // a request still running is out of date
      set({ sets: sets.map((s) => ({ id: nextSetId++, ...s })), busy: false, error: null });
      apply(cells && toMask(cells, n));
    },
  };
});
