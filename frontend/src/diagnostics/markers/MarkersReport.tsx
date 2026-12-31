import { Button, Dropdown, Modal } from '@carbon/react';
import { memo, useEffect, useState } from 'react';

import {
  fetchMarkers,
  fetchMarkersCsv,
  type MarkerEffect,
  type MarkerRow,
  type MarkerSummary,
} from '../../api/client';
import { DotPlot } from '../../components/charts/DotPlot';
import { downloadBlob, fileName } from '../../lib/download';
import { useReport } from '../../report/context';
import { useOutputLabels } from '../../state/outputLabels';
import { useView } from '../../state/view';
import { useWorkflow } from '../../state/workflow';

/** What `workflow/steps/markers.py` reports. */
export interface MarkersData {
  facts: { column: string; groups: string[]; cells: number[] };
  /** The top genes of every group, in every group: groups by genes. */
  top: { genes: string[]; mean: number[][]; fraction: number[][]; by_group?: string[][] };
}

const SHOWN = 20;
const EFFECTS: Record<MarkerEffect, string> = {
  auc: 'AUC',
  cohen: 'Cohen’s d',
  mean: 'Difference in mean',
  detected: 'Detection, log2 fold change',
};
const HEADINGS: Record<MarkerEffect, string> = {
  auc: 'AUC',
  cohen: 'd',
  mean: 'Diff.',
  detected: 'log2',
};
const SUMMARIES: Record<MarkerSummary, string> = {
  mean: 'Mean over the other groups',
  median: 'Median',
  min: 'Smallest: against the closest group',
  max: 'Largest',
  rank: 'Best rank in any comparison',
};

const number = new Intl.NumberFormat();
const score = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 });
const keys = <K extends string>(names: Record<K, string>) => Object.keys(names) as K[];

/** The genes that best mark each group, by a chosen effect size. */
export const MarkersReport = memo(function MarkersReport({ data }: { data: MarkersData }) {
  const report = useReport();
  return report ? (
    <div className="step-report">
      <MarkerPlots data={data} />
      <h4>Genes with the highest mean AUC</h4>
      <div className="small-multiples">
        {data.facts.groups.map((group) => (
          <section key={group}>
            <h5>{group}</h5>
            <MarkerTable rows={report.markers[group] ?? []} effect="auc" heading={HEADINGS.auc} />
          </section>
        ))}
      </div>
      <p className="summary-hint">{EXPLAINED}</p>
    </div>
  ) : (
    <MarkerPicker data={data} />
  );
});

const EXPLAINED =
  'In group and Others: cells with the gene detected. These are effect sizes, not tests: ' +
  'clusters are found from the same data, so p-values between them would mislead.';

interface TableProps {
  rows: MarkerRow[];
  effect: MarkerEffect;
  heading: string;
  caption?: string;
  /** Makes each gene a button. */
  onChoose?: (gene: string) => void;
}

function MarkerTable({ rows, effect, heading, caption, onChoose }: TableProps) {
  return (
    <table className="chart-table marker-table">
      {caption && <caption>{caption}</caption>}
      <thead>
        <tr>
          <th scope="col">Gene</th>
          <th scope="col">{heading}</th>
          <th scope="col">In group</th>
          <th scope="col">Others</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.gene}>
            <th scope="row">
              {onChoose ? (
                <Button kind="ghost" size="sm" onClick={() => onChoose(row.gene)}>
                  {row.gene}
                </Button>
              ) : (
                row.gene
              )}
            </th>
            <td>{row[effect] === null ? '–' : score.format(row[effect])}</td>
            <td>{percent.format(row.fraction_self)}</td>
            <td>{percent.format(row.fraction_other)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MarkerPicker({ data }: { data: MarkersData }) {
  const { groups, cells, column } = data.facts;
  const run = useWorkflow((s) => s.run?.name);
  const pickGene = useView((s) => s.pickGene);
  const labels = useOutputLabels();
  const [group, setGroup] = useState(groups[0] ?? '');
  const [effect, setEffect] = useState<MarkerEffect>('auc');
  const [summary, setSummary] = useState<MarkerSummary>('mean');
  const [rows, setRows] = useState<MarkerRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const failed = (problem: unknown) =>
    setError(problem instanceof Error ? problem.message : String(problem));

  useEffect(() => {
    if (run === undefined) return;
    let current = true;
    fetchMarkers(run, { group, effect, summary, limit: SHOWN }).then(
      (found) => {
        if (!current) return;
        setRows(found);
        setError(null);
      },
      (problem: unknown) => current && failed(problem),
    );
    return () => {
      current = false;
    };
  }, [run, group, effect, summary]);

  const download = () => {
    if (run === undefined) return;
    fetchMarkersCsv(run, { group, effect, summary }).then(
      (csv) => downloadBlob(csv, `${fileName(`markers ${column} ${group}`)}.csv`),
      failed,
    );
  };

  return (
    <div className="step-report" data-testid="markers-report">
      <Dropdown
        id="markers-group"
        size="sm"
        titleText={`Group of ${labels.column(column)}`}
        label="Choose a group"
        items={groups}
        itemToString={(item) =>
          item === null ? '' : `${item} (${number.format(cells[groups.indexOf(item)] ?? 0)} cells)`
        }
        selectedItem={group}
        onChange={({ selectedItem }) => selectedItem !== null && setGroup(selectedItem)}
      />
      <Dropdown
        id="markers-effect"
        size="sm"
        titleText="Effect size"
        label="Choose an effect size"
        items={keys(EFFECTS)}
        itemToString={(item) => (item ? EFFECTS[item] : '')}
        selectedItem={effect}
        onChange={({ selectedItem }) => selectedItem && setEffect(selectedItem)}
      />
      <Dropdown
        id="markers-summary"
        size="sm"
        titleText="Sort by"
        label="Choose a summary"
        items={keys(SUMMARIES)}
        itemToString={(item) => (item ? SUMMARIES[item] : '')}
        selectedItem={summary}
        onChange={({ selectedItem }) => selectedItem && setSummary(selectedItem)}
      />
      {error !== null && <p className="selection-error">{error}</p>}
      <MarkerTable
        rows={rows}
        effect={effect}
        heading={summary === 'rank' ? 'Rank' : HEADINGS[effect]}
        caption={`Top ${rows.length} genes. Choose one to colour the cells.`}
        onChoose={(gene) => void pickGene(gene)}
      />
      <p className="summary-hint">{EXPLAINED}</p>
      <div className="report-actions">
        <Button size="sm" kind="tertiary" onClick={download}>
          Download CSV
        </Button>
        <Button size="sm" kind="tertiary" onClick={() => setOpen(true)}>
          Show all groups
        </Button>
      </div>
      {open && <AllGroups data={data} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** The top genes of every group, as a dot plot and a heatmap. */
function AllGroups({ data, onClose }: { data: MarkersData; onClose: () => void }) {
  const labels = useOutputLabels();
  return (
    <Modal
      open
      passiveModal
      size="lg"
      modalHeading={`Markers of ${labels.column(data.facts.column)}`}
      onRequestClose={onClose}
      className="cluster-details"
      data-testid="markers-details"
    >
      <MarkerPlots data={data} />
    </Modal>
  );
}

function MarkerPlots({ data }: { data: MarkersData }) {
  const { groups, cells } = data.facts;
  const shown = { ...data.top, groups, n_cells: cells };
  return (
    <>
      <p className="summary-hint">
        The 5 genes with the highest mean AUC in each group, in order of the groups. A gene that
        marks several is shown once.
      </p>
      <h4>Dot plot</h4>
      <DotPlot data={shown} source="log-normalised counts" scroll />
      <h4>Mean expression</h4>
      <DotPlot data={shown} source="log-normalised counts" scroll heatmap />
    </>
  );
}
