import type { Folder } from './model';

export interface MailPolicy {
  accountId: number;
  mailAddress: string;
  userId: number;
  tenantId: number | null;
  allow: string[];
  deny: string[];
  includeSent: boolean;
  scheduled: boolean;
}

function domain(value: string) {
  return (
    value.length <= 253 &&
    value.includes('.') &&
    value.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  );
}

function mailbox(value: string) {
  const [local, host, extra] = value.split('@');
  return (
    value.length <= 254 &&
    !!host &&
    extra === undefined &&
    domain(host) &&
    /^[a-z0-9.!#$%&'*+/=?^_{|}~-]{1,64}$/.test(local) &&
    !local.startsWith('.') &&
    !local.endsWith('.') &&
    !local.includes('..')
  );
}

function invalid(): never {
  throw new Error('Invalid mail read policy');
}

function rules(input: unknown): string[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 100) invalid();
  return [
    ...new Set(
      input.map((entry: unknown) => {
        if (typeof entry !== 'string') invalid();
        const value = entry.trim().toLowerCase();
        if (mailbox(value)) return value;
        const host = value.replace(/^@/, '');
        if (!domain(host)) invalid();
        return '@' + host;
      }),
    ),
  ].sort();
}

function id(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) invalid();
  return value;
}

function flag(value: unknown) {
  if (value !== undefined && typeof value !== 'boolean') invalid();
  return value === true;
}

export function readPolicies(raw: string | undefined): MailPolicy[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    invalid();
  }
  if (!Array.isArray(parsed) || parsed.length > 20) invalid();
  const seen = new Set<number>();
  return parsed.map((input: unknown) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) invalid();
    const item = input as Record<string, unknown>;
    const fields = [
      'accountId',
      'userId',
      'tenantId',
      'mailAddress',
      'allow',
      'deny',
      'includeSent',
      'scheduled',
    ];
    if (Object.keys(item).some((key) => !fields.includes(key))) invalid();
    const accountId = id(item.accountId);
    if (seen.has(accountId)) invalid();
    seen.add(accountId);
    if (typeof item.mailAddress !== 'string') invalid();
    const mailAddress = item.mailAddress.toLowerCase();
    if (!mailbox(mailAddress)) invalid();
    const allow = rules(item.allow);
    const deny = rules(item.deny);
    if (!allow.length && !deny.length) invalid();
    return {
      accountId,
      mailAddress,
      userId: id(item.userId),
      tenantId: item.tenantId === null ? null : id(item.tenantId),
      allow,
      deny,
      includeSent: flag(item.includeSent),
      scheduled: flag(item.scheduled),
    };
  });
}

// Accept one unambiguous mailbox. Display names, comments and group syntax must
// never introduce a second interpretation of the address or hide a recipient.
function singleAddress(value: string) {
  const angle = /^(?:"(?:[^"\\]|\\.)*"|[^",;:@<>()]*)\s*<([^<>]+)>$/.exec(value);
  const address = (angle?.[1] ?? value).toLowerCase();
  return mailbox(address) ? address : null;
}

export function eligiblePeer(raw: Uint8Array, folder: Folder, policy: MailPolicy): string | null {
  const header = Buffer.from(raw).toString('latin1');
  const end = header.indexOf('\r\n\r\n');
  if (end < 0) return null;
  const values = new Map<string, string>();
  for (const line of header
    .slice(0, end)
    .replace(/\r\n[ \t]+/g, ' ')
    .split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0 || /[\r\n]/.test(line)) return null;
    const name = line.slice(0, colon).toLowerCase();
    if (!['from', 'sender', 'to', 'cc', 'bcc'].includes(name.trim())) continue;
    if (name !== name.trim() || values.has(name)) return null;
    const address = singleAddress(line.slice(colon + 1).trim());
    if (!address) return null;
    values.set(name, address);
  }
  const from = values.get('from');
  const to = values.get('to');
  if (!from || !to || (values.has('sender') && values.get('sender') !== from)) return null;
  if (values.has('cc') || values.has('bcc')) return null;
  const sent = folder === 'sent';
  if ((sent ? from : to) !== policy.mailAddress) return null;
  const peer = sent ? to : from;
  const host = peer.split('@')[1];
  const matches = (entries: string[]) => entries.includes(peer) || entries.includes('@' + host);
  if (matches(policy.deny) || (policy.allow.length && !matches(policy.allow))) return null;
  return peer;
}
