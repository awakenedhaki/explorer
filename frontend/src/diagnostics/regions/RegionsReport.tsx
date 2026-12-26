import { Button, Toggle } from '@carbon/react';
import { memo } from 'react';

import { Swatch } from '../../components/Legend';
import { categoryColour } from '../../lib/palettes';
import { useReport } from '../../report/context';
import { useDataset } from '../../state/dataset';
import { useRegions } from '../../state/regions';
import { useView } from '../../state/view';

/** What `workflow/steps/regions.py` reports. */
export interface RegionsData {
  regions: { id: string; sample: string; cells: number; repaired: boolean }[];
  samples: { sample: string; cells: number; unassigned: number; ambiguous: number }[];
  /** The pairs that share the most cells; `overlap_count` counts all. */
  overlaps: { sample: string; regions: [string, string]; cells: number }[];
  overlap_count: number;
  /** One entry, when there is a region table. */
  joins: { file: string; cells: number; unmatched_cells: number }[];
}

const number = new Intl.NumberFormat();

/** Cells per region, and those in none or in several. */
export const RegionsReport = memo(function RegionsReport({ data }: { data: RegionsData }) {
  const { regions, samples, overlaps, overlap_count: overlapping, joins } = data;
  const report = useReport();
  const dark = useView((s) => s.dark);
  const setColourBy = useView((s) => s.setColourBy);
  const showOutlines = useRegions((s) => s.showOutlines);
  // Its name may show the step, when the source has a column of the same name.
  const column = useDataset(
    (s) =>
      s.info?.columns.find((c) => c.step === 'regions' && c.name.startsWith('region_id'))?.name,
  );
  const several = samples.length > 1;
  return (
    <div className="step-report" data-testid="regions-report">
      <table className="chart-table">
        <thead>
          <tr>
            <th scope="col">Cells of</th>
            <th scope="col">In a region</th>
            <th scope="col">In none</th>
            <th scope="col">Ambiguous</th>
          </tr>
        </thead>
        <tbody>
          {samples.map((sample) => (
            <tr key={sample.sample}>
              <th scope="row">{sample.sample}</th>
              <td>{number.format(sample.cells - sample.unassigned - sample.ambiguous)}</td>
              <td>{number.format(sample.unassigned)}</td>
              <td>{number.format(sample.ambiguous)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {joins.map((join) => (
        <p key={join.file} className="summary-hint">
          {join.file} has a row for {number.format(join.cells - join.unmatched_cells)} of{' '}
          {number.format(join.cells)} regions.
        </p>
      ))}
      {!report && (
        <div className="report-actions">
          <Button
            size="sm"
            kind="tertiary"
            disabled={!column}
            onClick={() => column && void setColourBy(column)}
          >
            Colour cells
          </Button>
          <Toggle
            id="show-regions"
            size="sm"
            labelText="Outlines in the spatial view"
            labelA="Hidden"
            labelB="Shown"
            toggled={showOutlines}
            onToggle={(on) => useRegions.setState({ showOutlines: on })}
          />
        </div>
      )}
      {/* Focusable, so the keyboard can scroll it. */}
      <div className="region-list" tabIndex={0} role="region" aria-label="Cells per region">
        <table className="chart-table">
          <thead>
            <tr>
              <th scope="col">Region</th>
              {several && <th scope="col">Sample</th>}
              <th scope="col">Cells</th>
            </tr>
          </thead>
          <tbody>
            {regions.map((region, code) => (
              <tr key={region.id}>
                <th scope="row">
                  <Swatch rgb={categoryColour(code, dark)} /> {region.id}
                </th>
                {several && <td>{region.sample}</td>}
                <td>{number.format(region.cells)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {overlaps.length > 0 && (
        <details>
          <summary>Overlapping regions ({number.format(overlapping)})</summary>
          <ul className="summary-hint">
            {overlaps.map((pair) => (
              <li key={pair.regions.join('\n')}>
                {pair.regions.join(' and ')}: {number.format(pair.cells)} cells
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
});
