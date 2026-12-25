/** The layer that draws and edits regions. Loaded when a tool is first chosen. */
import {
  DrawPolygonMode,
  EditableGeoJsonLayer,
  ModifyMode,
} from '@deck.gl-community/editable-layers';
import { COORDINATE_SYSTEM } from '@deck.gl/core';

import type { PolygonCollection } from '../lib/regions';
import type { RegionTool } from '../state/regions';

const MODES = { draw: DrawPolygonMode, hole: DrawPolygonMode, edit: ModifyMode };
const REFUSED: Record<string, string> = {
  overlaps: 'That outline crosses itself. Draw it again.',
  'intersects-existing-hole': 'That hole crosses another one.',
  'contains-or-contained-by-existing-hole': 'There is a hole there already.',
};
const HOLE_OUTSIDE = 'Draw the hole inside one region.';

interface Edit {
  editType: string;
  updatedData: unknown;
  editContext?: { reason?: string };
}

/**
 * The regions of a sample, to draw or edit.
 *
 * @param onEdit Takes the edited outlines; new ones are last.
 * @param onProblem Takes why an outline was not taken, or null.
 */
export function drawingLayer(
  tool: RegionTool,
  data: PolygonCollection,
  onEdit: (data: PolygonCollection) => void,
  onProblem: (problem: string | null) => void,
) {
  return new EditableGeoJsonLayer({
    // A new layer for each tool, so that none keeps a half-drawn outline.
    id: `drawing-${tool}`,
    data: data as never,
    mode: MODES[tool],
    modeConfig: { allowHoles: tool === 'hole' },
    selectedFeatureIndexes: tool === 'edit' ? data.features.map((_, i) => i) : [],
    coordinateSystem: COORDINATE_SYSTEM.CARTESIAN,
    pickable: true,
    pickingRadius: 8,
    lineWidthUnits: 'pixels',
    getLineWidth: 2,
    getLineColor: [15, 98, 254, 255],
    getFillColor: [15, 98, 254, 40],
    getTentativeLineColor: [15, 98, 254, 255],
    getTentativeFillColor: [15, 98, 254, 40],
    getTentativeLineWidth: 2,
    onEdit: ({ editType, updatedData, editContext }: Edit) => {
      const edited = updatedData as PolygonCollection;
      if (editType === 'invalidPolygon' || editType === 'invalidHole') {
        onProblem(REFUSED[editContext?.reason ?? ''] ?? HOLE_OUTSIDE);
      } else if (tool === 'hole' && editType === 'addFeature') {
        onProblem(HOLE_OUTSIDE);
      } else if (editType !== 'addTentativePosition' && editType !== 'cancelFeature') {
        onProblem(null);
        onEdit(edited);
      }
    },
  });
}
