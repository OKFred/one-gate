import type { TreeOption } from '../tree/tree';

export function buildBusinessTree(rows: ReadonlyArray<{ business?: string | null }>) {
  const roots: TreeOption<string>[] = [];
  const byPath = new Map<string, TreeOption<string>>();
  for (const { business } of rows) {
    let level = roots;
    let path = '';
    for (const name of (business ?? '').split(':').filter(Boolean)) {
      path = path ? `${path}:${name}` : name;
      let option = byPath.get(path);
      if (!option) {
        option = { id: path, name };
        byPath.set(path, option);
        level.push(option);
      }
      level = option.children ??= [];
    }
  }
  return roots;
}
