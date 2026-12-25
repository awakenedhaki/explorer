import {
  Button,
  Dropdown,
  FileUploaderButton,
  IconButton,
  NumberInput,
  TextInput,
  Toggle,
} from '@carbon/react';
import { Add, TrashCan } from '@carbon/icons-react';

import type { ReactNode } from 'react';

import type { CellSet, RegionFileInfo, TableInfo } from '../api/client';
import type { Field } from '../lib/schema';
import type { DrawnRegion } from '../lib/regions';
import { CoordinateSystemPicker } from './CoordinateSystemPicker';
import { DrawnRegions } from './DrawnRegions';
import { GroupLabels, type LabelsOfGroups } from './GroupLabels';
import { LevelPicker } from './LevelPicker';

/** What parameters that name something can choose from. */
export interface Choices {
  tables: readonly TableInfo[];
  cellColumns: readonly string[];
  layers: readonly string[];
  /** Names of the saved selections. */
  cellSets: readonly string[];
  /** A saved selection as a parameter's value. */
  cellSet: (name: string) => Promise<CellSet>;
  /** Keep a table with the run; gives the name to refer to it by, or null. */
  upload: (file: File) => Promise<string | null>;
  samples: readonly string[];
  regionFiles: readonly RegionFileInfo[];
  /** The same as `upload`, for a file of regions. */
  uploadRegions: (file: File) => Promise<string | null>;
}

interface Props {
  /** Makes the ids of the inputs unique on the page. */
  id: string;
  fields: readonly Field[];
  values: Record<string, unknown>;
  choices?: Choices;
  disabled?: boolean;
  onChange: (values: Record<string, unknown>) => void;
}

/** A form for a step's parameters, one input per field of its model. */
export function ParamForm({
  id,
  fields,
  values,
  choices = NO_CHOICES,
  disabled = false,
  onChange,
}: Props) {
  return (
    <div className="param-form">
      {fields.map((field) => (
        <Input
          key={field.name}
          id={`${id}-${field.name}`}
          field={field}
          value={values[field.name]}
          beside={values}
          choices={choices}
          disabled={disabled}
          onChange={(value) => onChange({ ...values, [field.name]: value })}
        />
      ))}
    </div>
  );
}

interface InputProps {
  id: string;
  field: Field;
  value: unknown;
  /** The values of the fields beside this one. */
  beside: Record<string, unknown>;
  choices: Choices;
  disabled: boolean;
  onChange: (value: unknown) => void;
}

const NO_CHOICES: Choices = {
  tables: [],
  cellColumns: [],
  layers: [],
  cellSets: [],
  cellSet: () => Promise.reject(new Error('there are no saved selections')),
  upload: () => Promise.resolve(null),
  samples: [],
  regionFiles: [],
  uploadRegions: () => Promise.resolve(null),
};

/** Widgets that choose a name from a list. */
type NamedWidget =
  'table' | 'table-column' | 'cell-column' | 'layer' | 'sample' | 'region-file' | 'region-property';

/** Widgets whose list a file can be added to. */
const UPLOADS: Partial<
  Record<string, { label: string; accept: string[]; action: 'upload' | 'uploadRegions' }>
> = {
  table: { label: 'Add a table', accept: ['.csv', '.tsv'], action: 'upload' },
  'region-file': {
    label: 'Add a file',
    accept: ['.geojson', '.json'],
    action: 'uploadRegions',
  },
};

const show = (value: unknown) =>
  value === null ? '(none)' : typeof value === 'string' ? value : JSON.stringify(value);

function Input({ id, field, value, beside, choices, disabled, onChange }: InputProps) {
  const { title, nullable } = field;
  const helperText = nullable ? `${field.help} Leave empty for none.`.trim() : field.help;
  if (field.widget === 'cell-set') {
    const chosen = (value as CellSet | null)?.name ?? null;
    // The set a step ran with stays, though it may not be saved any more.
    const names = new Set([null, chosen, ...choices.cellSets]);
    const pick = (name: string | null) => {
      if (name === null) onChange(null);
      else if (choices.cellSets.includes(name)) void choices.cellSet(name).then(onChange);
    };
    return (
      <Dropdown
        id={id}
        size="sm"
        titleText={title}
        label={show(null)}
        helperText={field.help}
        disabled={disabled}
        items={[...names]}
        itemToString={show}
        selectedItem={chosen}
        onChange={({ selectedItem }) => pick(selectedItem as string | null)}
      />
    );
  }
  if (field.widget === 'column-level') {
    const column = beside[field.levelOf ?? ''];
    return (
      <LevelPicker
        id={id}
        title={title}
        help={field.help}
        column={typeof column === 'string' ? column : null}
        value={value as string | null}
        disabled={disabled}
        onChange={onChange}
      />
    );
  }
  if (field.widget === 'coordinate-system') {
    const sample = beside.sample ?? (choices.samples.length === 1 ? choices.samples[0] : null);
    return (
      <CoordinateSystemPicker
        id={id}
        title={title}
        help={field.help}
        sample={sample as string | null}
        value={value as string}
        disabled={disabled}
        onChange={onChange}
      />
    );
  }
  if (field.widget === 'drawn-regions') {
    return (
      <Group title={title} help={field.help}>
        <DrawnRegions
          id={id}
          value={value as DrawnRegion[]}
          disabled={disabled}
          onChange={onChange}
        />
      </Group>
    );
  }
  if (field.widget === 'group-labels') {
    return (
      <Group title={title} help={field.help}>
        <GroupLabels
          id={id}
          columns={choices.cellColumns}
          value={value as LabelsOfGroups}
          disabled={disabled}
          onChange={onChange}
        />
      </Group>
    );
  }
  switch (field.kind) {
    case 'number':
    case 'integer':
      return (
        <NumberInput
          id={id}
          size="sm"
          label={title}
          helperText={helperText}
          invalidText={limits(field.min, field.max)}
          allowEmpty={nullable}
          hideSteppers={field.kind === 'number'}
          step={1}
          min={field.min}
          max={field.max}
          disabled={disabled}
          value={typeof value === 'number' ? value : ''}
          onChange={(_, { value: next }) => onChange(next === '' ? null : Number(next))}
        />
      );
    case 'string':
      if (field.widget !== undefined) {
        const table = choices.tables.find((t) => t.name === beside.file);
        const regions = choices.regionFiles.find((f) => f.name === beside.file);
        const names = {
          table: choices.tables.map((t) => t.name),
          'table-column': table?.columns ?? [],
          'cell-column': choices.cellColumns,
          layer: choices.layers,
          sample: choices.samples,
          'region-file': choices.regionFiles.map((f) => f.name),
          'region-property': regions?.properties ?? [],
        }[field.widget as NamedWidget];
        const picker = (
          <Dropdown
            id={id}
            size="sm"
            titleText={title}
            label={
              field.widget === 'table-column' && !table
                ? 'Choose a table first'
                : nullable
                  ? show(null)
                  : 'Choose'
            }
            helperText={field.help}
            disabled={disabled}
            items={nullable ? [null, ...names] : [...names]}
            itemToString={show}
            selectedItem={nullable || value !== '' ? ((value as string | null) ?? null) : null}
            onChange={({ selectedItem }) => onChange(selectedItem)}
          />
        );
        const upload = UPLOADS[field.widget];
        if (upload === undefined) return picker;
        return (
          <div className="param-table">
            {picker}
            <FileUploaderButton
              size="sm"
              buttonKind="tertiary"
              labelText={upload.label}
              accept={upload.accept}
              disableLabelChanges
              disabled={disabled}
              onChange={async ({ target }) => {
                const file = target.files?.[0];
                const name = file && (await choices[upload.action](file));
                if (name) onChange(name);
              }}
            />
          </div>
        );
      }
      return (
        <TextInput
          id={id}
          size="sm"
          labelText={title}
          helperText={helperText}
          disabled={disabled}
          value={typeof value === 'string' ? value : ''}
          onChange={({ target }) => onChange(nullable && target.value === '' ? null : target.value)}
        />
      );
    case 'choice': {
      const items = nullable ? [null, ...field.options] : field.options;
      return (
        <Dropdown
          id={id}
          size="sm"
          titleText={title}
          label={nullable ? show(null) : 'Choose'}
          helperText={field.help}
          disabled={disabled}
          items={items}
          itemToString={show}
          selectedItem={value ?? null}
          onChange={({ selectedItem }) => onChange(selectedItem)}
        />
      );
    }
    case 'boolean':
      return (
        <div>
          <Toggle
            id={id}
            size="sm"
            labelText={title}
            labelA="Off"
            labelB="On"
            disabled={disabled}
            toggled={value === true}
            onToggle={onChange}
          />
          <p className="cds--form__helper-text">{field.help}</p>
        </div>
      );
    case 'object':
      return (
        <Group title={title} help={field.help}>
          {nullable && (
            <Toggle
              id={`${id}-use`}
              size="sm"
              labelText={`Use ${title.toLowerCase()}`}
              labelA="Off"
              labelB="On"
              disabled={disabled}
              toggled={value != null}
              onToggle={(on) =>
                onChange(
                  on ? Object.fromEntries(field.fields.map((f) => [f.name, f.initial])) : null,
                )
              }
            />
          )}
          {value != null && (
            <ParamForm
              id={id}
              fields={field.fields}
              values={value as Record<string, unknown>}
              choices={choices}
              disabled={disabled}
              onChange={onChange}
            />
          )}
        </Group>
      );
    case 'list': {
      const items = Array.isArray(value) ? (value as unknown[]) : [];
      return (
        <Group title={title} help={helperText}>
          {items.map((item, i) => (
            // The items have no identity but their place.
            <div className="param-list-item" key={i}>
              <Input
                id={`${id}-${i}`}
                field={{ ...field.item, title: `${title} ${i + 1}` }}
                value={item}
                beside={beside}
                choices={choices}
                disabled={disabled}
                onChange={(next) => onChange(items.map((old, j) => (j === i ? next : old)))}
              />
              <IconButton
                kind="ghost"
                size="sm"
                align="left"
                label={`Remove ${title.toLowerCase()} ${i + 1}`}
                disabled={disabled || items.length <= field.minItems}
                onClick={() => {
                  const rest = items.filter((_, j) => j !== i);
                  onChange(nullable && rest.length === 0 ? null : rest);
                }}
              >
                <TrashCan />
              </IconButton>
            </div>
          ))}
          <Button
            kind="ghost"
            size="sm"
            renderIcon={Add}
            aria-label={`Add to ${title.toLowerCase()}`}
            disabled={disabled || items.length >= field.maxItems}
            onClick={() => onChange([...items, structuredClone(field.item.initial)])}
          >
            Add
          </Button>
        </Group>
      );
    }
    case 'unsupported':
      return (
        <p className="summary-hint">
          {title}: <code>{show(value)}</code>. This can only be changed from Python. {field.help}
        </p>
      );
  }
}

function Group({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <fieldset className="param-group">
      <legend className="cds--label">{title}</legend>
      {help && <p className="cds--form__helper-text">{help}</p>}
      {children}
    </fieldset>
  );
}

function limits(min?: number, max?: number): string {
  if (min !== undefined && max !== undefined) return `Enter a number from ${min} to ${max}.`;
  if (min !== undefined) return `Enter a number of at least ${min}.`;
  if (max !== undefined) return `Enter a number of at most ${max}.`;
  return 'Enter a number.';
}
