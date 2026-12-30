import { Dropdown, IconButton } from '@carbon/react';
import { Reset } from '@carbon/icons-react';
import type { PickingInfo } from '@deck.gl/core';
import DeckGL, { type DeckGLRef } from '@deck.gl/react';
import { useEffect, useRef, type KeyboardEvent } from 'react';

import { ExportMenu } from '../components/ExportMenu';
import { LandmarkMarkers } from '../components/LandmarkMarkers';
import { LodBadge } from '../components/LodBadge';
import { MaximiseButton, type Maximising } from '../components/MaximiseButton';
import { BoxOverlay } from '../components/BoxOverlay';
import { SelectionOverlay } from '../components/SelectionOverlay';
import { usePicking, whilePicking } from '../state/picking';
import { Tooltip } from '../components/Tooltip';
import { ViewWaiting } from '../components/ViewWaiting';
import type { Point } from '../lib/imageTiles';
import { scaleBar } from '../lib/scalebar';
import { displayOf, onChannelKey, useChannels } from '../state/channels';
import { useDataset } from '../state/dataset';
import { useImages } from '../state/images';
import { imageOn, opacityOf, turnBack } from '../state/imageSwitch';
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
  const loaded = useDataset((s) => s.info !== null);
  const failed = useDataset((s) => s.status === 'error');
  const spatial = useSpatial();
  const { sample, info, coords, positions, colours, cells, visible, camera, error } = spatial;
  const added = useImages();
  const placing = added.placing !== null;
  const { fit, setSample, setCamera, markFrame } = spatial;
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
  const channels = useChannels();
  const target = usePicking((s) => s.target);
  const image = imageOn(spatial, added);
  const { loadRanges } = channels;
  const shares = image?.kind === 'channels' && image.run === undefined ? image.source : null;
  useEffect(() => {
    if (shares !== null) void loadRanges(shares);
  }, [shares, loadRanges]);
  const layers = [
    ...spatialLayers(
      data,
      info,
      image,
      opacityOf(image, channels, spatial),
      image ? whilePicking(displayOf(channels, image), image, target) : undefined,
      spatial.cellStyle,
    ),
    ...regions.layers,
  ];

  const onHover = (picked: PickingInfo) =>
    setHover(
      picked.layer?.id === 'points' && picked.index >= 0 && drawnCells
        ? { view: 'spatial', index: drawnCells[picked.index] as number, x: picked.x, y: picked.y }
        : null,
    );

  const onKey = (event: KeyboardEvent) => {
    onChannelKey(event, image);
    const { key, ctrlKey, metaKey, altKey, repeat } = event;
    if (ctrlKey || metaKey || altKey || repeat) return;
    if (key.toLowerCase() === 'i') void turnBack();
  };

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
      {!loaded ? (
        <ViewWaiting failed={failed} />
      ) : samples.length === 0 ? (
        <div className="view-placeholder">This dataset has no spatial coordinates.</div>
      ) : (
        <div
          className="view-canvas"
          ref={ref}
          data-testid="spatial-canvas"
          role="group"
          aria-label="Tissue. Keys 1 to 8 show or hide channels, or choose a stain. I goes to the image before."
          tabIndex={0}
          onKeyDown={onKey}
        >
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
          <BoxOverlay image={image} camera={camera} size={size} />
          <Tooltip view="spatial" />
          <LodBadge view="spatial" />
        </div>
      )}
    </section>
  );
}
