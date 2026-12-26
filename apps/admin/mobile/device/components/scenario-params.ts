import {
  type ScenarioReceiptField,
  isPlainObject,
  validateScenarioParamsAgainstSchema,
} from '@this-time-tech/rpa-mobile-protocol';

export interface ScenarioParamField {
  name: string;
  label: string;
  description?: string;
  required: boolean;
  kind: 'enum' | 'boolean' | 'integer' | 'number' | 'string' | 'string-array' | 'rows' | 'amount';
  enumValues?: readonly (string | boolean | number)[];
  minItems?: number;
  maxItems?: number;
  children?: ScenarioParamField[];
  defaultValue?: unknown;
  schema: Record<string, unknown>;
}
export type FieldValue = string | boolean | ScenarioFormValues[];
export interface ScenarioFormValues {
  [key: string]: FieldValue;
}
type Parsed = { fields: ScenarioParamField[]; supported: boolean };
const invalid: Parsed = { fields: [], supported: false };
const safeName = (name: string) =>
  /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(name) &&
  !['__proto__', 'prototype', 'constructor'].includes(name);

export function parseScenarioParamsSchema(
  schema?: Readonly<Record<string, unknown>>,
  requestIdField?: string,
  nested = false,
): Parsed {
  if (schema === undefined) return requestIdField ? invalid : { fields: [], supported: true };
  if (!isPlainObject(schema) || schema.type !== 'object') return invalid;
  const properties = schema.properties ?? {};
  if (!isPlainObject(properties) || Object.keys(properties).length > 64) return invalid;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  for (const name of required)
    if (typeof name !== 'string' || !Object.hasOwn(properties, name)) return invalid;
  if (requestIdField && (!safeName(requestIdField) || !required.has(requestIdField)))
    return invalid;
  const fields: ScenarioParamField[] = [];
  for (const [name, prop] of Object.entries(properties)) {
    if (!safeName(name) || !isPlainObject(prop)) return invalid;
    if (name === requestIdField) {
      if (prop.type !== 'string') return invalid;
      continue;
    }
    const base = {
      name,
      label: typeof prop.title === 'string' && prop.title.trim() ? prop.title.trim() : name,
      description: typeof prop.description === 'string' ? prop.description : undefined,
      required: required.has(name),
      defaultValue: prop.default,
      schema: prop,
    };
    if (Array.isArray(prop.enum)) {
      if (prop.type === 'object' || prop.type === 'array') return invalid;
      if (
        !prop.enum.length ||
        prop.enum.length > 200 ||
        !prop.enum.every((value) => ['number', 'boolean', 'string'].includes(typeof value))
      )
        return invalid;
      fields.push({ ...base, kind: 'enum', enumValues: prop.enum });
    } else if (prop['x-format'] === 'minorUnits' && prop.type === 'integer') {
      fields.push({ ...base, kind: 'amount' });
    } else if (
      prop.type === 'boolean' ||
      prop.type === 'integer' ||
      prop.type === 'number' ||
      prop.type === 'string'
    ) {
      fields.push({ ...base, kind: prop.type });
    } else if (prop.type === 'array' && !nested && isPlainObject(prop.items)) {
      if (prop.items.type === 'string') {
        fields.push({ ...base, kind: 'string-array' });
        continue;
      }
      if (prop.items.type !== 'object') return invalid;
      const children = parseScenarioParamsSchema(prop.items, undefined, true);
      const minItems = typeof prop.minItems === 'number' ? prop.minItems : 0;
      const maxItems = typeof prop.maxItems === 'number' ? Math.min(prop.maxItems, 100) : 100;
      if (
        !children.supported ||
        !children.fields.length ||
        ![minItems, maxItems].every(Number.isSafeInteger) ||
        minItems < 0 ||
        minItems > maxItems
      )
        return invalid;
      fields.push({ ...base, kind: 'rows', minItems, maxItems, children: children.fields });
    } else return invalid;
  }
  return { fields, supported: true };
}

export function createInitialScenarioFormValues(
  fields: readonly ScenarioParamField[],
): ScenarioFormValues {
  const values: ScenarioFormValues = {};
  for (const field of fields) {
    const { name, defaultValue: value } = field;
    switch (field.kind) {
      case 'boolean':
        values[name] = value === true;
        break;
      case 'enum': {
        const index = field.enumValues?.findIndex((v) => Object.is(v, value)) ?? -1;
        values[name] = index >= 0 ? String(index) : field.required ? '0' : '';
        break;
      }
      case 'rows':
        values[name] = Array.from({ length: field.required ? (field.minItems ?? 0) : 0 }, () =>
          createInitialScenarioFormValues(field.children ?? []),
        );
        break;
      case 'string-array':
        values[name] = Array.isArray(value) ? value.join('\n') : '';
        break;
      case 'amount':
        values[name] = typeof value === 'number' ? (value / 100).toFixed(2) : '';
        break;
      default:
        values[name] = typeof value === 'number' || typeof value === 'string' ? String(value) : '';
    }
  }
  return values;
}

function convert(field: ScenarioParamField, input: FieldValue): unknown {
  if (field.kind === 'boolean') return input === true;
  if (typeof input !== 'string' || !input.trim()) return undefined;
  const text = input.trim();
  if (field.kind === 'amount') {
    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return NaN;
    const [whole, part = ''] = text.split('.');
    return Number(whole + part.padEnd(2, '0'));
  }
  if (field.kind === 'enum') return field.enumValues?.[Number(text)];
  if (field.kind === 'integer' || field.kind === 'number') return Number(text);
  if (field.kind === 'string-array')
    return input
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  return text;
}

export function buildScenarioParams(input: {
  schema?: Readonly<Record<string, unknown>>;
  fields: readonly ScenarioParamField[];
  values: ScenarioFormValues;
  requestIdField?: string;
}):
  | { ok: true; params: Record<string, unknown> }
  | { ok: false; fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};
  const read = (fields: readonly ScenarioParamField[], values: ScenarioFormValues, prefix = '') => {
    const params: Record<string, unknown> = {};
    for (const field of fields) {
      const { name, kind } = field;
      const path = prefix + name;
      const raw = values[name];
      if (kind === 'rows') {
        if (!Array.isArray(raw) || raw.length > (field.maxItems ?? 100)) {
          fieldErrors[path] = 'mobile.scenario.fieldInvalid';
          continue;
        }
        if (!raw.length && !field.required) continue;
        if (raw.length < (field.minItems ?? 0)) {
          fieldErrors[path] = 'mobile.scenario.fieldRequired';
          continue;
        }
        params[name] = raw.map((row, index) =>
          read(field.children ?? [], row, path + '.' + String(index) + '.'),
        );
        continue;
      }
      const value = convert(field, raw);
      if (value === undefined) {
        if (field.required) fieldErrors[path] = 'mobile.scenario.fieldRequired';
        continue;
      }
      if (
        typeof value === 'number' &&
        (!Number.isFinite(value) || (kind !== 'number' && !Number.isSafeInteger(value)))
      ) {
        fieldErrors[path] =
          kind === 'amount' ? 'mobile.scenario.amountInvalid' : 'mobile.scenario.fieldNumber';
        continue;
      }
      if (
        validateScenarioParamsAgainstSchema(
          { type: 'object', properties: { [name]: field.schema } },
          { [name]: value },
        )
      ) {
        fieldErrors[path] = 'mobile.scenario.fieldInvalid';
        continue;
      }
      params[name] = value;
    }
    return params;
  };
  try {
    if (!parseScenarioParamsSchema(input.schema, input.requestIdField).supported)
      return { ok: false, fieldErrors: { form: 'mobile.scenario.unsupported' } };
    const params = read(input.fields, input.values);
    if (input.requestIdField) params[input.requestIdField] = crypto.randomUUID();
    if (Object.keys(fieldErrors).length) return { ok: false, fieldErrors };
    if (validateScenarioParamsAgainstSchema(input.schema, params))
      return { ok: false, fieldErrors: { form: 'mobile.scenario.fieldInvalid' } };
    return { ok: true, params };
  } catch {
    return { ok: false, fieldErrors: { form: 'mobile.scenario.unsupported' } };
  }
}

export function reviewFields(fields: readonly ScenarioParamField[]): ScenarioReceiptField[] {
  return fields.map((field) => ({
    path: field.name,
    label: field.label,
    ...(field.kind === 'rows'
      ? { format: 'rows', columns: reviewFields(field.children ?? []) }
      : field.kind === 'amount'
        ? { format: 'minorUnits' }
        : {}),
  }));
}
