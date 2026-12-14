export interface PermissionGroup<T> {
  key: string;
  permissions: T[];
  children: PermissionGroup<T>[];
  ids: number[];
}

/** 只展示已有业务组，缺少直属父组时保持根节点。 */
export function groupPermissions<T extends { id: number; business?: string | null }>(
  permissions: readonly T[],
) {
  const groups = new Map<string, PermissionGroup<T>>();
  for (const permission of permissions) {
    const key = permission.business || 'other';
    let group = groups.get(key);
    if (!group) {
      group = { key, permissions: [], children: [], ids: [] };
      groups.set(key, group);
    }
    group.permissions.push(permission);
    group.ids.push(permission.id);
  }
  const roots: PermissionGroup<T>[] = [];
  const keys = [...groups.keys()].sort();
  for (const key of keys) {
    const separator = key.lastIndexOf('.');
    const parent = separator > 0 ? groups.get(key.slice(0, separator)) : undefined;
    (parent?.children ?? roots).push(groups.get(key)!);
  }
  // 一次汇总后代，选中状态变化只需重新统计。
  function collect(group: PermissionGroup<T>) {
    for (const child of group.children) {
      collect(child);
      group.ids.push(...child.ids);
    }
  }
  roots.forEach(collect);
  return { roots, keys };
}

export function toggle<T>(source: Set<T>, values: T[]) {
  const next = new Set(source);
  const remove = values.every((value) => source.has(value));
  for (const value of values) {
    if (remove) next.delete(value);
    else next.add(value);
  }
  return next;
}

export function changes(initial: Set<number>, selected: Set<number>) {
  const added = [...selected].filter((id) => !initial.has(id));
  const removed = [...initial].filter((id) => !selected.has(id));
  return { added, removed };
}
