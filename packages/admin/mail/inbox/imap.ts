export interface ImapSession {
  readonly uidValidity: number;
  readonly uidNext: number;
  search(start: number, end: number): Promise<number[]>;
  searchRange(startUid: number, endUid: number, fromMs: number, toMs: number): Promise<number[]>;
  internalDate(uid: number): Promise<number | null>;
  participants(uid: number): Promise<Uint8Array | null>;
  headers(uid: number): Promise<Uint8Array | null>;
  content(uid: number): Promise<Uint8Array | null>;
}

interface Wire {
  read(): Promise<Uint8Array>;
  write(bytes: Uint8Array): Promise<void>;
}

type Row = { line: string; literal?: Uint8Array };
type Command = (text: string, maxLiteral?: number) => Promise<Row[]>;

// Aliyun omits Sender from HEADER.FIELDS. Check the full header for allowed peers only.
const addresses = 'HEADER.FIELDS (FROM TO CC BCC)';

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid IMAP exchange');
}

function quoted(value: string) {
  check(value.length > 0 && value.length <= 1024 && !/\p{Cc}/u.test(value));
  return '"' + value.replace(/["\\]/g, '\\$&') + '"';
}

function checkedUid(value: number) {
  check(Number.isInteger(value) && value > 0 && value <= 0xffffffff);
  return value;
}

function parseUid(value: string) {
  check(/^[1-9]\d{0,9}$/.test(value));
  return checkedUid(Number(value));
}

// IMAP literal lengths count octets. Message data may contain CRLF and even a valid command tag.
function frames(wire: Wire) {
  const buffer = Buffer.alloc(128 * 1024);
  let size = 0;
  let offset = 0;
  let total = 0;
  let fragments = 0;
  async function fill() {
    const chunk = await wire.read();
    total += chunk.length;
    check(++fragments <= 65536 && chunk.length && total <= 4 * 1024 * 1024);
    buffer.copyWithin(0, offset, size);
    size -= offset;
    offset = 0;
    check(size + chunk.length <= buffer.length);
    buffer.set(chunk, size);
    size += chunk.length;
  }
  return {
    async line() {
      let from = 0;
      while (true) {
        const bytes = buffer.subarray(offset, size);
        const end = bytes.indexOf('\r\n', from);
        if (end >= 0) {
          check(end <= 32768);
          const line = bytes.toString('latin1', 0, end);
          check(!/[\r\n]/.test(line));
          offset += end + 2;
          return line;
        }
        check(bytes.length <= 32769);
        from = Math.max(0, bytes.length - 1);
        await fill();
      }
    },
    async literal(length: number) {
      while (size - offset < length) await fill();
      const bytes = buffer.subarray(offset, offset + length);
      offset += length;
      return Uint8Array.from(bytes);
    },
  };
}

function commands(wire: Wire, input: ReturnType<typeof frames>): Command {
  let serial = 0;
  let idle = true;
  return async (text, maxLiteral = 0) => {
    check(idle && !/[\r\n]/.test(text));
    idle = false;
    const tag = 'M' + ++serial;
    await wire.write(Buffer.from(tag + ' ' + text + '\r\n'));
    const rows: Row[] = [];
    while (rows.length < 1024) {
      const line = await input.line();
      check(!/^\S+ OK \[READ-WRITE\]/i.test(line));
      if (text.startsWith('UID ')) check(!/^\S+ OK \[UIDVALIDITY\b/i.test(line));
      if (line.startsWith(tag + ' ')) {
        const status = line.slice(tag.length + 1);
        check(/^OK(?: |$)/i.test(status));
        idle = true;
        return rows;
      }
      check(line.startsWith('* ') && !/^\* (BYE|NO|BAD)(?: |$)/i.test(line));
      const marker = / \{(\d+)\}$/.exec(line);
      if (marker) {
        const length = Number(marker[1]);
        check(maxLiteral && length <= maxLiteral && /^\* (\d+ FETCH|LIST) /i.test(line));
        const literal = await input.literal(length);
        const rest = await input.line();
        check(!rest.includes('{'));
        rows.push({ line: line.slice(0, marker.index) + rest, literal });
      } else {
        rows.push({ line });
      }
    }
    throw new Error('IMAP response too large');
  };
}

// A server without SPECIAL-USE can expose localized folder names in modified UTF-7.
const aliases = new Set(['&XfJT0ZAB-', '&XfJT0ZCuTvY-', '&XfJT0ZABkK5O9g-', '&XfJT0U72e7E-']);

async function sentFolder(command: Command) {
  const flagged = new Set<string>();
  const known = new Set<string>();
  for (const { line, literal } of await command('LIST "" "*"', 512)) {
    const match = /^\* LIST \(([^)]*)\) (?:"(?:\\.|[^"\\])*"|NIL)(?: (.+))?$/i.exec(line);
    if (!match) continue;
    const flags = match[1].toLowerCase().split(' ');
    if (flags.includes('\\noselect')) continue;
    const raw = match[2] ?? '';
    const name = literal
      ? Buffer.from(literal).toString('latin1')
      : raw.replace(/^"((?:\\.|[^"\\])*)"$/, '$1').replace(/\\(["\\])/g, '$1');
    if (!name || /^inbox$/i.test(name) || !/^[ -~]{1,512}$/.test(name)) continue;
    if (flags.includes('\\sent')) flagged.add(name);
    else if (aliases.has(name) || /^sent(?: items| messages)?$/i.test(name)) known.add(name);
  }
  const candidates = flagged.size ? flagged : known;
  check(candidates.size === 1);
  return [...candidates][0];
}

function code(rows: Row[], key: 'UIDVALIDITY' | 'UIDNEXT') {
  const pattern = new RegExp('^\\* OK \\[' + key + ' (\\d+)\\]', 'i');
  const values = rows.flatMap(({ line }) => pattern.exec(line)?.[1] ?? []);
  check(values.length === 1);
  return parseUid(values[0]);
}

const dayMs = 86_400_000;
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function searchDate(day: number) {
  const date = new Date(day * dayMs);
  const year = date.getUTCFullYear();
  check(year > 0 && year <= 9999);
  return [
    String(date.getUTCDate()).padStart(2, '0'),
    months[date.getUTCMonth()],
    String(year).padStart(4, '0'),
  ].join('-');
}

async function search(
  command: Command,
  start: number,
  end: number,
  range?: { fromMs: number; toMs: number },
) {
  check(checkedUid(start) <= checkedUid(end) && end - start < 2048);
  let query = 'UID SEARCH UID ' + start + ':' + end;
  if (range) {
    const { fromMs, toMs } = range;
    check(Number.isSafeInteger(fromMs) && Number.isSafeInteger(toMs) && fromMs < toMs);
    // SINCE/BEFORE compare server calendar days. Pad both ends of [from, to)
    // before the caller checks each candidate's exact INTERNALDATE instant.
    query += ' SINCE ' + searchDate(Math.floor(fromMs / dayMs) - 1);
    query += ' BEFORE ' + searchDate(Math.ceil(toMs / dayMs) + 1);
  }
  const rows = await command(query);
  const matches = rows.filter(({ line }) => /^\* SEARCH(?: |$)/i.test(line));
  check(matches.length === 1);
  const ids = matches[0].line
    .trim()
    .split(/ +/)
    .slice(2)
    .map(parseUid)
    .sort((a, b) => a - b);
  check(ids.every((id, i) => id >= start && id <= end && id !== ids[i - 1]));
  return ids;
}

function parseInternalDate(value: string) {
  const match =
    /^([ \d]\d)-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(value);
  check(match);
  const day = Number(match[1]);
  const month = months.findIndex((name) => name.toLowerCase() === match[2].toLowerCase());
  const year = Number(match[3]);
  const [hour, minute, second] = match.slice(4, 7).map(Number);
  const offset = Number(match[8]) * 60 + Number(match[9]);
  check(year > 0 && month >= 0 && day > 0 && hour < 24 && minute < 60 && second < 60);
  check(Number(match[9]) < 60 && offset <= 14 * 60);
  const local = new Date(0);
  local.setUTCFullYear(year, month, day);
  check(local.getUTCDate() === day);
  return local.setUTCHours(hour, minute, second) - (match[7] === '+' ? offset : -offset) * 60_000;
}

async function internalDate(command: Command, uid: number): Promise<number | null> {
  const rows = await command('UID FETCH ' + checkedUid(uid) + ' (UID INTERNALDATE)');
  let instant: number | null = null;
  for (const { line } of rows) {
    if (/^\* (?:\d+ (?:EXPUNGE|EXISTS|RECENT)|OK(?: .*)?)$/i.test(line)) continue;
    if (/^\* \d+ FETCH \(FLAGS \([^()]*\)\)$/i.test(line)) continue;
    const match = /^\* (\d+) FETCH \((?:UID (\d+) )?INTERNALDATE "([^"]+)"(?: UID (\d+))?\)$/i.exec(
      line,
    );
    check(match && instant === null && !!match[2] !== !!match[4]);
    parseUid(match[1]);
    check(parseUid(match[2] ?? match[4]) === uid);
    instant = parseInternalDate(match[3]);
  }
  return instant;
}

async function fetchPart(command: Command, uid: number, section: string, limit: number) {
  const text =
    'UID FETCH ' + checkedUid(uid) + ' (UID BODY.PEEK[' + section + ']<0.' + limit + '>)';
  let data: Uint8Array | null = null;
  for (const { line, literal } of await command(text, limit)) {
    if (!literal) {
      check(!/^\* \d+ FETCH .*BODY\[/i.test(line));
      continue;
    }
    const match = /^\* \d+ FETCH \((?:UID (\d+) )?BODY\[([^\]]*)\](?:<0>)?(?: UID (\d+))?\)$/i.exec(
      line,
    );
    check(match && !data && !!match[1] !== !!match[3]);
    check(parseUid(match[1] ?? match[3]) === uid);
    check(section ? match[2].replaceAll('"', '').toUpperCase() === section : match[2] === '');
    data = literal;
  }
  return data;
}

async function fetchHeaders(command: Command, uid: number, section: string, limit: number) {
  const data = await fetchPart(command, uid, section, limit);
  // A clipped list could conceal a denied recipient or a different Sender.
  if (!data || data.length < 4 || data.length >= limit) return null;
  return Buffer.from(data).indexOf('\r\n\r\n') === data.length - 4 ? data : null;
}

export async function openMailbox(
  wire: Wire,
  address: string,
  password: string,
  folder: string,
): Promise<ImapSession> {
  const input = frames(wire);
  const command = commands(wire, input);
  const greeting = await input.line();
  check(/^\* OK(?: |$)/i.test(greeting) && !/\bLOGINDISABLED\b/i.test(greeting));
  await command('LOGIN ' + quoted(address) + ' ' + quoted(password));
  const name = folder === 'inbox' ? 'INBOX' : await sentFolder(command);
  const rows = await command('EXAMINE ' + quoted(name));
  return {
    uidValidity: code(rows, 'UIDVALIDITY'),
    uidNext: code(rows, 'UIDNEXT'),
    search: (start, end) => search(command, start, end),
    searchRange: (start, end, fromMs, toMs) => search(command, start, end, { fromMs, toMs }),
    internalDate: (uid) => internalDate(command, uid),
    async participants(uid) {
      return fetchHeaders(command, uid, addresses, 16384);
    },
    headers: (uid) => fetchHeaders(command, uid, 'HEADER', 32768),
    content: (uid) => fetchPart(command, uid, '', 65536),
  };
}
