import { Button, Dropdown } from '@carbon/react';
import { memo, useEffect, useState } from 'react';

import { fetchDe, fetchDeCsv, type DeRow } from '../../api/client';
import { downloadBlob, fileName } from '../../lib/download';
import { useOutputLabels } from '../../state/outputLabels';
import { useView } from '../../state/view';
import { useWorkflow } from '../../state/workflow';
import { pValue, type DeData, type DeGroup } from './data';
import { DeDetails } from './DeDetails';

const SHOWN = 20;
const number = new Intl.NumberFormat();
const two = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero',
});

/** The genes that differ between conditions in one group, and what to doubt. */
export const DeReport = memo(function DeReport({ data }: { data: DeData }) {
  const { facts, groups } = data;
  const labels = useOutputLabels();
  const [name, setName] = useState((groups.find((g) => g.problem === null) ?? groups[0])?.name);
  const group = groups.find((g) => g.name === name);
  if (group === undefined) return null;
  return (
    <div className="step-report" data-testid="de-report">
      <Dropdown
        id="de-group"
        size="sm"
        titleText={`Group of ${labels.column(facts.group_column)}`}
        label="Choose a group"
        items={groups}
        itemToString={(item) => (item ? `${item.name}${item.problem ? ' (not tested)' : ''}` : '')}
        selectedItem={group}
        onChange={({ selectedItem }) => selectedItem && setName(selectedItem.name)}
      />
      <p className="summary-hint">
        {facts.test} against {facts.reference}, design <code>{facts.design}</code>.
      </p>
      {group.problem === null ? (
        <Tested key={group.name} data={data} group={group} />
      ) : (
        <p>Not tested: {group.problem}.</p>
      )}
    </div>
  );
});

function Tested({ data, group }: { data: DeData; group: DeGroup }) {
  const { facts, meanings, caveat } = data;
  const run = useWorkflow((s) => s.run?.name);
  const setGene = useView((s) => s.setGene);
  const [rows, setRows] = useState<DeRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const { name } = group;
  const failed = (problem: unknown) =>
    setError(problem instanceof Error ? problem.message : String(problem));

  useEffect(() => {
    if (run === undefined) return;
    let current = true;
    fetchDe(run, name, SHOWN).then(
      (found) => current && setRows(found),
      (problem: unknown) => current && failed(problem),
    );
    return () => {
      current = false;
    };
  }, [run, name]);

  const download = () => {
    if (run === undefined) return;
    const file = `${fileName(`de ${facts.group_column} ${name} ${facts.test}`)}.csv`;
    fetchDeCsv(run, name).then((csv) => downloadBlob(csv, file), failed);
  };

  return (
    <>
      <p className="summary-hint">
        {number.format(group.tested)} genes tested. With an adjusted p-value under {facts.alpha}:{' '}
        {number.format(group.higher)} higher and {number.format(group.lower)} lower in {facts.test}.
      </p>
      {group.histogram && <PValues counts={group.histogram} minMean={facts.min_mean} />}
      {group.findings.map((code) => (
        <p key={code} className="de-finding">
          {meanings[code]}
        </p>
      ))}
      <p className="summary-hint">
        {group.findings.length > 0
          ? caveat
          : 'Nothing about the shape stands out. That does not prove the design is valid.'}
      </p>
      {group.notes.map((note) => (
        <p key={note} className="summary-hint">
          PyDESeq2: {note}
        </p>
      ))}
      {error !== null && <p className="selection-error">{error}</p>}
      <table className="chart-table marker-table">
        <caption>The {rows.length} lowest p-values. Choose a gene to colour the cells.</caption>
        <thead>
          <tr>
            <th scope="col">Gene</th>
            <th scope="col">log2 FC</th>
            <th scope="col">P</th>
            <th scope="col">Adjusted</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.gene}>
              <th scope="row">
                <Button kind="ghost" size="sm" onClick={() => void setGene(row.gene)}>
                  {row.gene}
                </Button>
              </th>
              <td>{row.log2_fold_change === null ? '–' : two.format(row.log2_fold_change)}</td>
              <td>{pValue(row.p_value)}</td>
              <td>{pValue(row.p_adjusted)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="report-actions">
        <Button size="sm" kind="tertiary" onClick={download}>
          Download CSV
        </Button>
        <Button size="sm" kind="tertiary" onClick={() => setOpen(true)}>
          Show plots
        </Button>
      </div>
      {open && <DeDetails data={data} group={group} onClose={() => setOpen(false)} />}
    </>
  );
}

const WIDTH = 220;
const HEIGHT = 72;

function PValues({ counts, minMean }: { counts: number[]; minMean: number }) {
  const most = Math.max(1, ...counts);
  const step = WIDTH / counts.length;
  const edge = (i: number) => (i / counts.length).toFixed(2);
  return (
    <figure className="log-histogram" data-testid="p-values">
      <figcaption className="chart-axis">
        <strong>P-values</strong>
        <span>up to {number.format(most)} genes</span>
      </figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`Genes by p-value, in bins from 0 to 1: ${counts.join(', ')}`}
      >
        {counts.map((count, i) => {
          const height = (count / most) * HEIGHT;
          return (
            <g key={i}>
              <title>{`${edge(i)} to ${edge(i + 1)}: ${number.format(count)} genes`}</title>
              <rect className="hit" x={i * step} width={step} height={HEIGHT} />
              <rect x={i * step} y={HEIGHT - height} width={step - 0.7} height={height} />
            </g>
          );
        })}
      </svg>
      <div className="chart-axis">
        <span>0</span>
        <span>{minMean > 0 && `mean count of ${minMean} or more`}</span>
        <span>1</span>
      </div>
    </figure>
  );
}
