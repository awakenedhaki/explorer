import { Dropdown, IconButton } from '@carbon/react';
import { Reset } from '@carbon/icons-react';
import type { PickingInfo } from '@deck.gl/core';
import DeckGL, { type DeckGLRef } from '@deck.gl/react';
import { useRef } from 'react';

import { ExportMenu } from '../components/ExportMenu';
import { LodBadge } from '../components/LodBadge';
import { MaximiseButton, type Maximising } from '../components/MaximiseButton';
import { SelectionOverlay } from '../components/SelectionOverlay';
import { Tooltip } from '../components/Tooltip';
import { scaleBar } from '../lib/scalebar';
import { useDataset } from '../state/dataset';
import { useSpatial } from '../state/spatial';
import { useView, type Camera } from '../state/view';
import { spatialLayers, VIEWS } from './layers';
import { useRegionLayers } from './useRegionLayers';
import { useFittedCamera } from './useFittedCamera';
import { useLevelOfDetail } from './useLevelOfDetail';

const NO_SAMPLES: string[] = [];
const KIND_LABEL = { spots: 'spots', bins: 'bins', cells: 'cells' } as const;

/** Cells, spots or bins in tissue coordinates, coloured as the embedding. */
export function SpatialView(maximising: Maximising) {
  // Select the stable array; `?? []` in a selector makes a new one each render.
  const samples = useDataset((s) => s.info?.samples) ?? NO_SAMPLES;
  const { sample, info, coords, positions, colours, cells, visible, camera, error } = useSpatial();
  const { image, showImage, imageOpacity } = useSpatial();
  const { fit, setSample, setCamera, markFrame } = useSpatial();
  const setHover = useView((s) => s.setHover);
  const { ref, size, reset } = useFittedCamera(coords, fit, setCamera);
  const deck = useRef<DeckGLRef>(null);

  const { data, cells: drawnCells } = useLevelOfDetail(
    'spatial',
    { positions, colours, visible, cells },
    camera,
    size,
  );
  const regions = useRegionLayers(sample);
  const layers = [
    ...spatialLayers(data, info, showImage ? image : null, imageOpacity),
    ...regions.layers,
  ];

  const onHover = (picked: PickingInfo) =>
    setHover(
      picked.layer?.id === 'points' && picked.index >= 0 && drawnCells
        ? { view: 'spatial', index: drawnCells[picked.index] as number, x: picked.x, y: picked.y }
        : null,
    );

  const bar = camera && info ? scaleBar(camera.zoom, info.microns_per_unit ?? null) : null;

  return (
    <section className="view-pane" data-pane="spatial" aria-label="Spatial view">
      <div className="view-pane-header">
        <h2>Spatial{info ? ` (${KIND_LABEL[info.kind]})` : ''}</h2>
        {samples.length > 0 && (
          <>
            <Dropdown
              id="sample-picker"
              size="sm"
              titleText="Sample"
              hideLabel
              label="Choose a sample"
              items={samples}
              selectedItem={sample}
              onChange={({ selectedItem }) => selectedItem && void setSample(selectedItem)}
            />
            <IconButton kind="ghost" size="sm" label="Reset view" align="left" onClick={reset}>
              <Reset />
            </IconButton>
            <ExportMenu view="spatial" size={size} />
          </>
        )}
        <MaximiseButton view="spatial" {...maximising} />
      </div>
      {samples.length === 0 ? (
        <div className="view-placeholder">This dataset has no spatial coordinates.</div>
      ) : (
        <div className="view-canvas" ref={ref} data-testid="spatial-canvas">
          {camera && (
            <DeckGL
              ref={deck}
              views={VIEWS.spatial}
              viewState={camera}
              onViewStateChange={({ viewState: next }) => {
                const { target, zoom } = next as Camera;
                setCamera({ target, zoom });
              }}
              // A double click finishes an outline.
              controller={regions.drawing ? { doubleClickZoom: false } : true}
              layers={layers}
              onHover={onHover}
              onAfterRender={() => data && markFrame()}
            />
          )}
          {bar && (
            <div className="scale-bar" data-testid="scale-bar">
              <div className="scale-bar-line" style={{ width: bar.pixels }} />
              <span>{bar.label}</span>
            </div>
          )}
          {error && <div className="view-error">{error}</div>}
          <SelectionOverlay space="spatial" name={sample} deck={deck} />
          <Tooltip view="spatial" />
          <LodBadge view="spatial" />
        </div>
      )}
    </section>
  );
}
