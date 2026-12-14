type Child<Row> = Row & { children: Child<Row>[] };

/** Preserve sibling order and visit only nodes reachable from a visible root. */
export function buildTree<Row extends { id: number; parentId: number | null }>(
  rows: Row[],
  visible: (row: Row, children: readonly Child<Row>[]) => boolean = () => true,
): Child<Row>[] {
  const byParent = new Map<number | null, Row[]>();
  for (const row of rows) {
    const siblings = byParent.get(row.parentId);
    if (siblings) siblings.push(row);
    else byParent.set(row.parentId, [row]);
  }
  function visit(parentId: number | null): Child<Row>[] {
    const results: Child<Row>[] = [];
    for (const row of byParent.get(parentId) ?? []) {
      const children = visit(row.id);
      if (visible(row, children)) results.push({ ...row, children });
    }
    return results;
  }
  return visit(null);
}
