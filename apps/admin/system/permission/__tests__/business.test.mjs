import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBusinessTree } from '../business.ts';

test('permission paths merge by full prefix and preserve the order returned by the server', () => {
  const rows = ['one:item', 'two:item', 'one:item', 'one::other', null].map((business) => ({
    business,
  }));
  const roots = buildBusinessTree(rows);
  assert.deepEqual(
    roots.map(({ id }) => id),
    ['one', 'two'],
  );
  assert.deepEqual(
    roots[0].children.map(({ id }) => id),
    ['one:item', 'one:other'],
  );
  assert.deepEqual(
    roots[1].children.map(({ id }) => id),
    ['two:item'],
  );
});
