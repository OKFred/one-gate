import PostalMime from 'postal-mime';
import { Parser } from 'htmlparser2';
import { createHash } from 'node:crypto';
import type { ImapSession } from './transport';
import { eligiblePeer, type MailPolicy } from './policy';
import type { Folder, Preview, SyncResult } from './model';

export interface Entry {
  messageKey: string;
  preview: Preview;
}

export interface Snapshot {
  binding: string;
  uidValidity: number;
  lastUid: number;
  // Staged for this batch only. The repository saves previews separately from the cursor.
  entries: Entry[];
}

export function digest(values: unknown[]) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

export function snapshotBinding(policy: MailPolicy, folder: Folder, created: number) {
  const { accountId, mailAddress, tenantId, userId, allow, deny } = policy;
  // An account edit invalidates in-flight writes, but a password rotation must
  // not skip mail received since the last successful sync.
  return digest([accountId, mailAddress, tenantId, userId, folder, created, allow, deny]);
}

export function restoreSnapshot(payload: string | undefined, binding: string): Snapshot | null {
  if (!payload) return null;
  const state: Snapshot = JSON.parse(payload);
  if (state.binding !== binding) return null;
  if (
    !Number.isSafeInteger(state.lastUid) ||
    state.lastUid < 0 ||
    !Number.isSafeInteger(state.uidValidity) ||
    state.uidValidity <= 0 ||
    !Array.isArray(state.entries) ||
    state.entries.length !== 0
  )
    throw new Error('Invalid mailbox state');
  return state;
}

function text(value: string | undefined, limit: number) {
  return Array.from((value ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim())
    .slice(0, limit)
    .join('');
}

// Parse locally without a DOM, external resources or executable markup.
function htmlText(html: string) {
  const hidden = new Set(['head', 'script', 'style', 'template', 'blockquote', 'svg', 'noscript']);
  const blocks = new Set(['br', 'div', 'p', 'li', 'td', 'tr', 'hr']);
  const parts: string[] = [];
  let skip = 0;
  new Parser({
    onopentag(name, attributes) {
      if (skip || hidden.has(name) || 'hidden' in attributes) skip++;
      else if (blocks.has(name)) parts.push('\n');
    },
    onclosetag(name) {
      if (skip) skip--;
      else if (blocks.has(name)) parts.push('\n');
    },
    ontext(chunk) {
      if (!skip) parts.push(chunk);
    },
  }).end(html);
  return parts.join('');
}

async function readEntry(
  session: ImapSession,
  uid: number,
  folder: Folder,
  policy: MailPolicy,
): Promise<Entry | null> {
  const envelope = await session.participants(uid);
  const peer = envelope && eligiblePeer(envelope, folder, policy);
  if (!peer) return null;
  const headers = await session.headers(uid);
  if (!headers || eligiblePeer(headers, folder, policy) !== peer) return null;
  const bytes = await session.content(uid);
  if (!bytes || eligiblePeer(bytes, folder, policy) !== peer) return null;
  // Never return raw headers, markup, forwarded message parts or attachments.
  const message = await PostalMime.parse(bytes, {
    maxNestingDepth: 10,
    maxPartCount: 64,
    maxHeadersSize: 32768,
    forceRfc822Attachments: true,
  }).catch(() => null);
  if (!message) return null;
  const date = Date.parse(message.date ?? '');
  const plain = message.text?.trim() || htmlText(message.html ?? '');
  const snippet = plain.split(
    /^(?:[ \t]*>|On .+ wrote:|[- ]+Original Message|发件人[：:])/im,
    1,
  )[0];
  return {
    messageKey: digest([peer, message.messageId || uid]),
    preview: {
      uid,
      peer,
      subject: text(message.subject, 180),
      snippet: text(snippet, 300),
      date: Number.isFinite(date) ? new Date(date).toISOString() : null,
    },
  };
}

export type KnownUids = (uids: number[]) => Promise<Set<number>>;

export async function readEntries(
  session: ImapSession,
  policy: MailPolicy,
  folder: Folder,
  batch: number[],
  known?: KnownUids,
  withinRange?: (uid: number) => Promise<boolean>,
) {
  const existing = batch.length && known ? await known(batch) : new Set<number>();
  const entries: Entry[] = [];
  for (const uid of batch) {
    if (existing.has(uid) || (withinRange && !(await withinRange(uid)))) continue;
    const entry = await readEntry(session, uid, folder, policy);
    if (entry && !entries.some((item) => item.messageKey === entry.messageKey)) entries.push(entry);
  }
  return entries;
}

export async function readBatch(
  session: ImapSession,
  policy: MailPolicy,
  folder: Folder,
  binding: string,
  previous: Snapshot | null,
  existed: boolean,
  known?: KnownUids,
): Promise<{ snapshot: Snapshot; result: SyncResult }> {
  const { uidValidity, uidNext } = session;
  const last = uidNext - 1;
  if (!previous || previous.uidValidity !== uidValidity) {
    return {
      snapshot: { binding, uidValidity, lastUid: last, entries: [] },
      result: { status: existed ? 'reset' : 'initialized', scanned: 0, added: 0, hasMore: false },
    };
  }
  if (last < previous.lastUid) throw new Error('Invalid UID sequence');
  const end = Math.min(last, previous.lastUid + 1024);
  const uids = end > previous.lastUid ? await session.search(previous.lastUid + 1, end) : [];
  const batch = uids.slice(0, 5);
  const entries = await readEntries(session, policy, folder, batch, known);
  // Advance through filtered UIDs and gaps, but never past an unprocessed hit.
  const lastUid = uids.length > batch.length ? batch[batch.length - 1] : end;
  return {
    snapshot: { binding, uidValidity, lastUid, entries },
    result: {
      status: 'synced',
      scanned: batch.length,
      added: entries.length,
      hasMore: lastUid < last,
    },
  };
}
