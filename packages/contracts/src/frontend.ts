import {
  compileFrontendValidationSchema as coreCompileFrontendValidationSchema,
  projectCardFields as coreProjectCardFields,
  projectFilterConfig as coreProjectFilterConfig,
  projectFormConfig as coreProjectFormConfig,
  projectTableColumns as coreProjectTableColumns,
  type ProjectedCardField,
  type ProjectedFilterConfig,
  type ProjectedFormField,
  type ProjectedTableColumn,
} from '@this-time-tech/contracts-core/frontend';
import {
  resolveContractFields,
  resolveResourceMeta,
  toCoreContract,
  type ResolvedResourceMeta,
} from './defaults.js';
import type { CrudResourceContract, FilterFieldSpec, JsonPrimitive } from './types.js';

export type { ProjectedCardField, ProjectedFilterConfig, ProjectedFormField, ProjectedTableColumn };

/**
 * 委托 `@this-time-tech/contracts-core` 离线生成前端 AJV 校验 Schema。
 */
export function compileFrontendValidationSchema(
  contract: CrudResourceContract,
  mode: 'add' | 'update',
): Record<string, unknown> {
  return coreCompileFrontendValidationSchema(toCoreContract(contract), mode);
}

/**
 * 委托 `@this-time-tech/contracts-core` 投影 PC 表格列配置，并保持 v1 无 labelKey 列的静态 title 优先级。
 */
export function projectTableColumns(contract: CrudResourceContract): ProjectedTableColumn[] {
  const fieldsByName = new Map(resolveContractFields(contract).map((f) => [f.name, f]));
  return coreProjectTableColumns(toCoreContract(contract)).map((col) => {
    const field = fieldsByName.get(col.name);
    const titleKey = col.ui.titleKey ?? field?.ui.labelKey;
    return titleKey === col.titleKey ? col : { ...col, titleKey };
  });
}

/**
 * 委托 `@this-time-tech/contracts-core` 投影移动端卡片字段。
 */
export function projectCardFields(contract: CrudResourceContract): ProjectedCardField[] {
  const fieldsByName = new Map(resolveContractFields(contract).map((f) => [f.name, f]));
  return coreProjectCardFields(toCoreContract(contract)).map((card) => {
    const field = fieldsByName.get(card.name);
    const rawCardUi = field?.ui.card ? field.ui.card : undefined;
    const tableTitleKey = card.tableUi?.titleKey ?? field?.ui.labelKey;
    const labelKey = rawCardUi?.labelKey ?? field?.ui.labelKey ?? tableTitleKey;
    return labelKey === card.cardUi.labelKey
      ? card
      : {
          ...card,
          cardUi: {
            ...card.cardUi,
            labelKey,
          },
        };
  });
}

/**
 * 委托 `@this-time-tech/contracts-core` 投影筛选器字段与默认筛选状态，并补齐 one-gate `showSortControls` 排序下拉适配。
 */
export function projectFilterConfig(contract: CrudResourceContract): ProjectedFilterConfig {
  const base = coreProjectFilterConfig(toCoreContract(contract));
  const fieldsByName = new Map(resolveContractFields(contract).map((f) => [f.name, f]));
  const normalizedFields: FilterFieldSpec[] = base.fields.map((spec) => {
    const field = fieldsByName.get(spec.name);
    if (!field || spec.isKeyword) return spec;
    const fUi = field.ui.filter ? field.ui.filter : undefined;
    const labelKey = fUi?.labelKey ?? field.ui.labelKey;
    return labelKey === spec.labelKey ? spec : { ...spec, labelKey };
  });

  if (!contract.filters?.showSortControls || (contract.filters.sortableFields?.length ?? 0) === 0) {
    return {
      ...base,
      fields: normalizedFields,
    };
  }

  const sortable = contract.filters.sortableFields ?? [];
  const defaultOrderBy = contract.filters.defaultSort?.orderBy ?? sortable[0] ?? 'id';
  const defaultDescend = contract.filters.defaultSort?.descend ?? false;

  const defaultFilters: Record<string, JsonPrimitive> = {
    ...base.defaultFilters,
    orderBy: defaultOrderBy,
    descend: defaultDescend,
    ...(contract.filters?.defaultFilters ?? {}),
    ...(contract.api?.fixedParams ?? {}),
  };

  return {
    ...base,
    fields: [
      ...normalizedFields,
      {
        name: 'orderBy',
        type: 'select',
        labelKey: 'filter.orderBy',
        defaultValue: defaultOrderBy,
        options: sortable.map((s) => ({
          value: s,
          labelKey: contract.filters?.sortFieldLabelKeys?.[s],
          label: contract.filters?.sortFieldLabelKeys?.[s] ? undefined : s === 'id' ? 'ID' : s,
        })),
      },
      {
        name: 'descend',
        type: 'select',
        labelKey: 'filter.sortOrder',
        defaultValue: defaultDescend,
        options: [
          { labelKey: 'filter.asc', value: false },
          { labelKey: 'filter.desc', value: true },
        ],
      },
    ],
    defaultFilters,
  };
}

/**
 * 委托 `@this-time-tech/contracts-core` 投影表单字段与默认表单值。
 */
export function projectFormConfig(contract: CrudResourceContract): {
  readonly meta: ResolvedResourceMeta;
  readonly fields: readonly ProjectedFormField[];
  readonly defaultForm: Record<string, unknown>;
} {
  const meta = resolveResourceMeta(contract);
  const coreProjected = coreProjectFormConfig(toCoreContract(contract));
  const fieldsByName = new Map(resolveContractFields(contract).map((f) => [f.name, f]));

  const fields = coreProjected.fields.map((formField) => {
    const field = fieldsByName.get(formField.name);
    const fUi = field?.ui.form ? field.ui.form : undefined;
    const labelKey = fUi?.labelKey ?? field?.ui.labelKey;
    return labelKey === formField.labelKey
      ? formField
      : {
          ...formField,
          labelKey,
          ui: {
            ...formField.ui,
            labelKey,
          },
        };
  });

  return {
    meta,
    fields,
    defaultForm: coreProjected.defaultForm,
  };
}
