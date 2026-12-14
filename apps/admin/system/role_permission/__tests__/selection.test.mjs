import assert from 'node:assert/strict';
import test from 'node:test';
import { changes, groupPermissions, toggle } from '../selection.ts';

test('permission groups keep their own and descendant IDs, without synthetic parent groups', () => {
  const { roots, keys } = groupPermissions([
    { id: 1, business: 'account.mail' },
    { id: 2, business: 'account' },
    { id: 3, business: 'account.mail.settings' },
    { id: 4, business: 'billing.invoice' },
    { id: 5 },
  ]);
  assert.deepEqual(keys, [
    'account',
    'account.mail',
    'account.mail.settings',
    'billing.invoice',
    'other',
  ]);
  assert.deepEqual(
    roots.map((group) => group.key),
    ['account', 'billing.invoice', 'other'],
  );
  assert.deepEqual(roots[0].ids, [2, 1, 3]);
  assert.deepEqual(roots[0].children[0].ids, [1, 3]);
});

test('a partial group selects the remainder, a full group clears and unrelated assignments persist', () => {
  const initial = new Set([1, 9]);
  const selected = toggle(initial, [1, 2]);
  assert.deepEqual(changes(initial, selected), { added: [2], removed: [] });
  const cleared = toggle(selected, [1, 2]);
  assert.deepEqual(changes(initial, cleared), { added: [], removed: [1] });
  assert.deepEqual(changes(initial, toggle(cleared, [3])), { added: [3], removed: [1] });
  assert.deepEqual(changes(initial, toggle(cleared, [1])), { added: [], removed: [] });
  assert.deepEqual([...initial], [1, 9]);
});
