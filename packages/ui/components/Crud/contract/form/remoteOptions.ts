import { useEffect, useState } from 'react';
import type { ProjectedFormField } from '@hodor/contracts/frontend';
import type { OptionsSourceSpec } from '@hodor/contracts/types';
import { postCrudEndpoint } from '@/api/crud';
import {
  buildOptionsSourceKey,
  normalizeRemoteOptions,
  type NormalizedOption,
} from '@hodor/client/crud/options';

/** 拉取表单字段声明的所有远程 optionsSource 数据源。 */
export function useRemoteOptions(
  allFields: readonly ProjectedFormField[],
): Record<string, NormalizedOption[]> {
  const [remoteOptions, setRemoteOptions] = useState<Record<string, NormalizedOption[]>>({});

  const optionsSourcesSerialized = JSON.stringify(
    allFields
      .map((f) => f.ui.optionsSource)
      .filter((src): src is OptionsSourceSpec => Boolean(src)),
  );

  useEffect(() => {
    let active = true;
    const rawList = JSON.parse(optionsSourcesSerialized) as OptionsSourceSpec[];
    const sourcesToFetch: Array<{ key: string; spec: OptionsSourceSpec }> = [];
    const seenKeys = new Set<string>();

    for (const src of rawList) {
      const key = buildOptionsSourceKey(src);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        sourcesToFetch.push({ key, spec: src });
      }
    }

    if (sourcesToFetch.length === 0) return;

    void Promise.all(
      sourcesToFetch.map(async ({ key, spec }) => {
        try {
          const res = await postCrudEndpoint<unknown>(spec.url, {
            data: (spec.params ?? {}) as Record<string, unknown>,
          });
          if (!active) return;
          const normalized = normalizeRemoteOptions(res.data?.data, spec);
          setRemoteOptions((prev) => ({ ...prev, [key]: normalized }));
        } catch {
          // 远程下拉请求异常由全局拦截器统一提示
        }
      }),
    );

    return () => {
      active = false;
    };
  }, [optionsSourcesSerialized]);

  return remoteOptions;
}
