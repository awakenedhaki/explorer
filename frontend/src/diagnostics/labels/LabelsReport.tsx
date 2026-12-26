import { Button, Modal } from '@carbon/react';
import { memo, useState } from 'react';

import { useReport } from '../../report/context';
import { useDataset } from '../../state/dataset';
import { useOutputLabels } from '../../state/outputLabels';
import { useView } from '../../state/view';

/** What `workflow/steps/labels.py` reports. */
export interface LabelsData {
  facts: {
    column: string | null;
    cells: number;
    labels: { name: string; cells: number; groups: string[]; sets: string[] }[];
  };
  /** Oldest first. A label that stays, for other cells, is a change too. */
  history: {
    time: string;
    kind: 'group' | 'selection';
    column: string | null;
    name: string;
    from: string | null;
    to: string | null;
    cells: number;
  }[];
}

const number = new Intl.NumberFormat();
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** The cells of each label, and how the labels came to be. */
export const LabelsReport = memo(function LabelsReport({ data }: { data: LabelsData }) {
  const { facts, history } = data;
  const report = useReport();
  const [open, setOpen] = useState(false);
  const setColourBy = useView((s) => s.setColourBy);
  // Its name may show the step, when the source has a column of the same name.
  const column = useDataset((s) => s.info?.columns.find((c) => c.step === 'labels_manual')?.name);
  return (
    <div className="step-report" data-testid="labels-report">
      <table className="chart-table">
        <thead>
          <tr>
            <th scope="col">Label</th>
            <th scope="col">Cells</th>
            <th scope="col">From</th>
          </tr>
        </thead>
        <tbody>
          {facts.labels.map((label) => (
            <tr key={label.name}>
              <th scope="row">{label.name}</th>
              <td>{number.format(label.cells)}</td>
              <td>{[...label.groups, ...label.sets].join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {report ? (
        <>
          <h4>Changes</h4>
          <Changes history={history} />
        </>
      ) : (
        <div className="report-actions">
          <Button
            size="sm"
            kind="tertiary"
            disabled={!column}
            onClick={() => column && void setColourBy(column)}
          >
            Colour cells
          </Button>
          <Button size="sm" kind="tertiary" onClick={() => setOpen(true)}>
            Show {history.length} {history.length === 1 ? 'change' : 'changes'}
          </Button>
        </div>
      )}
      {open && <History history={history} onClose={() => setOpen(false)} />}
    </div>
  );
});

function History({ history, onClose }: { history: LabelsData['history']; onClose: () => void }) {
  return (
    <Modal
      open
      passiveModal
      size="lg"
      modalHeading="Changes to the labels"
      onRequestClose={onClose}
      className="cluster-details"
      data-testid="label-history"
    >
      <Changes history={history} />
    </Modal>
  );
}

function Changes({ history }: Pick<LabelsData, 'history'>) {
  const labels = useOutputLabels();
  return (
    <>
      <p className="summary-hint">
        What changed each time the step was run, the latest first. A label that is the same before
        and after was kept while its cells changed.
      </p>
      <table className="chart-table">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Given to</th>
            <th scope="col">Cells</th>
            <th scope="col">Before</th>
            <th scope="col">After</th>
          </tr>
        </thead>
        <tbody>
          {[...history].reverse().map((change, i) => (
            <tr key={i}>
              <th scope="row">{dateTime.format(new Date(change.time))}</th>
              <td>
                {change.column === null
                  ? `selection ${change.name}`
                  : `${labels.column(change.column)}, group ${change.name}`}
              </td>
              <td>{number.format(change.cells)}</td>
              <td>{change.from ?? '–'}</td>
              <td>{change.to ?? '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
