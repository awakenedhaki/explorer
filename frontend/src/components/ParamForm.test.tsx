import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import schema from '../lib/fixtures/parameters.schema.json';
import { formFields, initialValues } from '../lib/schema';
import { ParamForm } from './ParamForm';

const fields = formFields(schema);
let values = initialValues(fields);
let host: HTMLElement;
let root: Root;

function Form() {
  const [current, setCurrent] = useState(values);
  const change = (next: Record<string, unknown>) => {
    values = next;
    setCurrent(next);
  };
  return <ParamForm id="f" fields={fields} values={current} onChange={change} />;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  values = initialValues(fields);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(<Form />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** The form's element with an id; fails if there is none. */
function find<T extends Element = HTMLInputElement>(selector: string): T {
  const element = host.querySelector<T>(selector);
  if (element === null) throw new Error(`no ${selector}`);
  return element;
}
const input = (id: string) => find(`input#${id}`);

function type(id: string, text: string) {
  act(() => {
    // React watches the element's own `value`; set it as the browser would.
    Reflect.set(HTMLInputElement.prototype, 'value', text, input(id));
    input(id).dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function press(name: string) {
  const button = [...host.querySelectorAll('button')].find(
    (b) =>
      b.getAttribute('aria-label') === name ||
      document.getElementById(b.getAttribute('aria-labelledby') ?? '')?.textContent === name,
  );
  if (button === undefined) throw new Error(`no button ${name}`);
  act(() => button.click());
}

it('shows an input, its help and its default for every type of field', () => {
  for (const field of fields) expect(host.textContent).toContain(field.title);
  for (const field of fields) expect(host.textContent).toContain(field.help);
  expect(input('f-n_genes').value).toBe('2000');
  expect(input('f-fraction').value).toBe('0.2');
  expect(input('f-layer').value).toBe('counts');
  expect(input('f-sample_column').value).toBe('');
  expect(host.querySelector('button#f-log')?.getAttribute('aria-checked')).toBe('true');
  expect(host.querySelector('#f-method')?.textContent).toContain('mad');
  expect(host.querySelector('#f-flavour')?.textContent).toContain('seurat');
  expect(input('f-limits-low').value).toBe('0.5');
  expect(input('f-resolutions-1').value).toBe('1');
  expect(host.textContent).toContain('{"a":1}');
});

it('edits numbers, text and switches', () => {
  type('f-n_genes', '500');
  type('f-sample_column', 'donor');
  act(() => find<HTMLButtonElement>('button#f-log').click());
  type('f-limits-low', '0.25');
  expect(values).toMatchObject({
    n_genes: 500,
    sample_column: 'donor',
    log: false,
    limits: { low: 0.25, high: null },
  });
  type('f-sample_column', '');
  expect(values.sample_column).toBeNull();
});

it('adds to and removes from lists, within their limits', () => {
  press('Add to resolutions');
  type('f-resolutions-2', '2');
  expect(values.resolutions).toEqual([0.5, 1, 2]);
  const add = [...host.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === 'Add to resolutions',
  );
  expect(add?.disabled).toBe(true);
  press('Remove resolutions 1');
  expect(values.resolutions).toEqual([1, 2]);
  press('Add to groups');
  expect(values.groups).toEqual([{ low: 0.5, high: null }]);
  expect(input('f-groups-0-low').value).toBe('0.5');
});

it('turns an optional group on and off', () => {
  const use = () => find<HTMLButtonElement>('button#f-other_limits-use');
  act(() => use().click());
  expect(values.other_limits).toEqual({ low: 0.5, high: null });
  act(() => use().click());
  expect(values.other_limits).toBeNull();
});

it('gives a saved selection as its name and cells', async () => {
  const [field] = formFields({
    properties: {
      keep: {
        anyOf: [{ $ref: '#/$defs/CellSet' }, { type: 'null' }],
        default: null,
        description: 'Kept.',
        widget: 'cell-set',
      },
    },
    $defs: { CellSet: { type: 'object', properties: { name: { type: 'string' } } } },
  });
  const changed = vi.fn();
  Element.prototype.scrollIntoView = vi.fn(); // jsdom has none
  const choices = {
    tables: [],
    cellColumns: [],
    layers: [],
    cellSets: ['rare'],
    cellSet: (name: string) => Promise.resolve({ name, cells: 'abc' }),
    upload: () => Promise.resolve(null),
    samples: [],
    regionFiles: [],
    uploadRegions: () => Promise.resolve(null),
  };
  act(() =>
    root.render(
      <ParamForm
        id="s"
        fields={field ? [field] : []}
        // A set the step ran with, which is not saved any more.
        values={{ keep: { name: 'old', cells: 'xyz' } }}
        choices={choices}
        onChange={changed}
      />,
    ),
  );
  expect(host.querySelector('#s-keep')?.textContent).toContain('old');
  act(() => find<HTMLElement>('[role=combobox]').click());
  const options = [...host.querySelectorAll<HTMLElement>('[role=option]')];
  expect(options.map((o) => o.textContent)).toEqual(['(none)', 'old', 'rare']);
  await act(async () => options[2]?.click());
  expect(changed).toHaveBeenCalledWith({ keep: { name: 'rare', cells: 'abc' } });
});
