import { Button, FileUploaderButton, InlineNotification, Modal } from '@carbon/react';
import { Download } from '@carbon/icons-react';

import { useSession } from '../state/session';

const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Download or open a session file, and when the session was last saved. */
export function SessionControls() {
  const { status, savedAt, download, open } = useSession();
  return (
    <div className="session-controls" role="group" aria-label="Session">
      <span role="status" data-testid="session-saved">
        {savedAt && `Session saved ${time.format(new Date(savedAt))}`}
      </span>
      <Button
        size="sm"
        kind="ghost"
        renderIcon={Download}
        disabled={status !== 'on'}
        onClick={() => void download()}
      >
        Download session
      </Button>
      <FileUploaderButton
        size="sm"
        buttonKind="ghost"
        labelText="Open session"
        accept={['.json']}
        disableLabelChanges
        disabled={status !== 'on'}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void open(file);
        }}
      />
    </div>
  );
}

/** Why the last save, restore or export failed. */
export function SessionError() {
  const error = useSession((s) => s.error);
  if (error === null) return null;
  return (
    <InlineNotification
      className="session-error"
      kind="error"
      lowContrast
      title="Session"
      subtitle={error}
      onCloseButtonClick={() => useSession.setState({ error: null })}
    />
  );
}

/** Offer the session saved the last time this dataset was open. */
export function SessionPrompt() {
  const { status, offered, restoreOffered, startFresh } = useSession();
  const sets = offered?.sets.length ?? 0;
  const when = offered?.saved_at ? ` on ${dateTime.format(new Date(offered.saved_at))}` : '';
  return (
    <Modal
      open={status === 'offered'}
      size="xs"
      modalHeading="Restore your last session?"
      primaryButtonText="Restore"
      secondaryButtonText="Start fresh"
      onRequestSubmit={() => void restoreOffered()}
      onRequestClose={startFresh}
    >
      <p>
        You last worked on this dataset{when}, with {sets} saved selection{' '}
        {sets === 1 ? 'set' : 'sets'}. If you start fresh, your next change replaces that session.
      </p>
    </Modal>
  );
}
