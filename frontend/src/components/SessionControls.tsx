import { InlineNotification, Modal } from '@carbon/react';

import { useEngine } from '../state/engine';
import { useSession } from '../state/session';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Why the last save, restore or export failed. */
export function SessionError() {
  const error = useSession((s) => s.error);
  const refused = useEngine((s) => s.refused);
  // A refused page says so once, in the same place.
  if (error === null || refused) return null;
  return (
    <InlineNotification
      className="session-error"
      kind="error"
      lowContrast
      title="Error"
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
