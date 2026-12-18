import {
  BusinessError,
  BusinessErrorCode,
} from '@hodor/core/middleware/errorHandler/businessError';
import { digest, readEntries, type KnownUids, type Snapshot } from './batch';
import { backfillRequest, type BackfillRequest, type Folder } from './model';
import type { MailPolicy } from './policy';
import type { ImapSession } from './transport';

interface Range {
  fromMs: number;
  toMs: number;
  cursor?: string;
}

function invalid(): never {
  throw new BusinessError(BusinessErrorCode.INVALID_PARAMS);
}

function instant(value: string) {
  if (!new RegExp(backfillRequest.properties.from.pattern).test(value)) invalid();
  const [year, month, day, hour] = value.split(/[-T:]/).map(Number);
  const time = Date.parse(value);
  const zone = /[+-](\d\d):(\d\d)$/.exec(value);
  // Date.parse normalizes some impossible dates (e.g. February 30) and 24:00.
  if (
    !Number.isFinite(time) ||
    year < 2 ||
    year > 9998 ||
    new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day ||
    hour > 23 ||
    (zone && (Number(zone[1]) * 60 + Number(zone[2]) > 840 || Number(zone[2]) >= 60))
  )
    invalid();
  return time;
}

export function parseRange(request: BackfillRequest): Range {
  const fromMs = instant(request.from);
  const toMs = instant(request.to);
  if (fromMs >= toMs) invalid();
  return { fromMs, toMs, cursor: request.cursor };
}

export async function readHistory(
  session: ImapSession,
  policy: MailPolicy,
  folder: Folder,
  binding: string,
  previous: Snapshot | null,
  range: Range,
  known?: KnownUids,
) {
  const { uidValidity, uidNext } = session;
  const { fromMs, toMs, cursor } = range;
  const last = uidNext - 1;
  const current = previous?.uidValidity === uidValidity ? previous : null;
  // Continuations bind the descending UID ceiling to this folder, date range and policy.
  // Authorization is rechecked separately on every request and commit.
  const token = (uid: number) => uid + '.' + digest([binding, uidValidity, fromMs, toMs, uid]);
  const end = cursor === undefined ? last : Number(cursor.split('.')[0]);
  if (
    cursor !== undefined &&
    (!current || !Number.isSafeInteger(end) || end < 1 || end > last || token(end) !== cursor)
  )
    invalid();
  if (current && last < current.lastUid) throw new Error('Invalid UID sequence');
  const start = Math.max(1, end - 1023);
  const uids = end ? await session.searchRange(start, end, fromMs, toMs) : [];
  const batch = uids.slice(-5).reverse();
  const entries = await readEntries(
    session,
    policy,
    folder,
    batch,
    current ? known : undefined,
    async (uid) => {
      const at = await session.internalDate(uid);
      return at !== null && at >= fromMs && at < toMs;
    },
  );
  const remaining = (uids.length > batch.length ? batch[batch.length - 1] : start) - 1;
  const nextCursor = remaining > 0 ? token(remaining) : null;
  return {
    snapshot: { binding, uidValidity, lastUid: current?.lastUid ?? last, entries },
    scanned: batch.length,
    nextCursor,
  };
}
