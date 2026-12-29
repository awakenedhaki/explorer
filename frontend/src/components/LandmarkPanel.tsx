import { Button, Dropdown, IconButton, InlineNotification, Toggle } from '@carbon/react';
import { TrashCan } from '@carbon/icons-react';

import type { Point } from '../lib/imageTiles';
import { NEEDED, type Model } from '../lib/landmarks';
import { useImages, type Placing } from '../state/images';
import { useSpatial } from '../state/spatial';
import { useWorkflow } from '../state/workflow';
import { LandmarkFiles } from './LandmarkFiles';

const MODELS: Record<Model, string> = {
  similarity: 'Turn, scale and shift',
  affine: 'Also stretch and shear',
};
const digits = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });

/** What to do next. */
function next({ pairs, fit, model }: Placing): string {
  const last = pairs[pairs.length - 1];
  if (last && !last.sample) return 'Now click the same place in the spatial view.';
  if (last && !last.image) return 'Now click the same place in the image.';
  if (!fit && pairs.length < NEEDED[model]) {
    return `Click a place you recognise in one view, then in the other. ${NEEDED[model]} pairs or more are needed.`;
  }
  return 'Drag a landmark to adjust it. Click both views to add another pair.';
}

/** The landmark pairs of the image being placed, and how well they fit. */
export function LandmarkPanel({ id, placing }: { id: string; placing: Placing }) {
  const { pairs, fit, problem, model, mirrored } = placing;
  const { setFit, addPoint, removePair, finish, stop, show, shown } = useImages();
  const attempt = useWorkflow((s) => s.attempt);
  const microns = useSpatial((s) => s.info?.microns_per_unit ?? null);
  const unit = microns === null ? '' : ' µm';
  const length = (value: number | null | undefined) =>
    value == null ? '–' : `${digits.format(value * (microns ?? 1))}${unit}`;
  // Pairs that are not complete come last, so the fit's order is the table's.
  const centres = () => {
    const image = useImages.getState().camera?.target;
    const sample = useSpatial.getState().camera?.target;
    if (image) addPoint('image', image.slice(0, 2) as Point);
    if (sample) addPoint('sample', sample.slice(0, 2) as Point);
  };
  return (
    <div className="landmark-panel" data-testid="landmark-panel">
      <p role="status">{next(placing)}</p>
      <Dropdown
        id={`${id}-model`}
        size="sm"
        titleText="The image may"
        label="Choose"
        helperText="Stretch only if the two are truly out of proportion. It needs more landmarks, spread wide."
        items={Object.keys(MODELS) as Model[]}
        itemToString={(item) => (item ? MODELS[item] : '')}
        selectedItem={model}
        onChange={({ selectedItem }) => selectedItem && setFit(selectedItem, mirrored)}
      />
      {model === 'similarity' && (
        <Toggle
          id={`${id}-mirrored`}
          size="sm"
          labelText="The image is a mirror image"
          toggled={mirrored}
          onToggle={(on) => setFit(model, on)}
        />
      )}
      {pairs.length > 0 && (
        <table className="landmark-table">
          <thead>
            <tr>
              <th scope="col">Pair</th>
              <th scope="col">Off by</th>
              <th scope="col">Without it</th>
              <th scope="col">
                <span className="cds--visually-hidden">Delete</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {pairs.map((_, i) => (
              <tr key={i} className={fit?.suspect === i ? 'suspect' : undefined}>
                <th scope="row">{i + 1}</th>
                <td>{fit?.exact ? '–' : length(fit?.residuals[i])}</td>
                <td>{length(fit?.leave_one_out[i])}</td>
                <td>
                  <IconButton
                    kind="ghost"
                    size="sm"
                    align="left"
                    label={`Delete pair ${i + 1}`}
                    onClick={() => removePair(i)}
                  >
                    <TrashCan />
                  </IconButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {fit && !fit.exact && (
        <>
          <p data-testid="landmark-rms">
            Overall error (root mean square): <strong>{length(fit.rms)}</strong>
          </p>
          <p className="summary-hint">
            “Without it” is how far a landmark is from where the others put it.
            {microns === null && ' Distances are in the units of the cell positions.'}
          </p>
        </>
      )}
      {fit?.exact && (
        <p className="summary-hint">
          {NEEDED[model]} pairs always fit exactly, so the error is not known. Add more.
        </p>
      )}
      {fit?.suspect != null && (
        <InlineNotification
          kind="warning"
          lowContrast
          hideCloseButton
          title={`Check pair ${fit.suspect + 1}`}
          subtitle="The others agree far better without it."
        />
      )}
      {fit?.try_mirrored && (
        <InlineNotification
          kind="warning"
          lowContrast
          hideCloseButton
          title="Mirror image?"
          subtitle={`The landmarks fit much better ${mirrored ? 'without mirroring' : 'if the image is mirrored'}.`}
        />
      )}
      {problem && (
        <InlineNotification
          kind="error"
          lowContrast
          hideCloseButton
          title="No fit"
          subtitle={problem}
        />
      )}
      <Toggle
        id={`${id}-preview`}
        size="sm"
        labelText="Show it under the cells"
        disabled={fit === null}
        toggled={shown === placing.image.name}
        onToggle={(on) => {
          show(on ? placing.image.name : null);
          if (on) useSpatial.getState().setShowImage(true);
        }}
      />
      <Button size="sm" kind="ghost" onClick={centres}>
        Add a pair at the middle of both views
      </Button>
      <LandmarkFiles placing={placing} />
      <div className="landmark-actions">
        <Button size="sm" disabled={fit === null} onClick={() => void attempt(finish)}>
          Save
        </Button>
        <Button size="sm" kind="secondary" onClick={stop}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
