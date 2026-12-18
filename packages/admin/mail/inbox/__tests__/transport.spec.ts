import { describe, expect, it } from 'vitest';
import { openMailbox } from '../imap';
import { readBatch } from '../batch';

const authenticated = '* OK ready\r\nM1 OK logged in\r\n';
const anchor = '* OK [UIDVALIDITY 55] stable\r\n* OK [UIDNEXT 91] next\r\n';
const examined = authenticated + anchor + 'M2 OK [READ-ONLY] examined\r\n';
const section = 'HEADER.FIELDS (FROM TO CC BCC)';
const policy = {
  accountId: 1,
  mailAddress: 'me@example.org',
  userId: 1,
  tenantId: null,
  allow: ['@example.org', '@example.test'],
  deny: ['denied@example.test', 'coworker@example.org'],
  includeSent: false,
  scheduled: false,
};

function fields(from: string) {
  return 'From: ' + from + '\r\nTo: me@example.org\r\n\r\n';
}

function server(script: string, split = 31) {
  const data = Buffer.from(script);
  let offset = 0;
  const writes: string[] = [];
  return {
    writes,
    async read() {
      const bytes = data.subarray(offset, offset + split);
      offset += split;
      return bytes;
    },
    async write(bytes: Uint8Array) {
      writes.push(Buffer.from(bytes).toString());
    },
  };
}

function mailbox(script: string, folder = 'inbox') {
  return openMailbox(server(script), 'me@example.org', 'fake', folder);
}

function literal(value: string) {
  return '{' + Buffer.byteLength(value) + '}\r\n' + value;
}

describe('IMAP read-only protocol', () => {
  it('requests MIME only for an eligible external peer and decodes its bounded preview', async () => {
    const participants = (sequence: number, uid: number, from: string) =>
      `* ${sequence} FETCH (UID ${uid} BODY[${section}]<0> ${literal(fields(from))})\r\n` +
      `M${3 + sequence} OK fetched\r\n`;
    const headers =
      'Subject: =?UTF-8?B?5rWL6K+V?=\r\nContent-Type: text/plain; charset=utf-8\r\n' +
      'Sender: friend@example.test\r\n' +
      fields('friend@example.test');
    const mime = headers + '你好\r\n';
    const wire = server(
      examined +
        '* SEARCH 88 89 90\r\nM3 OK searched\r\n' +
        participants(1, 88, 'coworker@example.org') +
        participants(2, 89, 'denied@example.test') +
        participants(3, 90, 'friend@example.test') +
        `* 3 FETCH (UID 90 BODY[HEADER]<0> ${literal(headers)})\r\nM7 OK fetched\r\n` +
        `* 3 FETCH (UID 90 BODY[]<0> ${literal(mime)})\r\nM8 OK fetched\r\n`,
    );
    const session = await openMailbox(wire, 'me@example.org', 'fake', 'inbox');
    const { snapshot, result } = await readBatch(
      session,
      policy,
      'inbox',
      'test',
      { binding: 'test', uidValidity: 55, lastUid: 87, entries: [] },
      true,
    );
    expect(result).toMatchObject({ scanned: 3, added: 1 });
    expect(snapshot.entries[0].preview).toMatchObject({
      peer: 'friend@example.test',
      subject: '测试',
      snippet: '你好',
    });
    expect(wire.writes.slice(3)).toEqual([
      `M4 UID FETCH 88 (UID BODY.PEEK[${section}]<0.16384>)\r\n`,
      `M5 UID FETCH 89 (UID BODY.PEEK[${section}]<0.16384>)\r\n`,
      `M6 UID FETCH 90 (UID BODY.PEEK[${section}]<0.16384>)\r\n`,
      'M7 UID FETCH 90 (UID BODY.PEEK[HEADER]<0.32768>)\r\n',
      'M8 UID FETCH 90 (UID BODY.PEEK[]<0.65536>)\r\n',
    ]);
  });

  const allowed = fields('friend@example.test');
  it.each([
    ['different Sender', 'Sender: other@example.test\r\n' + allowed],
    ['denied CC', 'Cc: denied@example.test\r\n' + allowed],
    ['changed peer', fields('other@example.test')],
    ['unterminated header', allowed.slice(0, -2)],
    ['embedded terminator', allowed + 'Cc: denied@example.test\r\n\r\n'],
    ['header at byte limit', 'X:'.padEnd(32768 - allowed.length - 2, 'x') + '\r\n' + allowed],
  ])('stops before fetching the body after a failed header check (%s)', async (_, headers) => {
    const wire = server(
      examined +
        '* SEARCH 90\r\nM3 OK searched\r\n' +
        `* 1 FETCH (UID 90 BODY[${section}]<0> ${literal(allowed)})\r\nM4 OK fetched\r\n` +
        `* 1 FETCH (UID 90 BODY[HEADER]<0> ${literal(headers)})\r\nM5 OK fetched\r\n`,
    );
    const session = await openMailbox(wire, 'me@example.org', 'fake', 'inbox');
    const { snapshot, result } = await readBatch(
      session,
      policy,
      'inbox',
      'test',
      { binding: 'test', uidValidity: 55, lastUid: 89, entries: [] },
      true,
    );
    expect(result).toMatchObject({ scanned: 1, added: 0 });
    expect(snapshot.entries).toEqual([]);
    expect(wire.writes.slice(3)).toEqual([
      `M4 UID FETCH 90 (UID BODY.PEEK[${section}]<0.16384>)\r\n`,
      'M5 UID FETCH 90 (UID BODY.PEEK[HEADER]<0.32768>)\r\n',
    ]);
  });

  it.each(['{32769}\r\n', '{200}\r\npartial'])(
    'rejects oversized or interrupted full-header literals',
    async (frame) => {
      const session = await mailbox(examined + '* 1 FETCH (UID 90 BODY[HEADER]<0> ' + frame);
      await expect(session.headers(90)).rejects.toThrow('Invalid IMAP exchange');
    },
  );

  it.each([1, 7, 4096])(
    'frames %i-byte chunks and keeps embedded tags inside literals',
    async (split) => {
      const fields = 'From: 张三 <sender@example.test>\r\nTo: me@example.org\r\n\r\n';
      const headers = 'Subject: 测试\r\n' + fields;
      const content = headers + 'M6 NO echoed\r\n* BYE now\r\n';
      const wire = server(
        examined +
          '* SEARCH 89 80\r\nM3 OK searched\r\n' +
          `* 1 FETCH (UID 80 BODY[${section}]<0> ${literal(fields)})\r\nM4 OK fetched\r\n` +
          `* 1 FETCH (BODY[HEADER]<0> ${literal(headers)} UID 80)\r\nM5 OK fetched\r\n` +
          `* 1 FETCH (BODY[]<0> ${literal(content)} UID 80)\r\nM6 OK fetched\r\n`,
        split,
      );
      const session = await openMailbox(wire, 'me@example.org', 'a"b\\c', 'inbox');
      expect(session).toMatchObject({ uidValidity: 55, uidNext: 91 });
      expect(await session.search(80, 90)).toEqual([80, 89]);
      expect(Buffer.from((await session.participants(80))!).toString()).toBe(fields);
      expect(Buffer.from((await session.headers(80))!).toString()).toBe(headers);
      expect(Buffer.from((await session.content(80))!).toString()).toBe(content);
      expect(wire.writes).toEqual([
        'M1 LOGIN "me@example.org" "a\\"b\\\\c"\r\n',
        'M2 EXAMINE "INBOX"\r\n',
        'M3 UID SEARCH UID 80:90\r\n',
        'M4 UID FETCH 80 (UID BODY.PEEK[HEADER.FIELDS (FROM TO CC BCC)]<0.16384>)\r\n',
        'M5 UID FETCH 80 (UID BODY.PEEK[HEADER]<0.32768>)\r\n',
        'M6 UID FETCH 80 (UID BODY.PEEK[]<0.65536>)\r\n',
      ]);
    },
  );

  it.each([
    ['* LIST () "/" "Sent"\r\n* LIST (\\Sent) "/" ' + literal('Out') + '\r\n', 'Out'],
    ['* LIST (\\NoSelect) "/" Sent\r\n* LIST () "/" "&XfJT0ZAB-"\r\n', '&XfJT0ZAB-'],
  ])('discovers the sent folder from the server', async (listing, expected) => {
    const wire = server(
      authenticated + listing + 'M2 OK listed\r\n' + anchor + 'M3 OK examined\r\n',
    );
    await openMailbox(wire, 'me@example.org', 'fake', 'sent');
    expect(wire.writes.slice(1)).toEqual([
      'M2 LIST "" "*"\r\n',
      'M3 EXAMINE "' + expected + '"\r\n',
    ]);
  });

  it('rejects ambiguous sent aliases without falling back to another folder', async () => {
    await expect(
      mailbox(
        authenticated + '* LIST () "/" Sent\r\n* LIST () "/" "Sent Items"\r\nM2 OK done\r\n',
        'sent',
      ),
    ).rejects.toThrow('Invalid IMAP exchange');
  });

  it('does not submit credentials if the greeting disables LOGIN', async () => {
    const wire = server('* OK [CAPABILITY IMAP4rev1 LOGINDISABLED] hello\r\n');
    await expect(openMailbox(wire, 'me@example.org', 'fake', 'inbox')).rejects.toThrow();
    expect(wire.writes).toEqual([]);
  });

  it.each([
    '* BYE personal details\r\n',
    '* OK hello\r\nM1 NO personal details\r\n',
    authenticated + anchor + 'M3 OK wrong tag\r\n',
    authenticated + anchor + 'M2 OK [READ-WRITE] changed\r\n',
    examined.replace('UIDNEXT 91', 'UIDNEXT 4294967296'),
    examined.replace('UIDVALIDITY 55', 'UIDVALIDITY 0'),
    authenticated + '* OK [UIDNEXT 91]\r\nM2 OK opened\r\n',
    authenticated + anchor + anchor + 'M2 OK opened\r\n',
  ])('fails closed on rejected authentication or invalid mailbox state', async (reply) => {
    await expect(mailbox(reply)).rejects.toThrow(/^Invalid IMAP exchange$/);
  });

  it('supports the maximum unsigned UID but never searches through a wildcard or an unbounded range', async () => {
    const wire = server(examined.replace('91', '4294967295') + '* SEARCH\r\nM3 OK done\r\n');
    const session = await openMailbox(wire, 'me@example.org', 'fake', 'inbox');
    expect(session.uidNext).toBe(4294967295);
    await expect(session.search(0, 3)).rejects.toThrow();
    await expect(session.search(3, 2)).rejects.toThrow();
    await expect(session.search(1, 2049)).rejects.toThrow();
    await expect(session.search(4294967294, 4294967294)).resolves.toEqual([]);
    expect(wire.writes.slice(2)).toEqual(['M3 UID SEARCH UID 4294967294:4294967294\r\n']);
  });

  it('adds a calendar-day margin on each side and keeps a midnight end exclusive', async () => {
    const wire = server(examined + '* SEARCH 90 82\r\nM3 OK done\r\n* SEARCH\r\nM4 OK done\r\n');
    const session = await openMailbox(wire, 'me@example.org', 'fake', 'inbox');
    const from = Date.UTC(2024, 1, 29, 23, 59, 59, 999);
    const to = Date.UTC(2024, 2, 1);
    expect(await session.searchRange(80, 90, from, to)).toEqual([82, 90]);
    expect(
      await session.searchRange(1, 10, Date.UTC(2025, 0, 1), Date.UTC(2025, 0, 1) + 1),
    ).toEqual([]);
    expect(wire.writes.slice(2)).toEqual([
      'M3 UID SEARCH UID 80:90 SINCE 28-Feb-2024 BEFORE 02-Mar-2024\r\n',
      'M4 UID SEARCH UID 1:10 SINCE 31-Dec-2024 BEFORE 03-Jan-2025\r\n',
    ]);
  });

  it('rejects invalid date intervals and UID windows before I/O', async () => {
    const wire = server(examined);
    const session = await openMailbox(wire, 'me@example.org', 'fake', 'inbox');
    for (const [from, to] of [
      [0, 0],
      [1, 0],
      [0, Number.NaN],
      [0.5, 1],
      [0, Date.UTC(10000, 0, 1)],
    ]) {
      await expect(session.searchRange(1, 3, from, to)).rejects.toThrow();
    }
    await expect(session.searchRange(1, 2049, 0, 1)).rejects.toThrow();
    await expect(session.internalDate(0)).rejects.toThrow();
    expect(wire.writes).toHaveLength(2);
  });

  it('reads only exact INTERNALDATE instants, including non-hour offsets, until expunge', async () => {
    const wire = server(
      examined +
        '* 4 FETCH (UID 77 INTERNALDATE " 1-Mar-2024 00:05:00 +0545")\r\nM3 OK done\r\n' +
        '* 5 FETCH (INTERNALDATE "31-dec-2024 23:00:01 -0330" UID 78)\r\nM4 OK done\r\n' +
        '* 6 FETCH (UID 79 INTERNALDATE "29-Feb-2024 07:00:00 +0000")\r\nM5 OK done\r\n' +
        '* 7 EXPUNGE\r\nM6 OK done\r\nM7 OK done\r\n',
      1,
    );
    const session = await openMailbox(wire, 'me@example.org', 'fake', 'inbox');
    expect(await session.internalDate(77)).toBe(Date.UTC(2024, 1, 29, 18, 20));
    expect(await session.internalDate(78)).toBe(Date.UTC(2025, 0, 1, 2, 30, 1));
    expect(await session.internalDate(79)).toBe(Date.UTC(2024, 1, 29, 7));
    expect(await session.internalDate(80)).toBeNull();
    expect(await session.internalDate(81)).toBeNull();
    expect(wire.writes.slice(2)).toEqual(
      [77, 78, 79, 80, 81].map((uid, i) => `M${3 + i} UID FETCH ${uid} (UID INTERNALDATE)\r\n`),
    );
  });

  it.each([
    '29-Feb-2023 12:00:00 +0000',
    '31-Apr-2024 12:00:00 +0000',
    '00-Jan-2024 12:00:00 +0000',
    '01-Jan-0000 12:00:00 +0000',
    '01-XXX-2024 12:00:00 +0000',
    '01-Jan-2024 24:00:00 +0000',
    '01-Jan-2024 12:60:00 +0000',
    '01-Jan-2024 12:00:60 +0000',
    '01-Jan-2024 12:00:00 +0860',
    '01-Jan-2024 12:00:00 -1401',
    '01-Jan-2024 12:00:00 UTC',
    '01-Jan-2024 12:00:00 +08:00',
  ])('rejects invalid calendar or zone data (%s)', async (date) => {
    const session = await mailbox(
      examined + `* 1 FETCH (UID 2 INTERNALDATE "${date}")\r\nM3 OK done\r\n`,
    );
    await expect(session.internalDate(2)).rejects.toThrow(/^Invalid IMAP exchange$/);
  });

  const epoch = 'INTERNALDATE "01-Jan-1970 00:00:00 +0000"';
  it.each([
    `* 1 FETCH (UID 3 ${epoch})`,
    `* 1 FETCH (${epoch})`,
    `* 1 FETCH (UID 2 ${epoch} UID 2)`,
    `* 1 FETCH (UID 2 ${epoch})\r\n* 1 FETCH (UID 2 ${epoch})`,
    '* 1 FETCH (UID 2 INTERNALDATE NIL)',
    '* 1 FETCH (UID 2)',
    '* OK [UIDVALIDITY 56] changed',
  ])('rejects missing, ambiguous or inconsistent UID date replies', async (line) => {
    const session = await mailbox(examined + line + '\r\nM3 OK done\r\n');
    await expect(session.internalDate(2)).rejects.toThrow(/^Invalid IMAP exchange$/);
  });

  it.each([
    '* SEARCH 3 3',
    '* SEARCH 4',
    '* SEARCH 1',
    '* SEARCH 2\r\n* SEARCH 3',
    '* OK [UIDVALIDITY 56]\r\n* SEARCH 2',
  ])('rejects inconsistent UID search responses', async (line) => {
    const session = await mailbox(examined + line + '\r\nM3 OK searched\r\n');
    await expect(session.search(2, 3)).rejects.toThrow('Invalid IMAP exchange');
  });

  it.each([
    '(UID 3 BODY[]<0> {1}\r\na)',
    '(UID 2 BODY[TEXT]<0> {1}\r\na)',
    '(UID 2 BODY[]<1> {1}\r\na)',
    '(UID 2 BODY[]<0> {65537}\r\n',
    '(UID 2 BODY[]<0> {3}\r\nabc UID 3)',
    '(UID 2 BODY[]<0> {1}\r\na)\r\n* 2 FETCH (UID 2 BODY[]<0> {1}\r\nb)',
    '(UID 2 BODY[]<0> {100}\r\npartial',
  ])('refuses unexpected, duplicate, oversized or incomplete literals', async (frame) => {
    const session = await mailbox(examined + '* 1 FETCH ' + frame + '\r\nM3 OK done\r\n');
    await expect(session.content(2)).rejects.toThrow('Invalid IMAP exchange');
  });

  it.each([
    'From: a@example.org\r\nTo: me@example.org\r\n',
    'From: a@example.org\r\nTo: me@example.org\r\n\r\nCc: blocked@example.net\r\n\r\n',
    'x'.repeat(16380) + '\r\n\r\n',
  ])(
    'never returns ambiguous participants or fabricates a message after expunge',
    async (partial) => {
      const session = await mailbox(
        examined +
          '* 1 FETCH (UID 9 BODY[' +
          section +
          ']<0> ' +
          literal(partial) +
          ')\r\nM3 OK fetched\r\n' +
          '* 1 EXPUNGE\r\nM4 OK done\r\n',
      );
      expect(await session.participants(9)).toBeNull();
      expect(await session.participants(10)).toBeNull();
    },
  );
});
