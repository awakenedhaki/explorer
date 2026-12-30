/** Whether the analysis engine answers, and still lets this page in. */
import { create } from 'zustand';

import { onContact, ping } from '../api/client';

export const RETRY_MS = 3_000;

export const useEngine = create<{ status: 'starting' | 'ready' | 'lost'; refused: boolean }>(
  () => ({ status: 'starting', refused: false }),
);

let timer: number | undefined;

// Requests tell; only when one was not answered is the engine asked again.
onContact((answered, refused) => {
  useEngine.setState({ status: answered ? 'ready' : 'lost' });
  // Access does not come back: only opening the app again gives a new token.
  if (refused) useEngine.setState({ refused: true });
  window.clearTimeout(timer);
  if (!answered) timer = window.setTimeout(() => void ping(), RETRY_MS);
});
