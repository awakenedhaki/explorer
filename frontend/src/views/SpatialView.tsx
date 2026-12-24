import { Dropdown, IconButton } from '@carbon/react';
import { Reset } from '@carbon/icons-react';
import { OrthographicView, type PickingInfo } from '@deck.gl/core';
import { ScatterplotLayer } from '@deck.gl/layers';
import { DataFilterExtension } from '@deck.gl/extensions';
import DeckGL, { type DeckGLRef } from '@deck.gl/react';
import { useMemo, useRef } from 'react';

import { MaximiseButton, type Maximising } from '../components/MaximiseButton';
import { SelectionOverlay } from '../components/SelectionOverlay';
import { Tooltip } from '../components/Tooltip';
import { scaleBar } from '../lib/scalebar';
import { useDataset } from '../state/dataset';
import { useSpatial } from '../state/spatial';
import { useView, type Camera } from '../state/view';
import { imageLayer } from './imageLayer';
import { useFittedCamera } from './useFittedCamera';

// y points down, so tissue appears as in its image.
const FILTER = new DataFilterExtension({ filterSize: 1 });
const VIEW = new OrthographicView({ id: 'spatial', flipY: true });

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
  const { ref, reset } = useFittedCamera(coords, fit, setCamera);
  const deck = useRef<DeckGLRef>(null);

  const data = useMemo(() => {
    if (!positions || !colours || positions.length / 2 !== colours.length / 4) return null;
    return {
      length: positions.length / 2,
      attributes: {
        getPosition: { value: positions, size: 2 },
        getFillColor: { value: colours, size: 4 },
        ...(visible ? { getFilterValue: { value: visible, size: 1 } } : {}),
      },
    };
  }, [positions, colours, visible]);

  // Spots and bins are sized in tissue units, so they keep their true size.
  const points =
    data && info
      ? [
          new ScatterplotLayer({
            id: 'points',
            data,
            radiusUnits: 'common',
            getRadius: info.radius,
            radiusMinPixels: 0.5,
            stroked: false,
            pickable: true,
            // Hidden categories are left out of drawing and picking.
            extensions: [FILTER],
            getFilterValue: 1,
            filterRange: [0.5, 1],
            parameters: { depthCompare: 'always' },
          }),
        ]
      : [];

  // The tissue image, when there is one, goes under the points.
  const layers = [...(image && showImage ? [imageLayer(image, imageOpacity)] : []), ...points];

  const onHover = (picked: PickingInfo) =>
    setHover(
      picked.index >= 0 && cells
        ? { view: 'spatial', index: cells[picked.index] as number, x: picked.x, y: picked.y }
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
              views={VIEW}
              viewState={camera}
              onViewStateChange={({ viewState: next }) => {
                const { target, zoom } = next as Camera;
                setCamera({ target, zoom });
              }}
              controller
              layers={layers}
              onHover={onHover}
              onAfterRender={markFrame}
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
        </div>
      )}
    </section>
  );
}
