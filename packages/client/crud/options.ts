import type { OptionsSourceSpec } from '@hodor/contracts/types';
import { getValueByPath, interpolateTemplate } from './values.ts';

export interface NormalizedOption {
  value: string | number | boolean;
  label: string;
  level: number;
}

export function buildOptionsSourceKey(source: OptionsSourceSpec): string {
  return `${source.url}::${JSON.stringify(source.params ?? {})}`;
}

export function normalizeRemoteOptions(
  rawData: unknown,
  source: OptionsSourceSpec,
): NormalizedOption[] {
  const arrSource = source.listPath ? getValueByPath(rawData, source.listPath) : rawData;
  if (!Array.isArray(arrSource)) return [];

  const getOptionLabel = (item: Record<string, unknown>): string => {
    if (source.labelTemplate) return interpolateTemplate(source.labelTemplate, item);
    if (source.labelField) return String(getValueByPath(item, source.labelField) ?? '');
    return String(getValueByPath(item, source.valueField) ?? '');
  };

  if (!source.parentIdField && !source.childrenField) {
    return arrSource.map((rawItem) => {
      const item = (rawItem ?? {}) as Record<string, unknown>;
      return {
        value: getValueByPath(item, source.valueField) as string | number | boolean,
        label: getOptionLabel(item),
        level: 0,
      };
    });
  }

  // 构建树形并扁平化为带 level 缩进的选项列表
  type TreeNode = Record<string, unknown> & { __children?: TreeNode[] };
  const flatten = (nodes: TreeNode[], level: number): NormalizedOption[] => {
    const out: NormalizedOption[] = [];
    for (const node of nodes) {
      out.push({
        value: getValueByPath(node, source.valueField) as string | number | boolean,
        label: getOptionLabel(node),
        level,
      });
      const children =
        node.__children ??
        (source.childrenField ? (node[source.childrenField] as TreeNode[] | undefined) : undefined);
      if (Array.isArray(children) && children.length > 0) {
        out.push(...flatten(children, level + 1));
      }
    }
    return out;
  };

  if (source.childrenField && !source.parentIdField) {
    return flatten(arrSource as TreeNode[], 0);
  }

  const map = new Map<unknown, TreeNode>();
  const cloned: TreeNode[] = arrSource.map((raw) => {
    const item = { ...(raw as Record<string, unknown>), __children: [] as TreeNode[] };
    map.set(getValueByPath(item, source.valueField), item);
    return item;
  });

  const roots: TreeNode[] = [];
  for (const node of cloned) {
    const pid = source.parentIdField ? getValueByPath(node, source.parentIdField) : undefined;
    if (pid !== undefined && pid !== null && map.has(pid)) {
      map.get(pid)!.__children!.push(node);
    } else {
      roots.push(node);
    }
  }
  return flatten(roots, 0);
}
