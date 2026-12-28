import { Dropdown, IconButton } from '@carbon/react';
import { Reset } from '@carbon/icons-react';
import type { PickingInfo } from '@deck.gl/core';
import DeckGL, { type DeckGLRef } from '@deck.gl/react';
import { useRef } from 'react';

import { ExportMenu } from '../components/ExportMenu';
import { LandmarkMarkers } from '../components/LandmarkMarkers';
import { LodBadge } from '../components/LodBadge';
import { MaximiseButton, type Maximising } from '../components/MaximiseButton';
import { SelectionOverlay } from '../components/SelectionOverlay';
import { Tooltip } from '../components/Tooltip';
import type { Point } from '../lib/imageTiles';
import { scaleBar } from '../lib/scalebar';
import { useChannels } from '../state/channels';
import { useDataset } from '../state/dataset';
import { shownImage, useImages } from '../state/images';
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
  const { image: own, showImage, imageOpacity } = useSpatial();
  const added = useImages();
  const placing = added.placing !== null;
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
  const displays = useChannels((s) => s.images);
  const image = showImage ? shownImage(added, sample, own) : null;
  const layers = [
    ...spatialLayers(data, info, image, imageOpacity, image ? displays[image.source] : undefined),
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
              disabled={placing} // the landmarks are on this one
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
              controller={regions.drawing || placing ? { doubleClickZoom: false } : true}
              layers={layers}
              onHover={onHover}
              onClick={({ coordinate }) => {
                if (placing && !regions.drawing && coordinate) {
                  added.addPoint('sample', coordinate.slice(0, 2) as Point);
                }
              }}
              onAfterRender={() => data && markFrame()}
            />
          )}
          {placing && camera && size && (
            <LandmarkMarkers side="sample" camera={camera} size={size} />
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
