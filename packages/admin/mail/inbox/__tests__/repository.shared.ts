import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
import { onDelete, onInsert, onUpdate } from '../../account/repository';
import type { Entry, Snapshot } from '../batch';
import { commitBatch, knownUids, listMessages, loadState, saveState } from '../repository';

export async function checkReadState() {
  const account = {
    mailAddress: 'reader@example.test',
    password: 'synthetic',
    nickname: 'Reader',
    host: 'smtp.example.test',
    port: 465,
    isEnabled: true,
    scope: 'sys' as const,
    creatorId: 1,
  };
  const id = await onInsert(account);
  const other = await onInsert({ ...account, mailAddress: 'other@example.test' });
  const guard = sql`EXISTS (SELECT 1 FROM mail_account WHERE id = ${id} AND is_enabled)`;
  expect(await loadState(id, 'inbox')).toBeNull();
  expect(await saveState(id, 'inbox', 1, 'missing')).toBe(false);
  expect(await saveState(id, 'inbox', 0, 'first', guard)).toBe(true);
  expect(await saveState(id, 'inbox', 0, 'replay')).toBe(false);
  expect(await saveState(id, 'sent', 0, 'outbox')).toBe(true);
  expect(await saveState(other, 'inbox', 0, 'separate')).toBe(true);
  const writes = await Promise.all(
    ['manual', 'scheduled'].map((payload) => saveState(id, 'inbox', 1, payload, guard)),
  );
  expect(writes.filter(Boolean)).toHaveLength(1);
  const winner = { version: 2, payload: writes[0] ? 'manual' : 'scheduled' };
  expect(await loadState(id, 'inbox')).toEqual(winner);
  expect(await loadState(id, 'sent')).toEqual({ version: 1, payload: 'outbox' });
  await onUpdate(id, { isEnabled: false });
  expect(await loadState(id, 'inbox', guard)).toBeNull();
  expect(await saveState(id, 'inbox', 2, 'revoked', guard)).toBe(false);
  expect(await loadState(id, 'inbox')).toEqual(winner);
  await onDelete(id);
  expect(await loadState(id, 'inbox')).toBeNull();
  expect(await loadState(id, 'sent')).toBeNull();
  expect(await loadState(other, 'inbox')).toEqual({ version: 1, payload: 'separate' });
  expect(await saveState(id, 'inbox', 0, 'revoked', guard)).toBe(false);
  await expect(saveState(id, 'inbox', 0, 'do-not-log')).rejects.toThrow(
    /^Mail read state storage failed$/,
  );

  const reader = await onInsert({ ...account, mailAddress: 'batches@example.test' });
  await checkBatches(reader, other);
}

function entry(uid: number, key = uid): Entry {
  return {
    messageKey: `message-${key}`,
    preview: {
      uid,
      peer: 'test@example.test',
      subject: `Test ${uid}`,
      snippet: '测试',
      date: null,
    },
  };
}

function batch(...entries: Entry[]): Snapshot {
  return { binding: 'reader', uidValidity: 10, lastUid: 0xffffffff, entries };
}

async function checkBatches(id: number, other: number) {
  const guard = sql`EXISTS (SELECT 1 FROM mail_account WHERE id = ${id} AND is_enabled)`;
  const write = (version: number, snapshot: Snapshot, reset = false) =>
    commitBatch(id, 'inbox', version, snapshot, reset, guard);
  const list = (version: number, before?: number) =>
    listMessages(id, 'inbox', version, before, guard);
  expect(await commitBatch(id, 'inbox', 0, batch(entry(8)), true, sql`FALSE`)).toBeNull();
  expect(await write(0, batch(entry(7), entry(4)))).toEqual([7, 4]);
  const first = await loadState(id, 'inbox', guard);
  expect(JSON.parse(first!.payload)).toEqual({ ...batch(), commitId: expect.any(String) });
  // The stale writer would produce identical cursor fields. Its reset and insert must both lose.
  expect(await write(0, batch(entry(5)), true)).toBeNull();
  expect(await list(1)).toEqual([entry(7).preview, entry(4).preview]);
  expect(await write(1, batch(entry(4, 9), entry(8, 7), entry(6), entry(3), entry(1, 6)))).toEqual([
    6, 3,
  ]);
  expect(await list(1)).toEqual([]);
  expect(await knownUids(id, 'inbox', 1, [7], guard)).toEqual(new Set());
  expect(await knownUids(id, 'inbox', 2, [4, 6, 7, 8], guard)).toEqual(new Set([4, 6, 7]));
  expect(await knownUids(id, 'inbox', 2, [], guard)).toEqual(new Set());
  await expect(knownUids(id, 'inbox', 2, [1, 2, 3, 4, 5, 6], guard)).rejects.toThrow();

  // A failed constraint after a reset rolls back the cursor, deletion and all inserts.
  const before = await loadState(id, 'inbox');
  await expect(write(2, batch(entry(9), entry(0)), true)).rejects.toThrow(
    /^Mail read state storage failed$/,
  );
  expect(await loadState(id, 'inbox')).toEqual(before);
  expect((await list(2)).map(({ uid }) => uid)).toEqual([7, 6, 4, 3]);

  expect(await commitBatch(id, 'sent', 0, batch(entry(7)), false, guard)).toEqual([7]);
  expect(await commitBatch(other, 'inbox', 1, batch(entry(7)), false, sql`TRUE`)).toEqual([7]);
  expect(await write(2, batch(), true)).toEqual([]);
  expect(await list(3)).toEqual([]);
  expect(await listMessages(id, 'sent', 1, undefined, guard)).toEqual([entry(7).preview]);
  expect(await listMessages(other, 'inbox', 2, undefined, sql`TRUE`)).toEqual([entry(7).preview]);
  const competing = await Promise.all(
    [8, 9].map((uid) => commitBatch(id, 'sent', 1, batch(entry(uid)), true, guard)),
  );
  expect(competing.filter((result) => result === null)).toHaveLength(1);
  const winningUid = competing[0] ? 8 : 9;
  expect(await listMessages(id, 'sent', 2, undefined, guard)).toEqual([entry(winningUid).preview]);
  for (let page = 0; page < 4; page++) {
    const uids = Array.from({ length: 5 }, (_, i) => page * 5 + i + 1);
    expect(await write(3 + page, batch(...uids.map((uid) => entry(uid))))).toEqual(uids);
  }
  expect(await write(7, batch(entry(0xffffffff)))).toEqual([0xffffffff]);
  const latest = await list(8);
  expect(latest).toHaveLength(20);
  expect(latest[0]).toEqual(entry(0xffffffff).preview);
  expect(await list(8, latest[19].uid)).toEqual([entry(1).preview]);

  await onUpdate(id, { isEnabled: false });
  expect(await knownUids(id, 'inbox', 8, [1], guard)).toEqual(new Set());
  expect(await list(8)).toEqual([]);
  expect(await write(8, batch(entry(22)), true)).toBeNull();
  expect(await listMessages(id, 'inbox', 8, undefined, sql`TRUE`)).toEqual(latest);
}
