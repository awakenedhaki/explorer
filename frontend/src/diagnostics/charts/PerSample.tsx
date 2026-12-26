import { useState, type ReactNode } from 'react';

import { useReport } from '../../report/context';
import { SamplePicker } from './SamplePicker';

interface Props {
  id: string;
  samples: string[];
  /** The sample shown first. */
  first?: number;
  /** Whether a sample has one chart, so that in a report samples can share a row. */
  single?: boolean;
  children: (sample: number) => ReactNode;
}

/** Charts of one sample at a time, or of every sample in a report. */
export function PerSample({ id, samples, first = 0, single, children }: Props) {
  const report = useReport();
  const [sample, setSample] = useState(first);
  if (report === null)
    return (
      <>
        <SamplePicker id={id} samples={samples} sample={sample} onChange={setSample} />
        {children(sample)}
      </>
    );
  return (
    <div className={single ? 'small-multiples' : undefined}>
      {samples.map((name, i) => (
        <section key={name}>
          {samples.length > 1 && <h5>{name}</h5>}
          <div className={single ? undefined : 'small-multiples'}>{children(i)}</div>
        </section>
      ))}
    </div>
  );
}
