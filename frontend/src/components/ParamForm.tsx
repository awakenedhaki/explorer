import { Button, Dropdown, IconButton, NumberInput, TextInput, Toggle } from '@carbon/react';
import { Add, TrashCan } from '@carbon/icons-react';

import type { ReactNode } from 'react';

import type { Field } from '../lib/schema';

interface Props {
  /** Makes the ids of the inputs unique on the page. */
  id: string;
  fields: readonly Field[];
  values: Record<string, unknown>;
  disabled?: boolean;
  onChange: (values: Record<string, unknown>) => void;
}

/** A form for a step's parameters, one input per field of its model. */
export function ParamForm({ id, fields, values, disabled = false, onChange }: Props) {
  return (
    <div className="param-form">
      {fields.map((field) => (
        <Input
          key={field.name}
          id={`${id}-${field.name}`}
          field={field}
          value={values[field.name]}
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
  disabled: boolean;
  onChange: (value: unknown) => void;
}

const show = (value: unknown) =>
  value === null ? '(none)' : typeof value === 'string' ? value : JSON.stringify(value);

function Input({ id, field, value, disabled, onChange }: InputProps) {
  const { title, nullable } = field;
  const helperText = nullable ? `${field.help} Leave empty for none.`.trim() : field.help;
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
          label="Choose"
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
            disabled={disabled || items.length >= field.maxItems}
            onClick={() => onChange([...items, structuredClone(field.item.initial)])}
          >
            Add to {title.toLowerCase()}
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
