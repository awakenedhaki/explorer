/** What `workflow/steps/neighbours.py` reports. */
export interface NeighboursData {
  facts: { cells: number; links: number; pieces: number; largest_piece: number; metric?: string };
}

const number = new Intl.NumberFormat();

/** How many cells are linked, and whether the graph holds together. */
export function NeighboursReport({ data: { facts } }: { data: NeighboursData }) {
  return (
    <div className="step-report" data-testid="neighbours-report">
      <p className="summary-hint">
        {number.format(facts.links)} links between {number.format(facts.cells)} cells, compared by{' '}
        {facts.metric ?? 'euclidean'} distance.{' '}
        {facts.pieces === 1
          ? 'Every cell can be reached from every other.'
          : `The graph is in ${number.format(facts.pieces)} separate pieces; the largest has ${number.format(facts.largest_piece)} cells.`}
      </p>
    </div>
  );
}
