import {
  useCallback,
  useRef,
  type FormEvent,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { captureAuthSession, isCurrentAuthSession } from '@/utils/auth';
import type { CrudHelpers, QueryState, SchemaCrudConfig } from '../types';
import type { CrudState } from '../SchemaCrudPage';

interface UseCrudFormParams<
  TRecord,
  TFilters,
  TApiData,
  TExtra,
  TAddData,
  TUpdateData,
  TKey extends string | number,
> {
  configRef: MutableRefObject<
    SchemaCrudConfig<TRecord, TFilters, TApiData, TExtra, TAddData, TUpdateData, TKey>
  >;
  contextParamsRef: MutableRefObject<Record<string, unknown> | undefined>;
  extraContextRef: MutableRefObject<TExtra | undefined>;
  resourceIdentityRef: MutableRefObject<string>;
  resourceGenerationRef: MutableRefObject<number>;
  mountedRef: MutableRefObject<boolean>;
  stateRef: MutableRefObject<CrudState<TRecord, TFilters>>;
  helpersRef: MutableRefObject<CrudHelpers<TRecord> | null>;
  sameResource: boolean;
  editId: number | string | null;
  form: Partial<TRecord>;
  resolvedSchema: unknown;
  resolvedUpdateSchema: unknown;
  validateAdd: (data: unknown) => Record<string, string>;
  validateUpdate: (data: unknown) => Record<string, string>;
  clearErrors: () => void;
  setFieldErrors: (errors: Record<string, string>) => void;
  handleFormError: (err: unknown) => void;
  updateState: (
    updates:
      | Partial<CrudState<TRecord, TFilters>>
      | ((prev: CrudState<TRecord, TFilters>) => Partial<CrudState<TRecord, TFilters>>),
  ) => void;
  fetchList: (
    currentQuery: QueryState<TFilters>,
    silent?: boolean,
    presentation?: 'local' | 'page',
  ) => Promise<boolean>;
}

/** 管理 CRUD 弹窗表单打开/关闭、详情回填竞态守卫与提交提炼流程。 */
export function useCrudForm<
  TRecord,
  TFilters,
  TApiData,
  TExtra = unknown,
  TAddData = Record<string, unknown>,
  TUpdateData = Record<string, unknown>,
  TKey extends string | number = number,
>({
  configRef,
  contextParamsRef,
  extraContextRef,
  resourceIdentityRef,
  resourceGenerationRef,
  mountedRef,
  stateRef,
  helpersRef,
  sameResource,
  editId,
  form,
  resolvedSchema,
  resolvedUpdateSchema,
  validateAdd,
  validateUpdate,
  clearErrors,
  setFieldErrors,
  handleFormError,
  updateState,
  fetchList,
}: UseCrudFormParams<TRecord, TFilters, TApiData, TExtra, TAddData, TUpdateData, TKey>) {
  const detailRequestVersion = useRef(0);

  const cancelPendingDetail = useCallback(() => {
    detailRequestVersion.current += 1;
  }, []);

  const handleOpenAdd = () => {
    detailRequestVersion.current += 1;
    let initialForm = {
      ...configRef.current.form.defaultForm,
      ...(contextParamsRef.current || {}),
    } as Partial<TRecord>;
    if (configRef.current.form.afterOpen) {
      initialForm = configRef.current.form.afterOpen(
        initialForm,
        false,
        undefined,
        extraContextRef.current,
      );
    }
    clearErrors();
    updateState({ editId: null, form: initialForm, formOpen: true, formLoading: false });
  };

  const handleOpenEdit = async (row: TRecord) => {
    const cfg = configRef.current;
    const idKey = (cfg.apiKeyName || 'id') as keyof TRecord;
    const recordId = row[idKey] as unknown as number | string;
    const reqVersion = ++detailRequestVersion.current;
    clearErrors();

    const applyRow = (targetRow: TRecord) => {
      let initialForm = { ...targetRow } as Partial<TRecord>;
      if (cfg.form.afterOpen) {
        initialForm = cfg.form.afterOpen(initialForm, true, targetRow, extraContextRef.current);
      }
      updateState({ editId: recordId, form: initialForm, formOpen: true, formLoading: false });
    };

    if (cfg.api.detail?.loadOnEdit && cfg.api.detail.fn) {
      updateState({ editId: recordId, form: { ...row }, formOpen: true, formLoading: true });
      try {
        const payloadKey = cfg.api.detail.payloadKey || (idKey as string);
        const res = await cfg.api.detail.fn({ data: { [payloadKey]: recordId } });
        if (!mountedRef.current || reqVersion !== detailRequestVersion.current) return;
        const detailData = res.data?.data;
        const mergedRow = detailData ? ({ ...row, ...detailData } as TRecord) : row;
        applyRow(mergedRow);
      } catch {
        if (!mountedRef.current || reqVersion !== detailRequestVersion.current) return;
        updateState({ formLoading: false });
      }
      return;
    }

    applyRow(row);
  };

  const handleCloseForm = () => {
    detailRequestVersion.current += 1;
    clearErrors();
    updateState({
      editId: null,
      form: configRef.current.form.defaultForm,
      formOpen: false,
      formLoading: false,
    });
  };

  const setForm = (newForm: SetStateAction<Partial<TRecord>>) => {
    updateState((prev) => {
      const nextForm = typeof newForm === 'function' ? newForm(prev.form) : newForm;
      return { form: nextForm };
    });
  };

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!sameResource) return;
    const cfg = configRef.current;
    const identity = resourceIdentityRef.current;
    const generation = resourceGenerationRef.current;
    const session = captureAuthSession();
    const acceptsSubmit = () =>
      mountedRef.current &&
      identity === resourceIdentityRef.current &&
      generation === resourceGenerationRef.current &&
      isCurrentAuthSession(session);

    const isEdit = editId !== null && editId !== undefined;
    const activeSchema = isEdit ? resolvedUpdateSchema || resolvedSchema : resolvedSchema;
    const validate = isEdit ? validateUpdate : validateAdd;

    if (!cfg.form.validateAfterTransform) {
      const clientErrors = validate(form);
      if (Object.keys(clientErrors).length > 0) {
        setFieldErrors(clientErrors);
        return;
      }
    }

    updateState({ formLoading: true });
    try {
      let submitForm = { ...form };
      if (cfg.form.beforeSubmit) {
        submitForm = await cfg.form.beforeSubmit(submitForm, isEdit, extraContextRef.current);
      }

      const allowedKeys = Object.keys(
        (activeSchema as { properties?: Record<string, unknown> }).properties || {},
      );
      if (allowedKeys.length > 0) {
        const filtered = {} as Partial<TRecord>;
        for (const key of allowedKeys) {
          if (key in (submitForm as Record<string, unknown>)) {
            (filtered as Record<string, unknown>)[key] = (submitForm as Record<string, unknown>)[
              key
            ];
          }
        }
        submitForm = filtered;
      }

      const idKey = (cfg.apiKeyName || 'id') as keyof TRecord;
      const finalPayload = isEdit
        ? { ...(contextParamsRef.current || {}), ...submitForm, [idKey]: editId }
        : { ...(contextParamsRef.current || {}), ...submitForm };

      if (cfg.form.validateAfterTransform) {
        const clientErrors = validate(finalPayload);
        if (Object.keys(clientErrors).length > 0) {
          setFieldErrors(clientErrors);
          return;
        }
      }

      if (isEdit) {
        if (cfg.api.update) {
          await cfg.api.update({
            data: finalPayload as never,
          });
        }
      } else {
        if (cfg.api.add) {
          const addRes = await cfg.api.add({
            data: finalPayload as never,
          });
          if (cfg.form.afterAdd && acceptsSubmit() && helpersRef.current) {
            await cfg.form.afterAdd(addRes, finalPayload as Partial<TRecord>, helpersRef.current);
          }
        }
      }

      if (!acceptsSubmit()) return;
      handleCloseForm();
      const latestQuery = stateRef.current.query;
      if (isEdit) {
        fetchList(latestQuery);
      } else {
        const newQuery = { ...latestQuery, page: 1 };
        updateState({ query: newQuery });
        fetchList(newQuery);
      }
    } catch (err: unknown) {
      if (acceptsSubmit()) handleFormError(err);
    } finally {
      if (acceptsSubmit()) updateState({ formLoading: false });
    }
  };

  return {
    cancelPendingDetail,
    handleOpenAdd,
    handleOpenEdit,
    handleCloseForm,
    setForm,
    handleFormSubmit,
  };
}
