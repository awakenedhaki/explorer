import { label } from './schema';

/**
 * A step's parameters as rows of names and values, nested ones by their path.
 *
 * A set of cells is given by its name: its cells are written out in the script.
 */
export function parameterRows(parameters: Record<string, unknown>): [string, string][] {
  return Object.entries(parameters).flatMap(([key, value]) => rows(label(key), value));
}

function rows(name: string, value: unknown): [string, string][] {
  if (value === null || value === '') return [[name, 'not set']];
  if (typeof value === 'boolean') return [[name, value ? 'yes' : 'no']];
  if (typeof value !== 'object') return [[name, String(value)]];
  if (Array.isArray(value)) {
    if (value.length === 0) return [[name, 'none']];
    if (value.every((item) => typeof item !== 'object')) return [[name, value.join(', ')]];
    if (Array.isArray(value[0])) return [[name, JSON.stringify(value)]];
    return value.flatMap((item, i) => rows(`${name} ${i + 1}`, item));
  }
  const fields = value as Record<string, unknown>;
  if (typeof fields.cells === 'string' && typeof fields.name === 'string')
    return [[name, `selection “${fields.name}”`]];
  const inner = Object.entries(fields).flatMap(([key, item]) => rows(`${name}: ${key}`, item));
  return inner.length > 0 ? inner : [[name, 'none']];
}
