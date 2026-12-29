import { Button, FileUploaderButton, InlineNotification, Modal } from '@carbon/react';
import { useId, useState } from 'react';

import type { OpenedLandmarks } from '../api/client';
import { complete, type FromLandmarks } from '../lib/landmarks';
import { useImages, type Placing } from '../state/images';
import { useWorkflow } from '../state/workflow';

const FORMS = { json: 'JSON', csv: 'CSV' } as const;

/** Download landmarks: as JSON for another user, or as CSV for other programs. */
export function ExportLandmarks({
  image,
  sample,
  origin,
}: {
  image: string;
  sample: string;
  origin: FromLandmarks;
}) {
  const exportLandmarks = useImages((s) => s.exportLandmarks);
  const attempt = useWorkflow((s) => s.attempt);
  const label = useId();
  return (
    <div className="landmark-actions" role="group" aria-labelledby={label}>
      <span id={label}>Export landmarks</span>
      {(['json', 'csv'] as const).map((form) => (
        <Button
          key={form}
          size="sm"
          kind="tertiary"
          disabled={origin.landmarks.length === 0}
          onClick={() => void attempt(() => exportLandmarks(image, sample, origin, form))}
        >
          {FORMS[form]}
        </Button>
      ))}
    </div>
  );
}

/** Export the landmarks of the image being placed, or open a file of them. */
export function LandmarkFiles({ placing }: { placing: Placing }) {
  const { readLandmarks, openLandmarks } = useImages();
  const attempt = useWorkflow((s) => s.attempt);
  /** Read, and waiting for an answer: it would replace the pairs there are. */
  const [waiting, setWaiting] = useState<OpenedLandmarks | null>(null);
  const { image, sample, model, mirrored, pairs, notes } = placing;
  const landmarks = complete(pairs);
  const count = (n: number) => `${n} ${n === 1 ? 'pair' : 'pairs'}`;
  return (
    <>
      {notes.map(({ kind, text }) => (
        <InlineNotification
          key={text}
          kind={kind}
          lowContrast
          hideCloseButton
          title="From the file"
          subtitle={text}
        />
      ))}
      <ExportLandmarks
        image={image.name}
        sample={sample}
        origin={{ kind: 'landmarks', model, mirrored, landmarks }}
      />
      <FileUploaderButton
        size="sm"
        buttonKind="tertiary"
        labelText="Open landmarks"
        accept={['.json', '.csv']}
        disableLabelChanges
        onChange={({ target }) => {
          const input = target as HTMLInputElement;
          const file = input.files?.[0];
          input.value = '';
          if (!file) return;
          void attempt(async () => {
            const opened = await readLandmarks(file);
            if (opened === null) return;
            if (useImages.getState().placing?.pairs.length) setWaiting(opened);
            else openLandmarks(opened);
          });
        }}
      />
      <Modal
        open={waiting !== null}
        size="xs"
        modalHeading="Replace the landmarks?"
        primaryButtonText="Replace"
        secondaryButtonText="Keep"
        onRequestSubmit={() => {
          if (waiting) openLandmarks(waiting);
          setWaiting(null);
        }}
        onRequestClose={() => setWaiting(null)}
      >
        <p>
          The file has {count(waiting?.landmarks.length ?? 0)}. They would replace the{' '}
          {count(pairs.length)} here. Nothing is saved until you choose Save.
        </p>
      </Modal>
    </>
  );
}
