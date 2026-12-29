/** Whether the analysis engine answers. */
import { create } from 'zustand';

import { onContact, ping } from '../api/client';

export const RETRY_MS = 3_000;

export const useEngine = create<{ status: 'starting' | 'ready' | 'lost' }>(() => ({
  status: 'starting',
}));

let timer: number | undefined;

// Requests tell; only when one was not answered is the engine asked again.
onContact((answered) => {
  useEngine.setState({ status: answered ? 'ready' : 'lost' });
  window.clearTimeout(timer);
  if (!answered) timer = window.setTimeout(() => void ping(), RETRY_MS);
});
