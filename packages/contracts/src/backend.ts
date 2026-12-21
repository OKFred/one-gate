import { compileBackendSchemas as coreCompileBackendSchemas } from '@this-time-tech/contracts-core/backend';
import {
  resolveContractFields,
  resolveResourceMeta,
  toCoreContract,
  type ResolvedResourceMeta,
} from './defaults.js';
import type { CrudResourceContract, FilterFieldSpec, JsonSchemaProperty } from './types.js';

export interface CompiledBackendSchemas {
  readonly meta: ResolvedResourceMeta;
  readonly sortableKeys: readonly string[];
  readonly voProperties: Readonly<Record<string, JsonSchemaProperty>>;
  readonly listReq: JsonSchemaProperty;
  readonly listRes: JsonSchemaProperty;
  readonly listAllReq?: JsonSchemaProperty;
  readonly listAllRes?: JsonSchemaProperty;
  readonly getReq: JsonSchemaProperty;
  readonly getRes: JsonSchemaProperty;
  readonly addReq?: JsonSchemaProperty;
  readonly updateReq?: JsonSchemaProperty;
  readonly deleteReq?: JsonSchemaProperty;
  readonly deleteWithUndoReq?: JsonSchemaProperty;
  readonly deleteWithUndoRes?: JsonSchemaProperty;
  readonly idRes: JsonSchemaProperty;
}

const ONE_GATE_LIST_ALL_REQ_BASE: Readonly<Record<string, JsonSchemaProperty>> = {
  descend: { type: 'boolean', description: '是否降序' },
};

const ONE_GATE_LIST_REQ_BASE: Readonly<Record<string, JsonSchemaProperty>> = {
  ...ONE_GATE_LIST_ALL_REQ_BASE,
  keyword: { type: 'string', examples: [''], description: '关键词' },
  pageNo: { type: 'number', minimum: 1, default: 1, description: '页码' },
  pageSize: { type: 'number', minimum: 1, maximum: 1000, default: 10, description: '每页记录数' },
};

const ONE_GATE_LIST_RES_BASE: Readonly<Record<string, JsonSchemaProperty>> = {
  total: { type: 'number', description: '总记录数' },
  totalPage: { type: 'number', description: '总页数' },
  currentPage: { type: 'number', description: '当前页码' },
  pageSize: { type: 'number', description: '每页记录数' },
};

function inferExtraFilterProperty(extra: FilterFieldSpec): JsonSchemaProperty {
  if (extra.type === 'switch') {
    return { type: 'boolean' };
  }
  if (extra.options && extra.options.length > 0) {
    const sample = extra.options.find((o) => o.value !== undefined && o.value !== null)?.value;
    return {
      type:
        typeof sample === 'number' ? 'number' : typeof sample === 'boolean' ? 'boolean' : 'string',
    };
  }
  return { type: 'string' };
}

function patchObjectProperties(
  schema: JsonSchemaProperty,
  voMap: Readonly<Record<string, JsonSchemaProperty>>,
  overrides: Readonly<Record<string, JsonSchemaProperty>> = {},
): JsonSchemaProperty {
  const rawProps = (schema.properties ?? {}) as Record<string, JsonSchemaProperty>;
  const nextProps: Record<string, JsonSchemaProperty> = {};
  for (const [key, prop] of Object.entries(rawProps)) {
    nextProps[key] = overrides[key] ?? voMap[key] ?? prop;
  }
  return {
    ...schema,
    properties: nextProps,
  };
}

/**
 * 委托 `@this-time-tech/contracts-core` 编译后端 JSON Schema 集合，并保持与既有 OpenAPI 契约 100% 兼容。
 */
export function compileBackendSchemas(contract: CrudResourceContract): CompiledBackendSchemas {
  const meta = resolveResourceMeta(contract);
  const fields = resolveContractFields(contract);
  const core = coreCompileBackendSchemas(toCoreContract(contract));

  const voProperties: Record<string, JsonSchemaProperty> = {};
  for (const [name, coreProp] of Object.entries(core.voProperties)) {
    const resolved = fields.find((f) => f.name === name);
    if (!resolved) {
      voProperties[name] = coreProp;
      continue;
    }
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(resolved.schema)) {
      if (k === 'ui') continue;
      cleaned[k] = v;
    }
    if (cleaned.nullable === true && typeof cleaned.type === 'string') {
      cleaned.type = [cleaned.type, 'null'];
    }
    voProperties[name] = cleaned;
  }

  const extraFilterOverrides: Record<string, JsonSchemaProperty> = {};
  for (const extra of contract.filters?.extraFields ?? []) {
    if (extra.name === 'keyword' || extra.name in voProperties) continue;
    extraFilterOverrides[extra.name] = inferExtraFilterProperty(extra);
  }

  const listReq = patchObjectProperties(core.listReq, voProperties, {
    ...ONE_GATE_LIST_REQ_BASE,
    ...extraFilterOverrides,
  });

  const coreListResProps = (core.listRes.properties ?? {}) as Record<string, JsonSchemaProperty>;
  const coreListItems = ((coreListResProps.list?.items ?? {}) as JsonSchemaProperty) ?? {};
  const listRes: JsonSchemaProperty = {
    ...core.listRes,
    properties: {
      ...ONE_GATE_LIST_RES_BASE,
      list: {
        ...coreListResProps.list,
        items: patchObjectProperties(coreListItems, voProperties),
      },
    },
  };

  const listAllReq = core.listAllReq
    ? patchObjectProperties(core.listAllReq, voProperties, {
        ...ONE_GATE_LIST_ALL_REQ_BASE,
        ...extraFilterOverrides,
      })
    : undefined;

  const listAllRes = core.listAllRes
    ? {
        ...core.listAllRes,
        items: patchObjectProperties(
          (core.listAllRes.items ?? {}) as JsonSchemaProperty,
          voProperties,
        ),
      }
    : undefined;

  const getReq = patchObjectProperties(core.getReq, voProperties);
  const getRes = patchObjectProperties(core.getRes, voProperties);
  const addReq = core.addReq ? patchObjectProperties(core.addReq, voProperties) : undefined;
  const updateReq = core.updateReq
    ? patchObjectProperties(core.updateReq, voProperties)
    : undefined;
  const deleteReq = core.deleteReq
    ? patchObjectProperties(core.deleteReq, voProperties)
    : undefined;

  const deleteWithUndoReq = core.deleteWithUndoReq
    ? {
        ...core.deleteWithUndoReq,
        properties: {
          ...((core.deleteWithUndoReq.properties ?? {}) as Record<string, JsonSchemaProperty>),
          expectedUpdateTimeUtc: {
            ...(((core.deleteWithUndoReq.properties as Record<string, JsonSchemaProperty>)
              ?.expectedUpdateTimeUtc as JsonSchemaProperty) ?? {}),
            description: '乐观锁更新时间',
          },
        },
      }
    : undefined;

  return {
    meta,
    sortableKeys: core.sortableKeys,
    voProperties,
    listReq,
    listRes,
    ...(listAllReq ? { listAllReq } : {}),
    ...(listAllRes ? { listAllRes } : {}),
    getReq,
    getRes,
    ...(addReq ? { addReq } : {}),
    ...(updateReq ? { updateReq } : {}),
    ...(deleteReq ? { deleteReq } : {}),
    ...(deleteWithUndoReq ? { deleteWithUndoReq } : {}),
    ...(core.deleteWithUndoRes ? { deleteWithUndoRes: core.deleteWithUndoRes } : {}),
    idRes: voProperties[meta.apiKeyName] ?? core.idRes,
  };
}
