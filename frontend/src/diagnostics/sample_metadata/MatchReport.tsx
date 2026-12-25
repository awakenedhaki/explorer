/** One table's match, as `workflow/steps/sample_metadata.py` reports it. */
interface Join {
  table: 'cells' | 'samples';
  file: string;
  rows: number;
  unmatched_rows: number;
  unmatched_row_keys: string[];
  cells: number;
  unmatched_cells: number;
  unmatched_cell_keys: string[];
  unmatched_cell_key_count: number;
}

export interface MatchData {
  joins: Join[];
  samples: {
    sample: string[];
    cells: number[];
    /** Whether the sample table has the sample; null without such a table. */
    described: boolean[] | null;
    without_sample: number;
  };
}

const number = new Intl.NumberFormat();

/** How well each table matched, and how many cells each sample has. */
export function MatchReport({ data }: { data: MatchData }) {
  return (
    <div className="match-report" data-testid="match-report">
      {data.joins.map((join) => (
        <section key={join.table}>
          <h4>{join.file}</h4>
          <table className="chart-table">
            <thead>
              <tr>
                <th scope="col">Match</th>
                <th scope="col">Yes</th>
                <th scope="col">No</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Cells</th>
                <td>{number.format(join.cells - join.unmatched_cells)}</td>
                <td>{number.format(join.unmatched_cells)}</td>
              </tr>
              <tr>
                <th scope="row">Table rows</th>
                <td>{number.format(join.rows - join.unmatched_rows)}</td>
                <td>{number.format(join.unmatched_rows)}</td>
              </tr>
            </tbody>
          </table>
          <Keys
            title={join.table === 'cells' ? 'Cells not in the table' : 'Samples not in the table'}
            keys={join.unmatched_cell_keys}
            count={join.unmatched_cell_key_count}
          />
          <Keys
            title="Rows that match no cell"
            keys={join.unmatched_row_keys}
            count={join.unmatched_rows}
          />
        </section>
      ))}
      <SampleSizes samples={data.samples} />
    </div>
  );
}

function Keys({ title, keys, count }: { title: string; keys: string[]; count: number }) {
  if (count === 0) return null;
  const more = count - keys.length;
  return (
    <details>
      <summary>
        {title} ({number.format(count)})
      </summary>
      <p className="summary-hint">
        {keys.join(', ')}
        {more > 0 && `, and ${number.format(more)} more`}
      </p>
    </details>
  );
}

/** A bar per sample, in a table so that every value can be read. */
function SampleSizes({ samples }: { samples: MatchData['samples'] }) {
  const most = Math.max(...samples.cells);
  return (
    <>
      <h4>Cells per sample</h4>
      {/* Focusable, so the keyboard can scroll it. */}
      <div className="sample-sizes" tabIndex={0} role="region" aria-label="Cells per sample">
        <table className="chart-table">
          <tbody>
            {samples.sample.map((sample, i) => {
              const cells = samples.cells[i] ?? 0;
              const described = samples.described?.[i] !== false;
              return (
                <tr key={sample} className={described ? undefined : 'undescribed'}>
                  <th scope="row">
                    {sample}
                    {!described && ' (not in the sample table)'}
                  </th>
                  <td>
                    <svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
                      <rect width={(100 * cells) / most} height={10} />
                    </svg>
                  </td>
                  <td>{number.format(cells)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {samples.without_sample > 0 && (
        <p className="summary-hint">
          {number.format(samples.without_sample)} cells have no sample.
        </p>
      )}
    </>
  );
}
