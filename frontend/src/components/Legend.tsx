import { Checkbox, InlineNotification } from '@carbon/react';

import { categoryColour, coloursRepeat, DISTINCT, MISSING } from '../lib/palettes';
import { useView } from '../state/view';

const number = new Intl.NumberFormat();

export function Swatch({ rgb }: { rgb: readonly number[] }) {
  return <span className="swatch" style={{ background: `rgb(${rgb.join(',')})` }} aria-hidden />;
}

/** Each category with its colour and cell count; unticking hides it. */
export function Legend() {
  const { colourBy, categories, counts, missing, hidden, dark, toggleCategory } = useView();
  if (colourBy === null || categories.length === 0) return null;
  return (
    <fieldset className="legend" aria-label={`Categories of ${colourBy}`}>
      <legend className="cds--label">{colourBy}</legend>
      {coloursRepeat(categories.length) && (
        <InlineNotification
          kind="warning"
          lowContrast
          hideCloseButton
          title="Colours repeat"
          subtitle={`${categories.length} categories, but only ${DISTINCT} distinct colours.`}
        />
      )}
      <ul>
        {categories.map((label, code) => (
          <li key={label} data-testid="legend-item">
            <Swatch rgb={categoryColour(code, dark)} />
            <Checkbox
              id={`legend-${code}`}
              labelText={label}
              checked={!hidden[code]}
              onChange={() => toggleCategory(code)}
            />
            <span className="legend-count" data-testid="legend-count">
              {number.format(counts[code] ?? 0)}
            </span>
          </li>
        ))}
        {missing > 0 && (
          <li data-testid="legend-missing">
            <Swatch rgb={MISSING} />
            <span className="legend-label">missing</span>
            <span className="legend-count">{number.format(missing)}</span>
          </li>
        )}
      </ul>
    </fieldset>
  );
}
