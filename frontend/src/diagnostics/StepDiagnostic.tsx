import { CHARTS } from './registry';
import { useDiagnostic } from './useDiagnostic';

interface Props {
  run: string;
  step: string;
  /** When the step finished. */
  finished: string;
}

/** The plots of a finished step. Give it a new key when the step is run again. */
export function StepDiagnostic({ run, step, finished }: Props) {
  const { diagnostic, error } = useDiagnostic(run, step, finished);
  const Chart = CHARTS[step];
  if (error !== null) return <p className="selection-error">{error}</p>;
  // Each chart knows the shape its own step writes.
  return Chart && diagnostic !== null ? <Chart data={diagnostic.data as never} /> : null;
}
