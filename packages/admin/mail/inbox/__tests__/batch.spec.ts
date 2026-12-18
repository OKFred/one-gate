import { expect, it, vi } from 'vitest';
import { readBatch, type Snapshot } from '../batch';
import { readPolicies } from '../policy';
import type { ImapSession } from '../transport';

const [policy] = readPolicies(
  JSON.stringify([
    {
      accountId: 1,
      userId: 4,
      tenantId: 7,
      mailAddress: 'reader@fiction.test',
      allow: ['@partner.test'],
    },
  ]),
);
const headers = 'From: test@partner.test\r\nTo: reader@fiction.test\r\n';
const session: ImapSession = {
  uidValidity: 1,
  uidNext: 26,
  searchRange: async () => [],
  internalDate: async () => null,
  search: async (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i),
  participants: async () => Buffer.from(headers + '\r\n'),
  headers: async () => Buffer.from(headers + '\r\n'),
  content: async (uid) =>
    Buffer.from(
      headers +
        'Subject: ' +
        uid +
        '\r\n' +
        [
          'Content-Type: multipart/mixed; boundary=fixture',
          '',
          '--fixture',
          'Content-Type: text/html; charset=UTF-8',
          '',
          '<head><style>hidden</style></head><p>Example <strong>preview</strong> &amp; text</p>',
          '<script>private</script><img src="https://example.test/track"><blockquote>history</blockquote>',
          '--fixture',
          'Content-Type: text/plain',
          'Content-Disposition: attachment; filename="a.txt"',
          '',
          'attachment',
          '--fixture--',
          '',
        ].join('\r\n'),
    ),
};
const start: Snapshot = { binding: 'test', uidValidity: 1, lastUid: 0, entries: [] };
const run = (imap: ImapSession, state: Snapshot) =>
  readBatch(imap, policy, 'inbox', 'test', state, true);

it('stages only the current batch and excludes scripts, quotes, remote URLs and attachments', async () => {
  let state = start;
  for (let i = 0; i < 5; i++) state = (await run(session, state)).snapshot;
  expect(state.entries).toHaveLength(5);
  expect(state.entries[4].preview).toMatchObject({ uid: 25, snippet: 'Example preview & text' });
  expect(state.entries[0].preview.uid).toBe(21);
});

it('bounds sparse UID searches and rejects changed participants in the MIME prefix', async () => {
  const search = vi.fn(async () => [23]);
  const content = async () =>
    Buffer.from('From: other@partner.test\r\nTo: reader@fiction.test\r\n\r\nUnexpected');
  const { snapshot, result } = await run({ ...session, uidNext: 5000, search, content }, start);
  expect(search).toHaveBeenCalledExactlyOnceWith(1, 1024);
  expect(result).toMatchObject({ hasMore: true, added: 0, scanned: 1 });
  expect(snapshot.lastUid).toBe(1024);
});
