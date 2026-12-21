import {
  isPlainObject,
  validateScenarioParamsAgainstSchema,
} from '@this-time-tech/rpa-mobile-protocol';

export type ScenarioParamFieldKind =
  'enum' | 'boolean' | 'integer' | 'number' | 'string' | 'string-array' | 'json';

export interface ScenarioParamField {
  name: string;
  label: string;
  description?: string;
  required: boolean;
  kind: ScenarioParamFieldKind;
  enumValues?: readonly unknown[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  defaultValue?: unknown;
}

export interface ParsedScenarioParamsSchema {
  fields: ScenarioParamField[];
  requiresRawJsonFallback: boolean;
}

export type ScenarioFormValues = Record<string, string | boolean>;

/** 解析场景脚本的 JSON Schema，提取可动态渲染的字段描述与 JSON 兜底需求。 */
export function parseScenarioParamsSchema(
  schema: Readonly<Record<string, unknown>> | undefined,
): ParsedScenarioParamsSchema {
  if (!schema || !isPlainObject(schema)) {
    return { fields: [], requiresRawJsonFallback: false };
  }
  const properties = isPlainObject(schema.properties) ? schema.properties : null;
  if (!properties) {
    return {
      fields: [],
      requiresRawJsonFallback: schema.additionalProperties !== false,
    };
  }
  const propertyEntries = Object.entries(properties);
  if (propertyEntries.length === 0) {
    return {
      fields: [],
      requiresRawJsonFallback: schema.additionalProperties === true,
    };
  }

  const requiredSet = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((key): key is string => typeof key === 'string')
      : [],
  );

  const fields: ScenarioParamField[] = propertyEntries.map(([name, rawProp]) => {
    const prop = isPlainObject(rawProp) ? rawProp : {};
    const label =
      typeof prop.title === 'string' && prop.title.trim().length > 0 ? prop.title.trim() : name;
    const description =
      typeof prop.description === 'string' && prop.description.trim().length > 0
        ? prop.description.trim()
        : undefined;
    const required = requiredSet.has(name);
    const defaultValue = Object.hasOwn(prop, 'default') ? prop.default : undefined;

    if (Array.isArray(prop.enum) && prop.enum.length > 0) {
      return {
        name,
        label,
        description,
        required,
        kind: 'enum',
        enumValues: prop.enum,
        defaultValue,
      };
    }
    if (prop.type === 'boolean') {
      return { name, label, description, required, kind: 'boolean', defaultValue };
    }
    if (prop.type === 'integer' || prop.type === 'number') {
      return {
        name,
        label,
        description,
        required,
        kind: prop.type,
        ...(typeof prop.minimum === 'number' ? { minimum: prop.minimum } : {}),
        ...(typeof prop.maximum === 'number' ? { maximum: prop.maximum } : {}),
        defaultValue,
      };
    }
    if (prop.type === 'string') {
      return {
        name,
        label,
        description,
        required,
        kind: 'string',
        ...(typeof prop.minLength === 'number' ? { minLength: prop.minLength } : {}),
        ...(typeof prop.maxLength === 'number' ? { maxLength: prop.maxLength } : {}),
        defaultValue,
      };
    }
    if (
      prop.type === 'array' &&
      (!isPlainObject(prop.items) || prop.items.type === undefined || prop.items.type === 'string')
    ) {
      return {
        name,
        label,
        description,
        required,
        kind: 'string-array',
        ...(typeof prop.minItems === 'number' ? { minItems: prop.minItems } : {}),
        ...(typeof prop.maxItems === 'number' ? { maxItems: prop.maxItems } : {}),
        defaultValue,
      };
    }
    return { name, label, description, required, kind: 'json', defaultValue };
  });

  return { fields, requiresRawJsonFallback: false };
}

/** 根据解析出的字段列表生成动态表单初始值。 */
export function createInitialScenarioFormValues(
  fields: readonly ScenarioParamField[],
): ScenarioFormValues {
  const initial: ScenarioFormValues = {};
  for (const field of fields) {
    if (field.kind === 'boolean') {
      initial[field.name] = typeof field.defaultValue === 'boolean' ? field.defaultValue : false;
      continue;
    }
    if (field.kind === 'enum') {
      const enumValues = field.enumValues ?? [];
      const defaultIndex =
        field.defaultValue !== undefined
          ? enumValues.findIndex((item) => Object.is(item, field.defaultValue))
          : -1;
      if (defaultIndex >= 0) {
        initial[field.name] = String(defaultIndex);
      } else if (field.required && enumValues.length > 0) {
        initial[field.name] = '0';
      } else {
        initial[field.name] = '';
      }
      continue;
    }
    if (field.kind === 'string-array') {
      initial[field.name] = Array.isArray(field.defaultValue)
        ? field.defaultValue.map(String).join('\n')
        : '';
      continue;
    }
    if (field.kind === 'json') {
      initial[field.name] =
        field.defaultValue !== undefined ? JSON.stringify(field.defaultValue, null, 2) : '';
      continue;
    }
    initial[field.name] =
      field.defaultValue !== undefined && field.defaultValue !== null
        ? String(field.defaultValue)
        : '';
  }
  return initial;
}

export type BuildScenarioParamsResult =
  | { ok: true; params: Record<string, unknown> }
  | {
      ok: false;
      fieldErrors: Record<string, string>;
      formErrorKey?: string;
      schemaError?: string;
    };

/** 将动态表单输入或 JSON 兜底文本转换为通过 Schema 校验的任务参数对象。 */
export function buildScenarioParams(input: {
  schema: Readonly<Record<string, unknown>> | undefined;
  fields: readonly ScenarioParamField[];
  values: ScenarioFormValues;
  jsonMode: boolean;
  rawJson: string;
}): BuildScenarioParamsResult {
  if (input.jsonMode) {
    const trimmed = input.rawJson.trim();
    let parsed: unknown;
    try {
      parsed = trimmed.length === 0 ? {} : JSON.parse(trimmed);
    } catch {
      return {
        ok: false,
        fieldErrors: {},
        formErrorKey: 'mobile.scenario.invalidJsonObject',
      };
    }
    if (!isPlainObject(parsed)) {
      return {
        ok: false,
        fieldErrors: {},
        formErrorKey: 'mobile.scenario.invalidJsonObject',
      };
    }
    const schemaError = validateScenarioParamsAgainstSchema(input.schema, parsed);
    if (schemaError) {
      return { ok: false, fieldErrors: {}, schemaError };
    }
    return { ok: true, params: { ...parsed } };
  }

  const params: Record<string, unknown> = {};
  const fieldErrors: Record<string, string> = {};

  for (const field of input.fields) {
    const rawValue = input.values[field.name];
    if (field.kind === 'boolean') {
      params[field.name] = rawValue === true;
      continue;
    }
    const text = typeof rawValue === 'string' ? rawValue : '';
    const trimmed = text.trim();

    if (field.kind === 'enum') {
      if (trimmed === '') {
        if (field.required) fieldErrors[field.name] = 'mobile.scenario.fieldRequired';
        continue;
      }
      const index = Number(trimmed);
      const enumValues = field.enumValues ?? [];
      if (!Number.isInteger(index) || index < 0 || index >= enumValues.length) {
        fieldErrors[field.name] = 'mobile.scenario.fieldInvalid';
        continue;
      }
      params[field.name] = enumValues[index];
      continue;
    }

    if (field.kind === 'integer' || field.kind === 'number') {
      if (trimmed === '') {
        if (field.required) fieldErrors[field.name] = 'mobile.scenario.fieldRequired';
        continue;
      }
      const numeric = Number(trimmed);
      if (!Number.isFinite(numeric) || (field.kind === 'integer' && !Number.isInteger(numeric))) {
        fieldErrors[field.name] =
          field.kind === 'integer' ? 'mobile.scenario.fieldInteger' : 'mobile.scenario.fieldNumber';
        continue;
      }
      params[field.name] = numeric;
      continue;
    }

    if (field.kind === 'string') {
      if (text.length === 0 && !field.required) {
        continue;
      }
      if (text.length === 0 && field.required && (field.minLength ?? 1) > 0) {
        fieldErrors[field.name] = 'mobile.scenario.fieldRequired';
        continue;
      }
      params[field.name] = text;
      continue;
    }

    if (field.kind === 'string-array') {
      const items = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (items.length === 0 && !field.required && (field.minItems ?? 0) === 0) {
        continue;
      }
      if (items.length === 0 && (field.required || (field.minItems ?? 0) > 0)) {
        fieldErrors[field.name] = 'mobile.scenario.fieldRequired';
        continue;
      }
      params[field.name] = items;
      continue;
    }

    if (trimmed === '') {
      if (field.required) fieldErrors[field.name] = 'mobile.scenario.fieldRequired';
      continue;
    }
    try {
      params[field.name] = JSON.parse(trimmed) as unknown;
    } catch {
      fieldErrors[field.name] = 'mobile.scenario.fieldInvalidJson';
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  const schemaError = validateScenarioParamsAgainstSchema(input.schema, params);
  if (schemaError) {
    return { ok: false, fieldErrors: {}, schemaError };
  }
  return { ok: true, params };
}
