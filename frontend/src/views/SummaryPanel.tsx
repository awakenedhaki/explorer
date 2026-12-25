import {
  Button,
  ContentSwitcher,
  DismissibleTag,
  Dropdown,
  ProgressBar,
  Switch,
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Tabs,
  Toggle,
} from '@carbon/react';
import { useMemo, useState } from 'react';

import { CompositionChart } from '../components/charts/CompositionChart';
import { DotPlot } from '../components/charts/DotPlot';
import { Violins } from '../components/charts/Violins';
import { DatasetSummary } from '../components/DatasetSummary';
import { GeneComboBox } from '../components/GeneSearch';
import { RankingTable } from '../components/RankingTable';
import { downloadBlob } from '../lib/download';
import { CAVEAT, rankingCsv, topGenes, type Direction } from '../lib/ranking';
import { useDataset } from '../state/dataset';
import { useSelection } from '../state/selection';
import { useSummaries, type Side } from '../state/summaries';
import { useOutputLabels } from '../state/outputLabels';
import { useView } from '../state/view';

const MAX_GENES = 50;
function useCategorical(): string[] {
  const info = useDataset((s) => s.info);
  return useMemo(
    () => (info?.columns ?? []).filter((c) => c.kind === 'categorical').map((c) => c.name),
    [info],
  );
}

function CompositionTab() {
  const columns = useCategorical();
  const labels = useOutputLabels();
  const cells = useSelection((s) => s.cells);
  const dark = useView((s) => s.dark);
  const { compositionColumn, composition, setCompositionColumn } = useSummaries();
  return (
    <div className="summary-tab">
      <Dropdown
        id="composition-column"
        size="sm"
        titleText="Composition by"
        label="Choose a column"
        items={columns}
        itemToString={labels.column}
        selectedItem={compositionColumn}
        onChange={({ selectedItem }) => void setCompositionColumn(selectedItem ?? null)}
      />
      {cells === null ? (
        <p className="summary-hint">Select cells to see their composition.</p>
      ) : (
        composition && <CompositionChart data={composition} dark={dark} />
      )}
    </div>
  );
}

function ExpressionTab() {
  const columns = useCategorical();
  const labels = useOutputLabels();
  const layer = useView((s) => s.layer);
  const { genes, groupColumn, onlySelected, expression } = useSummaries();
  const { setGenes, setGroupColumn, setOnlySelected } = useSummaries();
  const source = expression ? (expression.layer ?? 'the main matrix') : '';
  return (
    <div className="summary-tab">
      <GeneComboBox
        id="summary-genes"
        titleText={`Genes (${genes.length} of at most ${MAX_GENES})`}
        keepChoice={false}
        onChoose={(gene) => {
          if (!genes.includes(gene.name) && genes.length < MAX_GENES) {
            void setGenes([...genes, gene.name]);
          }
        }}
      />
      <div className="summary-tags">
        {genes.map((gene) => (
          <DismissibleTag
            key={gene}
            size="sm"
            text={gene}
            title={`Remove ${gene}`}
            onClose={() => void setGenes(genes.filter((g) => g !== gene))}
          />
        ))}
      </div>
      <Dropdown
        id="summary-groups"
        size="sm"
        titleText="Groups"
        label="Choose a column"
        items={columns}
        itemToString={labels.column}
        selectedItem={groupColumn}
        onChange={({ selectedItem }) => void setGroupColumn(selectedItem ?? null)}
      />
      <Toggle
        id="summary-only-selected"
        size="sm"
        labelText="Only selected cells"
        toggled={onlySelected}
        onToggle={(on) => void setOnlySelected(on)}
      />
      {expression && (
        <>
          <DotPlot data={expression} source={source} />
          <Violins data={expression} source={source} />
        </>
      )}
      {!expression && genes.length > 0 && groupColumn && <p className="summary-hint">Loading…</p>}
      {layer !== (expression?.layer ?? null) && expression && (
        <p className="summary-hint">The layer changed; edit the genes to refresh.</p>
      )}
    </div>
  );
}

function RankingTab() {
  const { cells, sets } = useSelection();
  const { job, ranking, rankedSides, startRanking, cancelRanking } = useSummaries();
  const [a, setA] = useState<string>('current');
  const [b, setB] = useState<string>('rest');
  const [direction, setDirection] = useState<Direction>('a');

  const choices = [
    { id: 'current', label: 'Current selection', cells },
    ...sets.map((s) => ({ id: `set-${s.id}`, label: s.name, cells: s.cells })),
  ];
  const bChoices = [{ id: 'rest', label: 'All other cells', cells: null }, ...choices];
  const sideA = choices.find((c) => c.id === a) ?? {
    id: 'current',
    label: 'Current selection',
    cells,
  };
  const sideB = bChoices.find((c) => c.id === b) ?? {
    id: 'rest',
    label: 'All other cells',
    cells: null,
  };
  const running = job !== null && (job.state === 'queued' || job.state === 'running');
  const rows = useMemo(() => (ranking ? topGenes(ranking, direction) : []), [ranking, direction]);

  const download = () => {
    if (!ranking || !rankedSides) return;
    const csv = new Blob([rankingCsv(ranking, rankedSides)], { type: 'text/csv' });
    downloadBlob(csv, 'exploratory-ranking.csv');
  };

  return (
    <div className="summary-tab">
      <p className="ranking-banner" role="note" data-testid="ranking-banner">
        {CAVEAT}
      </p>
      <Dropdown
        id="rank-a"
        size="sm"
        titleText="A"
        label="Choose cells"
        items={choices}
        itemToString={(c) => c?.label ?? ''}
        selectedItem={sideA}
        onChange={({ selectedItem }) => selectedItem && setA(selectedItem.id)}
      />
      <Dropdown
        id="rank-b"
        size="sm"
        titleText="B"
        label="Choose cells"
        items={bChoices}
        itemToString={(c) => c?.label ?? ''}
        selectedItem={sideB}
        onChange={({ selectedItem }) => selectedItem && setB(selectedItem.id)}
      />
      <div className="ranking-actions">
        <Button
          size="sm"
          disabled={running || sideA.cells === null}
          onClick={() => void startRanking(sideA as Side, sideB as Side)}
        >
          Rank genes
        </Button>
        {running && (
          <Button size="sm" kind="secondary" onClick={() => void cancelRanking()}>
            Cancel
          </Button>
        )}
      </div>
      {job && job.state !== 'done' && (
        <ProgressBar
          label={
            job.state === 'cancelled' ? 'Cancelled' : job.state === 'failed' ? 'Failed' : 'Ranking'
          }
          helperText={job.error ?? job.message}
          value={job.progress * 100}
          status={job.state === 'failed' ? 'error' : 'active'}
        />
      )}
      {ranking && rankedSides && (
        <>
          <p className="summary-hint">
            A: {rankedSides[0]} ({ranking.n_a.toLocaleString('en')} cells). B: {rankedSides[1]} (
            {ranking.n_b.toLocaleString('en')} cells). Values from{' '}
            {ranking.layer ?? 'the main matrix'}.
          </p>
          <ContentSwitcher
            size="sm"
            aria-label="Direction"
            selectedIndex={direction === 'a' ? 0 : 1}
            onChange={({ name }) => setDirection(name as Direction)}
          >
            <Switch name="a" text="Higher in A" />
            <Switch name="b" text="Higher in B" />
          </ContentSwitcher>
          <RankingTable
            rows={rows}
            title={`Top ${rows.length} genes, ${direction === 'a' ? 'higher in A' : 'higher in B'}`}
          />
          <Button size="sm" kind="tertiary" onClick={download}>
            Download all genes (CSV)
          </Button>
        </>
      )}
    </div>
  );
}

/** The dataset, and summaries of the selection: composition, expression, ranking. */
export function SummaryPanel() {
  return (
    <Tabs>
      <TabList aria-label="Summaries" contained>
        <Tab>Dataset</Tab>
        <Tab>Composition</Tab>
        <Tab>Expression</Tab>
        <Tab>Ranking</Tab>
      </TabList>
      <TabPanels>
        <TabPanel>
          <DatasetSummary />
        </TabPanel>
        <TabPanel>
          <CompositionTab />
        </TabPanel>
        <TabPanel>
          <ExpressionTab />
        </TabPanel>
        <TabPanel>
          <RankingTab />
        </TabPanel>
      </TabPanels>
    </Tabs>
  );
}
