import { PolygonLayer } from '@deck.gl/layers';
import { useEffect, useMemo, useState } from 'react';

import { toCollection, withEdits, type DrawnRegion } from '../lib/regions';
import { shownOutlines, useRegions } from '../state/regions';
import { useView } from '../state/view';
import { useWorkflow } from '../state/workflow';
import { regionLayers } from './layers';

const NONE: DrawnRegion[] = [];

/** Put edited regions in the regions step's form. */
function setDrawn(drawn: DrawnRegion[]): void {
  const { forms, setForm } = useWorkflow.getState();
  const form = forms.regions;
  if (form) setForm('regions', { ...form, params: { ...form.params, drawn } });
}

/** Regions over a sample: those the run used, and those being drawn. */
export function useRegionLayers(sample: string | null) {
  const run = useWorkflow((s) => s.run?.name ?? null);
  const finished = useWorkflow(
    (s) => s.run?.steps.find((step) => step.name === 'regions')?.finished ?? null,
  );
  const drawn = useWorkflow((s) =>
    s.run === null ? NONE : ((s.forms.regions?.params.drawn as DrawnRegion[] | undefined) ?? NONE),
  );
  const dark = useView((s) => s.dark);
  const { tool, outlines, showOutlines, load } = useRegions();
  const [drawing, setDrawing] = useState<typeof import('./drawing') | null>(null);

  useEffect(() => {
    load(finished === null ? null : run, sample).catch((problem: unknown) =>
      useWorkflow.setState({ error: problem instanceof Error ? problem.message : String(problem) }),
    );
  }, [run, finished, sample, load]);

  useEffect(() => {
    if (tool !== null && drawing === null) void import('./drawing').then(setDrawing);
  }, [tool, drawing]);

  const used = useMemo(
    () => regionLayers(shownOutlines(sample), dark),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- what shownOutlines reads
    [sample, dark, outlines, showOutlines],
  );
  const own = useMemo(() => {
    if (sample === null || (drawn.length === 0 && tool === null)) return [];
    const data = toCollection(drawn, sample);
    if (tool !== null && drawing !== null) {
      return [
        drawing.drawingLayer(
          tool,
          data,
          ({ features }) => setDrawn(withEdits(drawn, sample, features)),
          (problem) => useRegions.setState({ problem }),
        ),
      ];
    }
    return [
      new PolygonLayer<(typeof data.features)[number]>({
        id: 'drawn',
        data: data.features,
        getPolygon: (feature) => feature.geometry.coordinates,
        getLineColor: [15, 98, 254],
        getLineWidth: 2,
        lineWidthUnits: 'pixels',
        filled: false,
      }),
    ];
  }, [sample, drawn, tool, drawing]);
  return { layers: tool === null ? [...own, ...used] : [...used, ...own], drawing: tool !== null };
}
