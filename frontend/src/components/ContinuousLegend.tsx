import { Button, Dropdown, NumberInput, Toggle } from '@carbon/react';
import { useMemo } from 'react';

import { COLOUR_MAPS, cssGradient, type ColourMap } from '../lib/colourmaps';
import { formatValue, zeroColour } from '../lib/continuous';
import { MISSING } from '../lib/palettes';
import { useView } from '../state/view';

const number = new Intl.NumberFormat();

function Swatch({ rgb }: { rgb: readonly number[] }) {
  return <span className="swatch" style={{ background: `rgb(${rgb.join(',')})` }} aria-hidden />;
}

/** Counts of cells beyond the range, at zero and missing, for the legend. */
function useTallies(values: Float32Array | null, max: number | undefined) {
  return useMemo(() => {
    let above = 0;
    let zeros = 0;
    let missing = 0;
    if (values === null || max === undefined) return { above, zeros, missing };
    for (const v of values) {
      if (Number.isNaN(v)) missing++;
      else if (v === 0) zeros++;
      else if (v > max) above++;
    }
    return { above, zeros, missing };
  }, [values, max]);
}

/** Colour bar, range, colour map and zero handling for continuous colouring. */
export function ContinuousLegend() {
  const { colourBy, colourKind, layer, values, colourMap, shownRange, zerosGrey, dark } = useView();
  const { setColourMap, setRange, setZerosGrey } = useView();
  const { above, zeros, missing } = useTallies(values, shownRange?.max);
  if (colourBy === null || values === null || shownRange === null) return null;
  const source =
    colourKind === 'gene' ? `${colourBy}, ${layer ?? 'main matrix'}` : `${colourBy} (cell column)`;

  // Commit a typed bound when it leaves a valid range.
  const commit = (which: 'min' | 'max', text: string | number | undefined) => {
    const value = Number(text);
    if (text === '' || !Number.isFinite(value)) return;
    const next = { ...shownRange, [which]: value };
    if (next.max > next.min && value !== shownRange[which]) setRange(next);
  };

  return (
    <fieldset className="legend continuous-legend" aria-label={`Colour scale for ${colourBy}`}>
      <legend className="cds--label" data-testid="legend-source">
        {source}
      </legend>
      <div
        className="colour-bar"
        style={{ background: cssGradient(colourMap) }}
        role="img"
        aria-label={`${colourMap} from ${formatValue(shownRange.min)} to ${formatValue(shownRange.max)}`}
      />
      <div className="colour-bar-labels">
        <span data-testid="legend-min">{formatValue(shownRange.min)}</span>
        <span data-testid="legend-max">
          {above > 0 ? '≥ ' : ''}
          {formatValue(shownRange.max)}
        </span>
      </div>
      <ul>
        {zerosGrey && zeros > 0 && (
          <li>
            <Swatch rgb={zeroColour(dark)} />
            <span className="legend-label">zero</span>
            <span className="legend-count">{number.format(zeros)}</span>
          </li>
        )}
        {missing > 0 && (
          <li>
            <Swatch rgb={MISSING} />
            <span className="legend-label">missing</span>
            <span className="legend-count">{number.format(missing)}</span>
          </li>
        )}
      </ul>
      <div className="range-inputs">
        <NumberInput
          // Remount when the range changes elsewhere, so the field shows it.
          key={`min-${shownRange.min}`}
          id="range-min"
          label="Minimum"
          size="sm"
          hideSteppers
          allowEmpty
          defaultValue={Number(shownRange.min.toPrecision(6))}
          onBlur={(_, value) => commit('min', value)}
        />
        <NumberInput
          key={`max-${shownRange.max}`}
          id="range-max"
          label="Maximum"
          size="sm"
          hideSteppers
          allowEmpty
          defaultValue={Number(shownRange.max.toPrecision(6))}
          onBlur={(_, value) => commit('max', value)}
        />
      </div>
      <Button
        kind="ghost"
        size="sm"
        onClick={() => setRange(null)}
        title="Minimum to 99th percentile"
      >
        Reset range
      </Button>
      <Dropdown
        id="colour-map"
        size="sm"
        titleText="Colour map"
        label="Choose a colour map"
        items={[...COLOUR_MAPS]}
        selectedItem={colourMap}
        onChange={({ selectedItem }) => selectedItem && setColourMap(selectedItem as ColourMap)}
      />
      <Toggle
        id="zeros-grey"
        size="sm"
        labelText="Zeros in grey"
        toggled={zerosGrey}
        onToggle={setZerosGrey}
      />
    </fieldset>
  );
}
