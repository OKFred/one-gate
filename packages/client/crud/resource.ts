import type { ResolvedResourceMeta } from '@hodor/contracts';
import type { CrudResourceContract, CrudActionSpec } from '@hodor/contracts/types';
import type { ListData } from './query.ts';
import { getValueByPath, resolvePayloadMap } from './values.ts';

type Data = Record<string, unknown>;
type Key = string | number;
type Request = { data: Data; errorPresentation?: 'local' | 'global' };
type Result<T> = Promise<{ data: { ok?: boolean; data?: T } }>;
type Post = <T = unknown>(path: string, request: Request) => Result<T>;

export interface CrudAdapters<T> {
  listAdapter?: (args: Request) => Result<ListData<T>>;
  mutationAdapter?: {
    add?: (args: { data: Data }) => Promise<unknown>;
    update?: (args: { data: Data }) => Promise<unknown>;
    delete?: (args: { data: { id: Key } }) => Promise<unknown>;
  };
}

export function createCrudApi<T>(
  contract: CrudResourceContract,
  { endpoints, apiKeyName, operations }: ResolvedResourceMeta,
  post: Post,
  adapters?: CrudAdapters<T>,
) {
  const { listAdapter, mutationAdapter } = adapters ?? {};
  const { list, detail, add, update, delete: remove } = endpoints;
  return {
    list:
      listAdapter ??
      ((args: Request) =>
        post<ListData<T>>(list, {
          data: { ...contract.api?.fixedParams, ...args.data },
          errorPresentation: args.errorPresentation,
        })),
    detail:
      detail && contract.api?.loadDetailOnEdit
        ? {
            loadOnEdit: true,
            payloadKey: apiKeyName,
            fn: (args: Request) => post<Partial<T>>(detail, args),
          }
        : undefined,
    add:
      !contract.readonly && operations.add && add
        ? (mutationAdapter?.add ?? ((args: { data: Data }) => post(add, args)))
        : undefined,
    update:
      !contract.readonly && operations.update && update
        ? (mutationAdapter?.update ?? ((args: { data: Data }) => post(update, args)))
        : undefined,
    delete:
      !contract.readonly && operations.delete && remove
        ? (mutationAdapter?.delete ??
          (({ data }: { data: { id: Key } }) => post(remove, { data: { [apiKeyName]: data.id } })))
        : undefined,
  };
}

export function createSoftDelete(
  contract: CrudResourceContract,
  meta: ResolvedResourceMeta,
  post: Post,
  hasAll: (codes: string[]) => boolean,
) {
  const sd = contract.softDelete;
  if (contract.readonly || !sd) return undefined;
  const { apiKeyName, endpoints, permissions, basePath } = meta;
  const deletePath = sd.deletePath ?? endpoints.deleteWithUndo ?? `${basePath}/deleteWithUndo`;
  const getPath = sd.getPath ?? endpoints.get ?? `${basePath}/get`;
  const timeField = sd.expectedUpdateTimeField ?? 'updateTimeUtc';
  const recycle = sd.recycleBinPermissions ?? [];
  const read = sd.verifyReadPermissions ?? permissions.read;
  return {
    resourceType: sd.resourceType,
    displayName: (row: Data) => String(getValueByPath(row, sd.displayNameField) ?? ''),
    expectedUpdateTimeUtc: (row: Data) =>
      (getValueByPath(row, timeField) as number | null | undefined) ?? null,
    confirmationContent: (_row: Data, translate: (key: string) => string) =>
      translate(sd.confirmMessageKey),
    delete: (args: {
      data: { id: Key; expectedUpdateTimeUtc: number | null };
      errorPresentation: 'local';
    }) => post(deletePath, args),
    canOpenRecycleBin: () => !recycle.length || hasAll([...recycle]),
    verifyCurrent: getPath
      ? async (row: Data): Promise<true | null> => {
          if (read.length && !hasAll([...read])) return null;
          const id = row[apiKeyName];
          try {
            const res = await post<Data>(getPath, {
              data: { [apiKeyName]: id },
              errorPresentation: 'local',
            });
            return res.data?.ok === true && res.data.data?.[apiKeyName] === id ? true : null;
          } catch {
            return null;
          }
        }
      : undefined,
    retryableErrorCodes: sd.retryableErrorCodes,
    stateChangedErrorCodes: sd.stateChangedErrorCodes,
  };
}

export async function runApiAction(action: CrudActionSpec, row: Data, post: Post) {
  if (!action.url) return;
  const { data } = await post(action.url, { data: resolvePayloadMap(action.payloadMap, row) });
  const passed = action.successCheck === 'truthyData' ? Boolean(data?.data) : data?.ok !== false;
  return {
    passed,
    messageKey: passed ? action.successMessageKey : action.errorMessageKey,
    refresh: passed && action.refreshAfter,
  };
}
