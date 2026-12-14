import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTree, filterTree, parentOptions } from '../tree.ts';

const rows = [
  { id: 4, name: 'Leaf', parentId: 2, isEnabled: true, note: 'Saved' },
  { id: 1, name: 'Root', isEnabled: false },
  { id: 2, name: 'Branch', parentId: 1, isEnabled: true },
  { id: 3, name: 'Sibling', parentId: 1, isEnabled: false },
  { id: 5, name: 'Orphan', parentId: 99, isEnabled: true },
];
const detail = (row) => row.note;

test('flat input stays immutable, with late parents linked and unknown parents at the root', () => {
  const roots = buildTree(rows);
  assert.deepEqual(
    roots.map(({ item }) => item.id),
    [1, 5],
  );
  assert.deepEqual(
    roots[0].children.map(({ item }) => item.id),
    [2, 3],
  );
  assert.equal(roots[0].children[0].children[0].item.id, 4);
  assert.ok(rows.every((row) => !Object.hasOwn(row, 'children')));
});

test('editing excludes a whole branch from possible parents, including unfiltered descendants', () => {
  assert.deepEqual(parentOptions(rows, 2), [
    { id: 1, name: 'Root', depth: 0 },
    { id: 3, name: 'Sibling', depth: 1 },
    { id: 5, name: 'Orphan', depth: 0 },
  ]);
  assert.equal(parentOptions(rows).find(({ id }) => id === 4)?.depth, 2);
});

test('combined keyword and status retain ancestor paths but omit unmatched siblings', () => {
  const { visible, expanded } = filterTree(rows, { keyword: 'sAvEd', isEnabled: true }, detail);
  assert.deepEqual(expanded, ['1', '2']);
  assert.equal(visible.length, 1);
  assert.equal(visible[0].children.length, 1);
  assert.equal(visible[0].children[0].children[0].item.id, 4);
  assert.deepEqual(filterTree(rows, { keyword: 'Leaf', isEnabled: false }, detail).visible, []);
});

test('filtering by parent name alone preserves and expands its subtree', () => {
  const { visible, expanded } = filterTree(rows, { keyword: 'ROOT' }, detail);
  assert.deepEqual(expanded, ['1', '2']);
  assert.equal(visible[0].children.length, 2);
  assert.equal(visible[0].children[0].children[0].item.id, 4);
});
