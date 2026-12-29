import { Button, Dropdown, FileUploaderButton, NumberInput, TextInput } from '@carbon/react';
import { useState } from 'react';

import type { Transform } from '../api/client';
import { useDataset } from '../state/dataset';
import { useImages } from '../state/images';
import { useSpatial } from '../state/spatial';
import { useWorkflow } from '../state/workflow';
import { ImageControls } from './ImageControls';
import { JobProgress } from './JobProgress';
import { ExportLandmarks } from './LandmarkFiles';
import { LandmarkPanel } from './LandmarkPanel';

/** A name made from a file's, of the characters that names can have. */
const nameOf = (path: string) =>
  (path.split(/[\\/]/).pop() ?? '')
    .replace(/(\.ome)?\.tiff?$/i, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 64);

/** How a matrix from a file is used. */
function MatrixOptions({ id, transform }: { id: string; transform: Transform }) {
  const save = useImages((s) => s.save);
  const attempt = useWorkflow((s) => s.attempt);
  const { origin, name, sample } = transform;
  const saved = origin.kind === 'matrix' ? (origin.pixel_size ?? null) : null;
  const [size, setSize] = useState<number | null>(saved);
  if (origin.kind !== 'matrix') return null;
  return (
    <>
      <NumberInput
        id={`${id}-pixel-size`}
        size="sm"
        label="Pixel size (µm)"
        helperText="If the matrix leads to pixels but the cells are in µm. For Xenium Explorer: 0.2125. Leave empty if the units are the same."
        allowEmpty
        hideSteppers
        min={0}
        step={0.0001}
        value={size ?? ''}
        onChange={(_, { value }) => setSize(value === '' ? null : Number(value))}
        onBlur={() => {
          if (size !== saved) {
            void attempt(() => save(name, sample, { ...origin, pixel_size: size }));
          }
        }}
      />
      <Button
        size="sm"
        kind="tertiary"
        onClick={() =>
          void attempt(() => save(name, sample, { ...origin, inverted: !origin.inverted }))
        }
      >
        Invert
      </Button>
      <p className="summary-hint">
        {origin.inverted ? 'Inverted. ' : ''}Programs differ in the direction a matrix leads. If the
        image is not under the cells, invert it.
      </p>
    </>
  );
}

function describe(transform: Transform | undefined, sample: string): string {
  if (transform === undefined) return 'Not placed yet.';
  const how =
    transform.origin.kind === 'landmarks'
      ? `${transform.origin.landmarks.length} landmarks`
      : transform.origin.file;
  const where = transform.sample === sample ? '' : ` ${transform.sample}`;
  return `Placed on${where || ' this sample'} by ${how}.`;
}

/** Add other images of the tissue to the run, and place them on the sample. */
export function RunImages({ id }: { id: string }) {
  const { images, transforms, job, placing, add, cancel, place, readMatrix } = useImages();
  const attempt = useWorkflow((s) => s.attempt);
  const sample = useSpatial((s) => s.sample);
  const several = useDataset((s) => (s.info?.samples.length ?? 0) > 1);
  const [path, setPath] = useState('');
  const [typed, setTyped] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  if (sample === null) return null;
  if (placing !== null) {
    return (
      <fieldset className="param-group">
        <legend className="cds--label">
          Place {placing.image.name}
          {several && ` on ${placing.sample}`}
        </legend>
        <LandmarkPanel id={id} placing={placing} />
      </fieldset>
    );
  }
  const names = [...new Set([...images, ...transforms].map((x) => x.name))].sort();
  const name = chosen !== null && names.includes(chosen) ? chosen : (names[0] ?? null);
  const transform = transforms.find((t) => t.name === name);
  const newName = typed ?? nameOf(path);
  const copying = job?.state === 'queued' || job?.state === 'running';
  const matrix = (of: string, label: string, disabled: boolean) => (
    <FileUploaderButton
      size="sm"
      buttonKind="tertiary"
      labelText={label}
      accept={['.csv', '.json']}
      disableLabelChanges
      disabled={disabled}
      onChange={({ target }) => {
        const input = target as HTMLInputElement;
        const file = input.files?.[0];
        input.value = '';
        if (file) {
          void attempt(async () => {
            await readMatrix(of, sample, file);
            setChosen(of);
          });
        }
      }}
    />
  );
  return (
    <fieldset className="param-group run-images">
      <legend className="cds--label">Other images</legend>
      <p className="summary-hint">
        Place another image of the tissue, such as an H&amp;E slide, to see it under the cells or to
        use regions drawn on it.
      </p>
      {name !== null && (
        <>
          <Dropdown
            id={`${id}-name`}
            size="sm"
            titleText="Image"
            label="Choose"
            helperText={describe(transform, sample)}
            items={names}
            selectedItem={name}
            onChange={({ selectedItem }) => setChosen(selectedItem)}
          />
          {images.some((i) => i.name === name) ? (
            <Button size="sm" kind="tertiary" onClick={() => place(name, sample)}>
              {transform?.origin.kind === 'landmarks' ? 'Adjust landmarks' : 'Place by landmarks'}
            </Button>
          ) : (
            <p className="summary-hint">
              Only its matrix is known. That is enough for regions; add the image to check it.
            </p>
          )}
          {transform?.origin.kind === 'landmarks' && images.some((i) => i.name === name) && (
            <ExportLandmarks image={name} sample={transform.sample} origin={transform.origin} />
          )}
          {matrix(name, 'Place by a matrix', false)}
          {transform && <MatrixOptions key={transform.created} id={id} transform={transform} />}
          <ImageControls id={id} />
        </>
      )}
      <TextInput
        id={`${id}-path`}
        size="sm"
        labelText="Add an image"
        placeholder="/full/path/to/slide.tif"
        helperText="Where the TIFF or OME-TIFF is on the computer that runs this app. A copy is kept with the run."
        value={path}
        onChange={({ target }) => setPath(target.value)}
      />
      <TextInput
        id={`${id}-new-name`}
        size="sm"
        labelText="Name for it"
        value={newName}
        onChange={({ target }) => setTyped(target.value)}
      />
      <Button
        size="sm"
        kind="secondary"
        disabled={path.trim() === '' || newName === '' || copying}
        onClick={() =>
          void attempt(async () => {
            await add(path, newName);
            setChosen(newName);
            setPath('');
            setTyped(null);
          })
        }
      >
        Add
      </Button>
      {matrix(newName, 'Add only its matrix', newName === '')}
      {job && <JobProgress job={job} onCancel={() => void attempt(cancel)} />}
    </fieldset>
  );
}
