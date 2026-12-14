import assert from 'node:assert/strict';
import test from 'node:test';
import { menuPayload } from '../payload.ts';

test('retains business and notes and normalizes an empty path and icon', () => {
  const values = { name: 'Menu', parentId: null, remark: 'note', isEnabled: false };
  assert.deepEqual(menuPayload(values, { path: '', icon: '', sort: 0 }, 'system'), {
    ...values,
    icon: 'material-symbols:folder',
    path: null,
    sort: 0,
    business: 'system',
  });
});
