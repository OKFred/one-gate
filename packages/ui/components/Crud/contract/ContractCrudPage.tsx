import { useMemo, useRef, useState } from 'react';
import { CircularProgress } from '@mui/material';
import {
  compileFrontendValidationSchema,
  projectCardFields,
  projectFilterConfig,
  projectFormConfig,
  projectTableColumns,
} from '@hodor/contracts/frontend';
import type { CrudActionSpec, CrudResourceContract } from '@hodor/contracts/types';
import { postCrudEndpoint } from '@/api/crud';
import { showConfirm, showSnackbar } from '@/components/Notification';
import { usePermission } from '@/hooks/usePermission';
import { useTranslation } from '@/hooks/useTranslation';
import { SchemaCrudPage } from '../SchemaCrudPage';
import type { CrudHelpers, FilterFieldConfig, RowAction, SchemaCrudConfig } from '../types';
import { buildContractCardFields, buildContractTableColumns } from './cellRenderers';
import { ContractDetailDialog } from './ContractDetailDialog';
import { ContractFormRenderer } from './ContractFormRenderer';
import { renderContractIcon } from './iconRegistry';
import type { CrudExtensions } from './types';
import { evaluateCondition } from '@hodor/client/crud/values';
import { transformFilters } from '@hodor/client/crud/query';
import { initializeForm, transformForm } from '@hodor/client/crud/form';
import { createCrudApi, createSoftDelete, runApiAction } from '@hodor/client/crud/resource';

export interface ContractCrudPageProps<
  TRecord extends Record<string, unknown> = Record<string, unknown>,
> {
  contract: CrudResourceContract;
  extensions?: CrudExtensions<TRecord>;
  contextParams?: Record<string, unknown>;
  embedded?: boolean;
}

export function ContractCrudPage<
  TRecord extends Record<string, unknown> = Record<string, unknown>,
>({ contract, extensions, contextParams, embedded }: ContractCrudPageProps<TRecord>) {
  const t = useTranslation();
  const permissionState = usePermission();
  const permissionRef = useRef(permissionState);
  permissionRef.current = permissionState;

  const [actionLoadingKey, setActionLoadingKey] = useState<string | null>(null);
  const [detailRow, setDetailRow] = useState<Record<string, unknown> | null>(null);

  const projectedColumns = useMemo(() => projectTableColumns(contract), [contract]);
  const projectedCards = useMemo(() => projectCardFields(contract), [contract]);
  const projectedFilter = useMemo(() => projectFilterConfig(contract), [contract]);
  const projectedForm = useMemo(() => projectFormConfig(contract), [contract]);

  const addSchema = useMemo(() => compileFrontendValidationSchema(contract, 'add'), [contract]);
  const updateSchema = useMemo(
    () => compileFrontendValidationSchema(contract, 'update'),
    [contract],
  );

  const { meta } = projectedForm;
  const idKey = meta.apiKeyName;
  const fixedParams = contract.api?.fixedParams;

  const handleApiAction = async (
    act: CrudActionSpec,
    row: TRecord,
    helpers: CrudHelpers<TRecord>,
  ) => {
    if (!act.url) return;
    if (act.confirmMessageKey) {
      const confirmed = await showConfirm({
        message: t(act.confirmMessageKey),
        type: 'warning',
      });
      if (!confirmed) return;
    }

    const rowKey = `${act.key}:${String(row[idKey as keyof TRecord])}`;
    setActionLoadingKey(rowKey);
    try {
      const result = await runApiAction(act, row, postCrudEndpoint);
      if (result?.messageKey) {
        showSnackbar({ message: t(result.messageKey), type: result.passed ? 'success' : 'error' });
      }
      if (result?.refresh) helpers.refreshTable();
    } catch {
      // 全局 HTTP 拦截器统一展示错误
    } finally {
      setActionLoadingKey(null);
    }
  };

  const buildRowActions = (
    translate: (key: string) => string,
    _extra?: unknown,
    helpers?: CrudHelpers<TRecord>,
  ): RowAction<TRecord>[] => {
    const builtIn: RowAction<TRecord>[] = (contract.actions ?? []).map((act) => ({
      key: act.key,
      label: act.labelKey ? translate(act.labelKey) : undefined,
      color: act.color ?? 'primary',
      permissionCodes: act.permissionCodes ? [...act.permissionCodes] : undefined,
      visible: act.visibleWhen ? (row) => evaluateCondition(act.visibleWhen, row, true) : undefined,
      disabled: (row) => {
        const loading = actionLoadingKey === `${act.key}:${String(row[idKey as keyof TRecord])}`;
        if (loading) return true;
        return act.disabledWhen ? evaluateCondition(act.disabledWhen, row, true) : false;
      },
      icon: (row) => {
        const loading = actionLoadingKey === `${act.key}:${String(row[idKey as keyof TRecord])}`;
        return loading ? (
          <CircularProgress size={20} color="inherit" />
        ) : (
          renderContractIcon(act.icon)
        );
      },
      onClick: async (row, rowHelpers) => {
        if (act.type === 'detail') {
          setDetailRow(row);
        } else {
          await handleApiAction(act, row, rowHelpers);
        }
      },
    }));

    const extra = extensions?.rowActions ? extensions.rowActions(translate, helpers) : [];
    return [...builtIn, ...extra];
  };

  const hasAnyRowActions =
    (contract.actions && contract.actions.length > 0) || Boolean(extensions?.rowActions);

  const config: SchemaCrudConfig<
    TRecord,
    Record<string, unknown>,
    Record<string, unknown>,
    unknown,
    Record<string, unknown>,
    Record<string, unknown>,
    number | string
  > = {
    embedded: embedded ?? contract.embedded,
    refreshIntervalMs: contract.refreshIntervalMs,
    cursorPagination: contract.pagination?.mode === 'cursor',
    resourceKey: meta.resourceKey,
    apiKeyName: idKey as keyof TRecord,
    softDelete: createSoftDelete(contract, meta, postCrudEndpoint, (codes) =>
      permissionRef.current.hasAllPermissions(codes),
    ),
    permissions: {
      add: [...meta.permissions.add],
      edit: [...meta.permissions.edit],
      delete: [...meta.permissions.delete],
    },
    api: createCrudApi<TRecord>(contract, meta, postCrudEndpoint, extensions),
    filter: {
      defaultFilters: projectedFilter.defaultFilters,
      fields: (translate) =>
        projectedFilter.fields.map((f): FilterFieldConfig<Record<string, unknown>> => ({
          name: f.name,
          type: f.type,
          label: f.labelKey ? translate(f.labelKey) : f.name,
          placeholder: f.placeholderKey ? translate(f.placeholderKey) : undefined,
          isKeyword: f.isKeyword,
          debounceMs: f.isKeyword ? projectedFilter.keywordDebounceMs : undefined,
          searchIcon: f.isKeyword ? projectedFilter.keywordSearchIcon : undefined,
          options: f.options
            ? [
                ...(f.includeAllOption
                  ? [{ label: translate('filter.all'), value: undefined }]
                  : []),
                ...f.options.map((opt) => ({
                  label: opt.labelKey ? translate(opt.labelKey) : (opt.label ?? String(opt.value)),
                  value: opt.value === null ? undefined : opt.value,
                })),
              ]
            : undefined,
        })),
      transformRequest: (filters) => transformFilters(filters, projectedFilter.fields, fixedParams),
    },
    table: {
      columns: (translate, _extra, helpers) =>
        buildContractTableColumns(projectedColumns, translate, extensions, helpers),
      cardFields: (translate) => buildContractCardFields(projectedCards, translate, extensions),
      ...(hasAnyRowActions ? { actions: buildRowActions } : {}),
    },
    form: {
      schema: addSchema,
      updateSchema,
      defaultForm: projectedForm.defaultForm as Partial<TRecord>,
      validateAfterTransform: true,
      afterOpen: (form, isEdit, row) => {
        const next = initializeForm<TRecord>(form, projectedForm.fields, isEdit);
        return extensions?.afterOpen ? extensions.afterOpen(next, isEdit, row) : next;
      },
      beforeSubmit: async (form, isEdit) => {
        const next = transformForm<TRecord>(form, projectedForm.fields, isEdit);
        return extensions?.beforeSubmitAsync ? extensions.beforeSubmitAsync(next, isEdit) : next;
      },
      afterAdd: extensions?.afterAdd,
      renderForm: (form, setForm, isMobile, translate, _extraContext, isEdit) => (
        <ContractFormRenderer
          contract={contract}
          fields={projectedForm.fields}
          form={form}
          setForm={setForm}
          isEdit={Boolean(isEdit)}
          isMobile={isMobile}
          disabled={false}
          t={translate}
          extensions={extensions}
        />
      ),
    },
  };

  return (
    <>
      <SchemaCrudPage
        config={config}
        contextParams={contextParams}
        renderDialogs={extensions?.dialogs}
        customActions={
          extensions?.toolbarActions
            ? (helpers) =>
                typeof extensions.toolbarActions === 'function'
                  ? extensions.toolbarActions(helpers, t)
                  : extensions.toolbarActions
            : undefined
        }
      />

      {contract.detailDialog && (
        <ContractDetailDialog
          open={detailRow !== null}
          onClose={() => setDetailRow(null)}
          spec={contract.detailDialog}
          row={detailRow}
        />
      )}
    </>
  );
}
