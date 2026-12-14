import type { ProjectedFormField } from '@hodor/contracts/frontend';
import type { ValueTransformType } from '@hodor/contracts/types';
import { encodeBase64Utf8, evaluateCondition } from './values.ts';

function applySingleTransform(val: unknown, transform: ValueTransformType): unknown {
  switch (transform) {
    case 'trim':
      return typeof val === 'string' ? val.trim() : val;
    case 'uppercase':
      return typeof val === 'string' ? val.toUpperCase() : val;
    case 'emptyToNull':
      return typeof val === 'string' && val.trim() === '' ? null : val;
    case 'emptyToUndefined':
      return typeof val === 'string' && val.trim() === '' ? undefined : val;
    case 'base64':
      return typeof val === 'string' && val.length > 0 ? encodeBase64Utf8(val) : val;
    case 'number':
      if (val === '' || val === null || val === undefined) return undefined;
      return Number(val);
    case 'jsonStringArray':
    case 'epochMs':
    default:
      return val;
  }
}

export function initializeForm<T>(
  form: Partial<T>,
  fields: readonly ProjectedFormField[],
  isEdit: boolean,
): Partial<T> {
  const next = { ...form } as Record<string, unknown>;
  if (!isEdit) {
    for (const { name, ui } of fields) {
      const defaults = ui.jsonStringArrayOptions?.defaultOnAdd;
      if (defaults && !next[name]) next[name] = JSON.stringify(defaults);
    }
  }
  return next as Partial<T>;
}

export function transformForm<T>(
  form: Partial<T>,
  fields: readonly ProjectedFormField[],
  isEdit: boolean,
): Partial<T> {
  const next = { ...form } as Record<string, unknown>;
  for (const { name, ui } of fields) {
    const transforms = ui.valueTransform ?? [];
    for (const tr of typeof transforms === 'string' ? [transforms] : transforms) {
      next[name] = applySingleTransform(next[name], tr);
    }
    const condition = ui.jsonStringArrayOptions?.nullUnless;
    if (condition && !evaluateCondition(condition, next, isEdit)) next[name] = null;
  }
  return next as Partial<T>;
}

/** Only schema fields pass through from the form. Context and the selected edit ID are supplied separately. */
export function buildMutationData<T>(
  form: Partial<T>,
  schema: unknown,
  context: Record<string, unknown> | undefined,
  idKey: keyof T | 'id',
  editId: string | number | null,
) {
  const keys = Object.keys((schema as { properties?: Record<string, unknown> }).properties ?? {});
  const fields = keys.length
    ? Object.fromEntries(
        keys.filter((key) => key in form).map((key) => [key, form[key as keyof T]]),
      )
    : form;
  return { ...context, ...fields, ...(editId == null ? {} : { [idKey]: editId }) };
}
