import { useEffect } from 'react';
import type { FilterFieldConfig, QueryState } from '../types';
import type { CrudState } from '../SchemaCrudPage';

interface UseCrudFiltersParams<TRecord, TFilters> {
  filterFields: FilterFieldConfig<TFilters>[];
  defaultFilters: TFilters;
  query: QueryState<TFilters>;
  keywordInput: string;
  updateState: (
    updates:
      | Partial<CrudState<TRecord, TFilters>>
      | ((prev: CrudState<TRecord, TFilters>) => Partial<CrudState<TRecord, TFilters>>),
  ) => void;
  fetchList: (currentQuery: QueryState<TFilters>) => Promise<boolean>;
}

/** 管理 CRUD 关键词防抖检索、筛选变更、筛选清空与激活态统计。 */
export function useCrudFilters<TRecord, TFilters>({
  filterFields,
  defaultFilters,
  query,
  keywordInput,
  updateState,
  fetchList,
}: UseCrudFiltersParams<TRecord, TFilters>) {
  const keywordFieldMeta = filterFields.find((f) => f.isKeyword || f.name === 'keyword');
  const keywordFieldName = (keywordFieldMeta?.name as string | undefined) || 'keyword';
  const keywordDebounceMs = keywordFieldMeta?.debounceMs ?? 500;

  useEffect(() => {
    const filtersRecord = query.filters as unknown as Record<string, unknown>;
    if (keywordFieldName in filtersRecord) {
      const currentKeyword = (filtersRecord[keywordFieldName] as string) ?? '';
      if (keywordInput !== currentKeyword) {
        updateState({ isSearching: true });
        const timer = setTimeout(() => {
          const newQuery = {
            ...query,
            page: 1,
            filters: { ...query.filters, [keywordFieldName]: keywordInput },
          };
          updateState({ query: newQuery, cursorMap: {} });
          fetchList(newQuery);
        }, keywordDebounceMs);

        return () => clearTimeout(timer);
      }
    }
  }, [keywordInput, keywordFieldName, keywordDebounceMs, query, fetchList, updateState]);

  const handleFilterChange = (
    key: keyof TFilters,
    value: boolean | string | number | undefined,
  ) => {
    if (key === keywordFieldName || key === 'keyword') {
      updateState({ keywordInput: (value as string) ?? '' });
    } else {
      const newQuery = {
        ...query,
        page: 1,
        filters: {
          ...query.filters,
          [key]: value,
        },
      };
      updateState({ query: newQuery, cursorMap: {} });
      fetchList(newQuery);
    }
  };

  const handleClearFilters = () => {
    const newQuery = {
      page: 1,
      pageSize: query.pageSize,
      filters: defaultFilters,
    };
    updateState({ query: newQuery, cursorMap: {}, keywordInput: '' });
    fetchList(newQuery);
  };

  const defaultRecord = defaultFilters as Record<string, unknown>;
  const currentRecord = query.filters as Record<string, unknown>;
  const hasActiveFilters = Object.keys(currentRecord).some((key) => {
    if (key === keywordFieldName || key === 'keyword') return !!keywordInput;
    return currentRecord[key] !== defaultRecord[key];
  });

  return {
    handleFilterChange,
    handleClearFilters,
    hasActiveFilters,
  };
}
