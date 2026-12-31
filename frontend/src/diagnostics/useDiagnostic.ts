import { useEffect, useState } from 'react';

import { fetchDiagnostic, type Diagnostic } from '../api/client';

/** The last diagnostic asked for of each step; its plots and its checks are in two places. */
const latest = new Map<string, { finished: string; found: Promise<Diagnostic> }>();

export function askDiagnostic(run: string, step: string, finished: string): Promise<Diagnostic> {
  const key = `${run}/${step}`;
  const known = latest.get(key);
  if (known?.finished === finished) return known.found;
  const found = fetchDiagnostic(run, step);
  latest.set(key, { finished, found });
  // A request that failed may be tried again.
  found.catch(() => latest.get(key)?.found === found && latest.delete(key));
  return found;
}

/**
 * The diagnostic of a finished step, null until it is read.
 *
 * Give the component that uses it a new key when the step is run again.
 */
export function useDiagnostic(run: string, step: string, finished: string) {
  const [diagnostic, setDiagnostic] = useState<Diagnostic | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    askDiagnostic(run, step, finished).then(
      (found) => current && setDiagnostic(found),
      (problem: unknown) =>
        current && setError(problem instanceof Error ? problem.message : String(problem)),
    );
    return () => {
      current = false;
    };
  }, [run, step, finished]);
  return { diagnostic, error };
}
