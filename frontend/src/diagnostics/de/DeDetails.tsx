import { Dropdown, Modal } from '@carbon/react';
import { useEffect, useState } from 'react';

import { fetchDeGenes, type DeGenes } from '../../api/client';
import { Swatch } from '../../components/Legend';
import { categoryColour } from '../../lib/palettes';
import { useReport } from '../../report/context';
import { useView } from '../../state/view';
import { useWorkflow } from '../../state/workflow';
import { GeneScatter } from '../charts/GeneScatter';
import type { DeData, DeGroup } from './data';

const number = new Intl.NumberFormat();
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 });

interface Props {
  data: DeData;
  group: DeGroup;
  onClose: () => void;
}

/** The samples behind a test, and the plots that show how it went. */
export function DeDetails({ data, group, onClose }: Props) {
  const { facts } = data;
  const run = useWorkflow((s) => s.run?.name);
  const [genes, setGenes] = useState<DeGenes | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (run === undefined) return;
    let current = true;
    fetchDeGenes(run, group.name).then(
      (found) => current && setGenes(found),
      (problem: unknown) =>
        current && setError(problem instanceof Error ? problem.message : String(problem)),
    );
    return () => {
      current = false;
    };
  }, [run, group.name]);
  return (
    <Modal
      open
      passiveModal
      size="lg"
      modalHeading={`${facts.test} against ${facts.reference} in ${group.name}`}
      onRequestClose={onClose}
      className="cluster-details"
      data-testid="de-details"
    >
      {error !== null && <p className="selection-error">{error}</p>}
      <DePlots data={data} group={group} genes={genes} />
    </Modal>
  );
}

/** What the window shows, which a report has too. */
export function DePlots(props: Pick<Props, 'data' | 'group'> & { genes: DeGenes | null }) {
  const { group, genes } = props;
  const { facts } = props.data;
  return (
    <div className="de-plots">
      <Cells group={group} minCells={facts.min_cells} />
      {group.pca && <SamplePca group={group} facts={facts} />}
      {genes && <Plots genes={genes} alpha={facts.alpha} />}
    </div>
  );
}

/** Missing values as NaN, which the plots leave out. */
const numbers = (values: (number | null)[]) => values.map((v) => v ?? NaN);

function Plots({ genes, alpha }: { genes: DeGenes; alpha: number }) {
  const { base_mean: mean, genewise, final, fitted } = genes;
  return (
    <>
      <GeneScatter
        title="Fold change and expression"
        caption={`Blue: adjusted p-value under ${alpha}`}
        xTitle="mean count, log scale"
        yTitle="log2 fold change"
        x={mean}
        y={numbers(genes.log2_fold_change)}
        logX
        selected={genes.p_adjusted.map((p) => (p !== null && p < alpha ? 1 : 0))}
        line={0}
      />
      <GeneScatter
        title="Variation between samples"
        caption="Dispersion of each gene. Grey: from that gene alone. Dark: the trend. Blue: used in the test"
        xTitle="mean count, log scale"
        yTitle="dispersion, log scale"
        x={[...mean, ...mean, ...mean]}
        y={numbers([...genewise, ...final, ...fitted])}
        logX
        logY
        selected={[0, 1, 2].flatMap((part) => mean.map(() => part))}
      />
    </>
  );
}

function Cells({ group, minCells }: { group: DeGroup; minCells: number }) {
  const most = Math.max(minCells, ...group.cells);
  return (
    <section>
      <h4>Cells in each sample</h4>
      <p className="summary-hint">
        The line is at {number.format(minCells)} cells. Samples below it are left out.
      </p>
      <table className="chart-table sample-cells">
        <thead>
          <tr>
            <th scope="col">Sample</th>
            <th scope="col">Condition</th>
            <th scope="col">Cells</th>
            <th scope="col">
              <span className="cds--visually-hidden">Against the limit</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {group.samples.map((sample, i) => {
            const cells = group.cells[i] ?? 0;
            return (
              <tr key={sample}>
                <th scope="row">{sample}</th>
                <td>{group.levels[i]}</td>
                <td>
                  {number.format(cells)}
                  {!group.used[i] && ' (left out)'}
                </td>
                <td>
                  <div className="cell-bar" aria-hidden>
                    <span style={{ width: `${(100 * cells) / most}%` }} />
                    <i style={{ left: `${(100 * minCells) / most}%` }} />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

const SIDE = 260;
const EDGE = 24;

function SamplePca({ group, facts }: { group: DeGroup; facts: DeData['facts'] }) {
  const report = useReport();
  const dark = useView((s) => s.dark);
  const [by, setBy] = useState<'condition' | 'covariate'>('condition');
  const { coordinates, explained } = group.pca ?? { coordinates: [], explained: [0, 0] };
  const names = group.samples.filter((_, i) => group.used[i]);
  const every = by === 'covariate' && group.covariate ? group.covariate : group.levels;
  const values = every.map(String).filter((_, i) => group.used[i]);
  const levels = [...new Set(values)];
  const colour = (value: string) => categoryColour(levels.indexOf(value), dark);
  const scale = (axis: 0 | 1) => {
    const found = coordinates.map((c) => c[axis]);
    const [low, high] = [Math.min(...found), Math.max(...found)];
    return (v: number) => EDGE + ((v - low) / (high - low || 1)) * (SIDE - 2 * EDGE);
  };
  const [x, y] = [scale(0), scale(1)];
  return (
    <section data-testid="sample-pca">
      <h4>Samples by their expression</h4>
      <p className="summary-hint">
        Principal components of the samples, from the 500 genes that vary most. Look for a sample
        far from the others of its condition, and for groups that the design does not name.
      </p>
      {facts.covariate_column && !report && (
        <Dropdown
          id="de-pca-colour"
          size="sm"
          titleText="Colour by"
          label="Choose"
          items={['condition', 'covariate'] as const}
          itemToString={(item) =>
            (item === 'covariate' ? facts.covariate_column : facts.condition_column) ?? ''
          }
          selectedItem={by}
          onChange={({ selectedItem }) => selectedItem && setBy(selectedItem)}
        />
      )}
      <ul className="compare-key">
        {levels.map((level) => (
          <li key={level}>
            <Swatch rgb={colour(level)} />
            {level}
          </li>
        ))}
      </ul>
      <svg
        className="sample-pca"
        viewBox={`0 0 ${SIDE} ${SIDE}`}
        role="img"
        aria-label={`Samples on two components: ${names
          .map((name, i) => `${name}, ${values[i]}`)
          .join('; ')}`}
      >
        {coordinates.map(([a, b], i) => {
          const right = x(a) > SIDE * 0.7;
          return (
            <g key={names[i]}>
              <circle
                cx={x(a)}
                cy={SIDE - y(b)}
                r={5}
                style={{ fill: `rgb(${colour(values[i] ?? '').join(',')})` }}
              />
              <text
                x={x(a) + (right ? -8 : 8)}
                y={SIDE - y(b)}
                textAnchor={right ? 'end' : 'start'}
                dominantBaseline="central"
              >
                {names[i]}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="chart-axis">
        <span>PC1 → {percent.format(explained[0])}</span>
        <span>PC2 ↑ {percent.format(explained[1])}</span>
      </div>
    </section>
  );
}
