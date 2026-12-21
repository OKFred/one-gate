import {
  derivePermissionNamespace as coreDerivePermissionNamespace,
  resolveContractFields as coreResolveContractFields,
  resolveResourceMeta as coreResolveResourceMeta,
  type CrudResourceContract as CoreCrudResourceContract,
} from '@this-time-tech/contracts-core';
import type {
  AppScope,
  CrudFieldSpec,
  CrudOperationsSpec,
  CrudResourceContract,
  FieldPreset,
  JsonSchemaProperty,
} from './types.js';

export interface ResolvedResourceMeta {
  readonly app: AppScope;
  readonly route: string;
  readonly mountRoute: boolean;
  readonly resourceKey: string;
  readonly apiKeyName: string;
  readonly basePath: string;
  readonly permissionNamespace: string;
  readonly schemaNamespace: string;
  readonly permissions: {
    readonly read: readonly string[];
    readonly add: readonly string[];
    readonly edit: readonly string[];
    readonly delete: readonly string[];
  };
  readonly operations: Required<CrudOperationsSpec>;
  readonly endpoints: {
    readonly list: string;
    readonly listAll?: string;
    readonly get?: string;
    readonly add?: string;
    readonly update?: string;
    readonly delete?: string;
    readonly deleteWithUndo?: string;
    readonly detail?: string;
  };
}

export interface ResolvedFieldSpec {
  readonly name: string;
  readonly schema: JsonSchemaProperty;
  readonly requiredOn: readonly ('add' | 'update' | 'list' | 'detail' | 'get')[];
  readonly in: Required<Omit<NonNullable<CrudFieldSpec['in']>, 'listFilter'>> & {
    readonly listFilter?: boolean;
  };
  readonly ui: NonNullable<CrudFieldSpec['ui']>;
}

const LEGACY_PRESET_SCHEMA_PATCH: Partial<
  Record<FieldPreset | 'creatorId' | 'updaterId', JsonSchemaProperty>
> = {
  isEnabled: { description: '是否启用' },
  remark: { description: '备注' },
  createTimeUtc: { description: '创建时间', examples: [1672531199000] },
  updateTimeUtc: { description: '更新时间', examples: [1672531199000] },
  creatorId: { description: '创建人ID' },
  updaterId: { description: '更新人ID' },
};

export function deriveAppFromResource(resource: string): AppScope {
  const first = resource.split('/')[0];
  if (first === 'admin' || first === 'enterprise' || first === 'personal') {
    return first;
  }
  throw new Error(
    `Invalid resource "${resource}": must begin with admin/, enterprise/, or personal/`,
  );
}

/**
 * 委托 `@this-time-tech/contracts-core` 推导权限命名空间，并保留 one-gate 历史
 * `enterprise/organization/*` 与 `enterprise/executive/*` 顶层特例兼容。
 */
export function derivePermissionNamespace(resource: string): string {
  const coreNs = coreDerivePermissionNamespace(resource);
  if (coreNs.startsWith('enterprise.organization.')) {
    return coreNs.slice('enterprise.'.length);
  }
  if (coreNs.startsWith('enterprise.executive.')) {
    return coreNs.slice('enterprise.'.length);
  }
  return coreNs;
}

export function toCoreContract(contract: CrudResourceContract): CoreCrudResourceContract {
  const app = contract.app ?? deriveAppFromResource(contract.resource);
  const permissionNamespace =
    contract.permissionNamespace ?? derivePermissionNamespace(contract.resource);

  const normalizedFields = contract.fields.map((field) => {
    if (field.preset === 'isEnabled' && field.in?.listFilter === undefined) {
      return {
        ...field,
        in: {
          ...field.in,
          listFilter: Boolean(field.ui?.filter && field.ui.filter.show !== false),
        },
      };
    }
    return field;
  });

  return {
    ...(contract as unknown as CoreCrudResourceContract),
    app,
    permissionNamespace,
    fields: normalizedFields,
  };
}

export function resolveResourceMeta(contract: CrudResourceContract): ResolvedResourceMeta {
  const coreMeta = coreResolveResourceMeta(toCoreContract(contract));
  const { softDelete: _softDelete, ...rest } = coreMeta;
  return {
    ...rest,
    app: coreMeta.app as AppScope,
  };
}

/**
 * 委托 `@this-time-tech/contracts-core` 展开所有 preset 及默认值，同时保持 v1 字段契约零差异兼容。
 */
export function resolveContractFields(contract: CrudResourceContract): ResolvedFieldSpec[] {
  const explicitByName = new Map<string, CrudFieldSpec>(
    contract.fields.map((field) => [field.name, field]),
  );
  const coreFields = coreResolveContractFields(toCoreContract(contract));

  return coreFields.map((resolved): ResolvedFieldSpec => {
    const raw = explicitByName.get(resolved.name);
    const patchKey =
      raw?.preset ??
      (raw === undefined &&
      (resolved.name === 'createTimeUtc' ||
        resolved.name === 'updateTimeUtc' ||
        resolved.name === 'creatorId' ||
        resolved.name === 'updaterId')
        ? (resolved.name as 'createTimeUtc' | 'updateTimeUtc' | 'creatorId' | 'updaterId')
        : undefined);
    const legacyPatch = patchKey ? LEGACY_PRESET_SCHEMA_PATCH[patchKey] : undefined;
    const schema: JsonSchemaProperty = legacyPatch
      ? {
          ...resolved.schema,
          ...legacyPatch,
          ...(raw?.schema ?? {}),
        }
      : resolved.schema;

    const hadExplicitOrPresetLabelKey = Boolean(
      raw?.preset ||
      raw?.ui?.labelKey ||
      resolved.name === 'id' ||
      resolved.name === 'createTimeUtc' ||
      resolved.name === 'updateTimeUtc',
    );
    const ui: NonNullable<CrudFieldSpec['ui']> = hadExplicitOrPresetLabelKey
      ? resolved.ui
      : {
          ...resolved.ui,
          labelKey: undefined,
        };

    const omitImplicitIsEnabledFilter =
      raw?.preset === 'isEnabled' && raw.in?.listFilter === undefined;
    const { listFilter, ...baseIn } = resolved.in;
    const membership: ResolvedFieldSpec['in'] =
      omitImplicitIsEnabledFilter || listFilter === undefined ? baseIn : { ...baseIn, listFilter };

    return {
      name: resolved.name,
      schema,
      requiredOn: resolved.requiredOn,
      in: membership,
      ui,
    };
  });
}
