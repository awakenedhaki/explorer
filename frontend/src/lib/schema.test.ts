import { describe, expect, it } from 'vitest';

import schema from './fixtures/parameters.schema.json';
import { formFields, initialValues, label } from './schema';

// The fixture is what Pydantic writes for a model with every type we use.
const fields = formFields(schema);
const named = (name: string) => fields.find((f) => f.name === name);

describe('formFields', () => {
  it('has a field, with help, for every parameter', () => {
    expect(fields.map((f) => f.name)).toEqual(Object.keys(schema.properties));
    for (const field of fields) expect(field.help).not.toBe('');
  });
  it('reads types and limits', () => {
    expect(named('n_genes')).toMatchObject({ kind: 'integer', min: 1, max: 10000 });
    expect(named('fraction')).toMatchObject({ kind: 'number', min: 0, max: 1 });
    expect(named('log')).toMatchObject({ kind: 'boolean' });
    expect(named('sample_column')).toMatchObject({ kind: 'string', nullable: true });
    expect(named('method')).toMatchObject({ kind: 'choice', options: ['mad', 'fixed'] });
    expect(named('flavour')).toMatchObject({ kind: 'choice', options: ['seurat', 'pearson'] });
    expect(named('table')).toMatchObject({ kind: 'unsupported', initial: { a: 1 } });
  });
  it('reads nested models and lists, with their own help', () => {
    expect(named('limits')).toMatchObject({
      kind: 'object',
      help: 'Limits on counts.',
      fields: [{ name: 'low' }, { name: 'high', nullable: true }],
    });
    expect(named('other_limits')).toMatchObject({ kind: 'object', nullable: true, initial: null });
    expect(named('resolutions')).toMatchObject({
      kind: 'list',
      item: { kind: 'number' },
      minItems: 1,
      maxItems: 3,
    });
    expect(named('groups')).toMatchObject({
      kind: 'list',
      item: { kind: 'object', initial: { low: 0.5, high: null } },
    });
  });
  it('uses the title and picker a model gives', () => {
    const [table, key] = formFields({
      properties: {
        file: { type: 'string', title: 'File', default: '', widget: 'table' },
        dataset_key: {
          anyOf: [{ type: 'string' }, { type: 'null' }],
          default: null,
          title: 'Match with cell column',
          widget: 'cell-column',
        },
      },
    });
    expect(table).toMatchObject({ title: 'File', widget: 'table' });
    expect(key).toMatchObject({ title: 'Match with cell column', widget: 'cell-column' });
    expect(named('n_genes')).toMatchObject({ title: 'N genes', widget: undefined });
  });
  it('starts from the defaults, without sharing them', () => {
    const values = initialValues(fields);
    expect(values).toMatchObject({
      n_genes: 2000,
      limits: { low: 0.5, high: null },
      resolutions: [0.5, 1],
    });
    (values.resolutions as number[]).push(2);
    expect(initialValues(fields).resolutions).toEqual([0.5, 1]);
  });
});

it('writes names as labels', () => {
  expect(label('sample_metadata')).toBe('Sample metadata');
});
