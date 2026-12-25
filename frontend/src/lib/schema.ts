/**
 * Reads a step's parameter model, as the JSON schema Pydantic writes, into
 * the fields of a form. A type the form cannot edit is still a field, so no
 * parameter is ever left out.
 */

interface JsonSchema {
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
  type?: string;
  title?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  const?: unknown;
  anyOf?: JsonSchema[];
  allOf?: JsonSchema[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  widget?: string;
  level_of?: string;
}

export type Widget =
  | 'table'
  | 'table-column'
  | 'cell-column'
  | 'layer'
  | 'cell-set'
  | 'group-labels'
  | 'column-level'
  | 'region-file'
  | 'region-property'
  | 'sample'
  | 'coordinate-system'
  | 'drawn-regions';

type Kind =
  | { kind: 'number' | 'integer'; min?: number; max?: number }
  | { kind: 'boolean' | 'string' | 'unsupported' }
  | { kind: 'choice'; options: unknown[] }
  | { kind: 'object'; fields: Field[] }
  | { kind: 'list'; item: Field; minItems: number; maxItems: number };

export type Field = Kind & {
  name: string;
  title: string;
  help: string;
  /** Whether "no value" is allowed. */
  nullable: boolean;
  /** What the value names, so that it can be chosen from a list. */
  widget?: Widget;
  /** For `column-level`: the field beside it that names the cell column. */
  levelOf?: string;
  /** What a new form, or a new item of a list, starts with. */
  initial: unknown;
};

type Defs = Record<string, JsonSchema>;

/** The fields of a parameter model. */
export function formFields(schema: unknown): Field[] {
  const model = schema as JsonSchema;
  return fieldsOf(model, model.$defs ?? {});
}

/** The value of each field in a new form. */
export function initialValues(fields: readonly Field[]): Record<string, unknown> {
  return Object.fromEntries(fields.map((f) => [f.name, structuredClone(f.initial)]));
}

function fieldsOf(model: JsonSchema, defs: Defs): Field[] {
  return Object.entries(model.properties ?? {}).map(([name, schema]) => field(name, schema, defs));
}

function field(name: string, schema: JsonSchema, defs: Defs): Field {
  const { type, nullable } = split(resolve(schema, defs), defs);
  const kind = kindOf(name, type, defs);
  return {
    ...kind,
    name,
    title: titleOf(name, schema),
    help: schema.description ?? type.description ?? '',
    nullable,
    widget: schema.widget as Widget | undefined,
    levelOf: schema.level_of,
    initial: 'default' in schema ? schema.default : nullable ? null : empty(kind),
  };
}

/** Follow references; what is written beside one takes precedence. */
function resolve(schema: JsonSchema, defs: Defs): JsonSchema {
  const { $ref, allOf, ...beside } = schema;
  const target =
    $ref !== undefined ? defs[$ref.replace('#/$defs/', '')] : allOf?.length === 1 ? allOf[0] : null;
  return target ? { ...resolve(target, defs), ...beside } : schema;
}

/** Separate "or nothing" from the type itself. */
function split(schema: JsonSchema, defs: Defs): { type: JsonSchema; nullable: boolean } {
  const others = schema.anyOf?.filter((option) => option.type !== 'null');
  if (others?.length !== 1 || others[0] === undefined) return { type: schema, nullable: false };
  return { type: resolve(others[0], defs), nullable: others.length < (schema.anyOf?.length ?? 0) };
}

function kindOf(name: string, type: JsonSchema, defs: Defs): Kind {
  if (type.enum !== undefined) return { kind: 'choice', options: type.enum };
  if (type.const !== undefined) return { kind: 'choice', options: [type.const] };
  switch (type.type) {
    case 'number':
    case 'integer':
      return { kind: type.type, min: type.minimum, max: type.maximum };
    case 'boolean':
    case 'string':
      return { kind: type.type };
    case 'object':
      if (type.properties === undefined) return { kind: 'unsupported' };
      return { kind: 'object', fields: fieldsOf(type, defs) };
    case 'array':
      if (type.items === undefined) return { kind: 'unsupported' };
      return {
        kind: 'list',
        item: field(name, type.items, defs),
        minItems: type.minItems ?? 0,
        maxItems: type.maxItems ?? Infinity,
      };
    default:
      return { kind: 'unsupported' };
  }
}

function empty(kind: Kind): unknown {
  switch (kind.kind) {
    case 'object':
      return initialValues(kind.fields);
    case 'list':
      return Array.from({ length: kind.minItems }, () => structuredClone(kind.item.initial));
    case 'choice':
      return kind.options[0];
    case 'boolean':
      return false;
    case 'string':
      return '';
    case 'number':
    case 'integer':
      return kind.min ?? 0;
    default:
      return null;
  }
}

/** The title the model gives, unless Pydantic only derived it from the name. */
function titleOf(name: string, { title }: JsonSchema): string {
  const own = label(name);
  return title === undefined || title.toLowerCase() === own.toLowerCase() ? own : title;
}

/** `sample_metadata` as `Sample metadata`. */
export function label(name: string): string {
  const words = name.replaceAll('_', ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
