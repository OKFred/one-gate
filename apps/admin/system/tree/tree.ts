export interface TreeOption<T extends number | string> {
  id: T;
  name: string;
  children?: TreeOption<T>[];
}

export interface TreeValues {
  name: string;
  parentId: number | null;
  isEnabled: boolean;
  remark: string | null;
}

export interface TreeRecord {
  id: number;
  name?: string;
  parentId?: number | null;
  isEnabled?: boolean;
}

export interface TreeQuery {
  descend?: boolean;
  keyword?: string;
  isEnabled?: boolean;
}

export interface Branch<T> {
  item: T;
  children: Branch<T>[];
}

/** 输入为扁平列表。保留原始顺序及孤立根节点，不把 children 写回 API 记录。 */
export function buildTree<T extends TreeRecord>(items: T[]): Branch<T>[] {
  const branches = new Map<number, Branch<T>>();
  for (const item of items) branches.set(item.id, { item, children: [] });
  const roots: Branch<T>[] = [];
  for (const branch of branches.values()) {
    const parentId = branch.item.parentId;
    const parent = parentId == null ? undefined : branches.get(parentId);
    (parent?.children ?? roots).push(branch);
  }
  return roots;
}

export function filterTree<T extends TreeRecord>(
  items: T[],
  query: TreeQuery,
  detail: (item: T) => string | null | undefined,
) {
  const keyword = query.keyword?.toLowerCase();
  function filter(nodes: Branch<T>[]): Branch<T>[] {
    const matches: Branch<T>[] = [];
    for (const { item, children } of nodes) {
      const descendants = filter(children);
      const enabled = query.isEnabled === undefined || item.isEnabled === query.isEnabled;
      const found =
        !keyword ||
        item.name?.toLowerCase().includes(keyword) ||
        detail(item)?.toLowerCase().includes(keyword);
      // 关键词命中后代时保留其父链；仅命中父级时保留原有子树。
      if ((enabled && found) || (keyword && descendants.length)) {
        matches.push({ item, children: descendants.length ? descendants : children });
      }
    }
    return matches;
  }
  const roots = buildTree(items);
  const visible = keyword || query.isEnabled !== undefined ? filter(roots) : roots;
  const expanded: string[] = [];
  function expand(nodes: Branch<T>[]) {
    for (const { item, children } of nodes) {
      if (!children.length) continue;
      expanded.push(String(item.id));
      expand(children);
    }
  }
  expand(visible);
  return { visible, expanded };
}

export function parentOptions(items: TreeRecord[], editingId?: number) {
  const options: { id: number; name: string; depth: number }[] = [];
  function visit(nodes: Branch<TreeRecord>[], depth: number) {
    for (const { item, children } of nodes) {
      if (item.id === editingId) continue; // 整棵子树都不能成为自己的父级
      options.push({ id: item.id, name: item.name ?? '', depth });
      visit(children, depth + 1);
    }
  }
  visit(buildTree(items), 0);
  return options;
}
