import type { FilterFieldSpec } from '@hodor/contracts/types';

export interface QueryState<TFilters> {
  page: number;
  pageSize: number;
  filters: TFilters;
}

export interface ListData<TRecord> {
  list?: TRecord[];
  total?: number;
  hasMore?: boolean;
  cursor?: string;
}

export function transformFilters(
  filters: Record<string, unknown>,
  fields: readonly FilterFieldSpec[],
  fixedParams?: Readonly<Record<string, unknown>>,
) {
  const result: Record<string, unknown> = { ...fixedParams };
  for (const [key, value] of Object.entries(filters)) {
    const transform = fields.find((field) => field.name === key)?.transform;
    if (transform === 'number') {
      const text = String(value ?? '').trim();
      result[key] = text && Number.isFinite(Number(text)) ? Number(text) : undefined;
    } else if (transform === 'boolean') {
      result[key] = value === undefined ? undefined : Boolean(value);
    } else {
      const text = transform === 'trim' && typeof value === 'string' ? value.trim() : value;
      result[key] = text === '' ? undefined : text;
    }
  }
  return result;
}

export function buildListData<TFilters, TApiData>(
  query: QueryState<TFilters>,
  context: Record<string, unknown> | undefined,
  transform: ((filters: TFilters) => TApiData) | undefined,
  cursors?: Record<number, string | undefined>,
) {
  const page = { pageNo: query.page, pageSize: query.pageSize };
  // Historical custom list adapters can override paging keys in raw filters only.
  const data = transform
    ? { ...context, ...transform(query.filters), ...page }
    : { ...page, ...context, ...query.filters };
  return (cursors ? { ...data, cursor: cursors[query.page] } : data) as TApiData;
}

export function readListPage<TRecord>(
  response: { ok?: boolean; data?: ListData<TRecord> } | undefined,
  { page, pageSize }: Pick<QueryState<unknown>, 'page' | 'pageSize'>,
  cursorPagination = false,
  requireConfirmation = false,
) {
  const data = response?.data;
  if (requireConfirmation && (response?.ok !== true || !Array.isArray(data?.list))) {
    throw new Error('The list response could not be confirmed');
  }
  const list = data?.list || [];
  if (!cursorPagination) {
    const total = data?.total || 0;
    return { list, total, filterCount: total };
  }
  const hasMore = data?.hasMore ?? false;
  return {
    list,
    hasMore,
    total: hasMore ? page * pageSize + 1 : (page - 1) * pageSize + list.length,
    filterCount: list.length,
    nextCursor: data?.cursor,
  };
}
