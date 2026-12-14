import assert from 'node:assert/strict';
import test from 'node:test';
import { changes } from '../selection.ts';
import { loadSelection, savePermissions } from '../service.ts';

const ok = (data) => ({ ok: true, data });
const rows = (...ids) => Promise.resolve(ok(ids.map((id) => ({ id }))));

test('a failed write waits for the other write and reconciles only the pending changes', async () => {
  const calls = [];
  const pending = { added: [20], removed: [10] };
  const { resolve, promise } = Promise.withResolvers();
  const result = savePermissions(7, pending, {
    add(input) {
      calls.push(input);
      return promise;
    },
    remove(input) {
      calls.push(input);
      throw new Error('offline');
    },
  });
  let finished = false;
  void result.then(() => {
    finished = true;
  });
  await new Promise((done) => setImmediate(done));
  assert.equal(finished, false);
  resolve(ok(1));
  const remaining = await result;
  assert.deepEqual(remaining, { added: [], removed: [10] });
  const snapshot = await loadSelection(rows(10, 20, 30, 40), rows(10, 20, 30), remaining);
  const afterRevocation = await loadSelection(rows(10, 20, 30), rows(10, 30), remaining);
  assert.deepEqual([...afterRevocation.selected], [30]);
  assert.deepEqual(changes(snapshot.initial, snapshot.selected), { added: [], removed: [10] });
  assert.deepEqual([...snapshot.selected], [20, 30]);
  assert.deepEqual(calls, [
    { roleId: 7, permissionIds: [20] },
    { roleId: 7, permissionIds: [10] },
  ]);
});

test('never treats incomplete counts as success or malformed reads as empty assignments', async () => {
  for (const outcome of [ok(0), { ok: false, data: 1 }, undefined]) {
    assert.deepEqual(
      await savePermissions(
        2,
        { added: [4], removed: [] },
        {
          add: async () => outcome,
          remove: () => assert.fail('empty batch'),
        },
      ),
      { added: [4], removed: [] },
    );
  }
  await assert.rejects(loadSelection(rows(4), Promise.resolve(ok(null))));
  await assert.rejects(loadSelection(Promise.resolve({ ok: false, data: [] }), rows()));
  const snapshot = await loadSelection(rows(2, 4), rows(2), { added: [4, 6], removed: [7] });
  assert.deepEqual(changes(snapshot.initial, snapshot.selected), { added: [4], removed: [] });
});

test('confirmed revokes and disabled grants cannot be reapplied on reconciliation', async () => {
  const pending = await savePermissions(
    2,
    { added: [4, 6], removed: [3] },
    {
      add: async () => {
        throw new Error('lost response');
      },
      remove: async () => ok(1),
    },
  );
  assert.deepEqual(pending, { added: [4, 6], removed: [] });
  const catalog = Promise.resolve(
    ok([
      { id: 3, isEnabled: true },
      { id: 4, isEnabled: false },
      { id: 6, isEnabled: true },
    ]),
  );
  const snapshot = await loadSelection(catalog, rows(3), pending);
  assert.deepEqual(changes(snapshot.initial, snapshot.selected), { added: [6], removed: [] });
  assert.equal(
    await savePermissions(
      2,
      { added: [6], removed: [] },
      { add: async () => ok(1), remove: () => assert.fail() },
    ),
    undefined,
  );
});
