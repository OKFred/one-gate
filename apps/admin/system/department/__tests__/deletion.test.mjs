import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteDepartment } from '../deletion.ts';

test('deletion sends the original update version exactly once, even when the reply is lost', async () => {
  const calls = [];
  const result = await deleteDepartment({ id: 2, updateTimeUtc: 0 }, async (input) => {
    calls.push(input);
    throw new Error('network down');
  });
  assert.deepEqual(calls, [{ id: 2, expectedUpdateTimeUtc: 0 }]);
  assert.deepEqual(result, { receipt: null });
});

test('login failures do not create undo entries, business errors are distinguished from unknown outcomes', async () => {
  const target = { id: 2, updateTimeUtc: null };
  assert.equal(
    await deleteDepartment(target, async () => {
      throw { status: 401, data: { ok: false } };
    }),
    null,
  );
  const rejection = await deleteDepartment(target, async () => {
    throw { status: 200, data: { ok: false, data: { code: 'conflict' } } };
  });
  assert.equal(rejection.deletionFailure.code, 'conflict');
  assert.equal(rejection.receipt, null);
});
