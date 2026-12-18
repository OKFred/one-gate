import type { UserObj } from '@hodor/core/types/app';
import { BusinessError } from '@hodor/core/middleware/errorHandler/businessError';
import { getEnv } from '@hodor/core/utils/env';
import { authorizeMailbox, denied } from './access';
import { readBatch, restoreSnapshot, snapshotBinding, type Snapshot } from './batch';
import { parseRange, readHistory } from './backfill';
import type {
  BackfillRequest,
  BackfillResult,
  Folder,
  ListRequest,
  Preview,
  ReadRequest,
  SyncResult,
} from './model';
import { readPolicies, type MailPolicy } from './policy';
import { commitBatch, knownUids, listMessages, loadState } from './repository';
import { IMAP_HOST, withImap } from './transport';

type Reader = Pick<UserObj, 'principal' | 'userId'>;

function policies() {
  return readPolicies(getEnv('MAIL_READ_ACCOUNTS'));
}

async function controlled<T>(
  request: ReadRequest,
  user: Reader,
  run: (policy: MailPolicy, folder: Folder) => Promise<T>,
) {
  try {
    const { accountId, folder } = request;
    if (user.principal?.kind !== 'user' || user.principal.userId !== user.userId) denied();
    const policy = policies().find(
      (item) => item.accountId === accountId && item.userId === user.userId,
    );
    if (!policy || (folder !== 'inbox' && !(folder === 'sent' && policy.includeSent))) denied();
    return await run(policy, folder);
  } catch (error) {
    if (error instanceof BusinessError) throw error;
    throw new BusinessError('errorHandler.mail.read.failed');
  }
}

export function verifyMailbox(request: ReadRequest, user: Reader) {
  return controlled(request, user, async (policy, folder) => {
    const { account } = await authorizeMailbox(policy);
    return withImap({ ...account, host: IMAP_HOST }, folder, async () => true);
  });
}

async function mailboxState(policy: MailPolicy, folder: Folder) {
  const { account, guard } = await authorizeMailbox(policy);
  const binding = snapshotBinding(policy, folder, account.createTimeUtc);
  const state = await loadState(account.id, folder, guard);
  const previous = restoreSnapshot(state?.payload, binding);
  const version = state?.version ?? 0;
  const known = (uids: number[]) => knownUids(account.id, folder, version, uids, guard);
  async function commit(snapshot: Snapshot) {
    const reset = previous?.uidValidity !== snapshot.uidValidity;
    const inserted = await commitBatch(account.id, folder, version, snapshot, reset, guard);
    if (!inserted) throw new BusinessError('errorHandler.mail.read.conflict');
    return snapshot.entries.filter(({ preview }) => inserted.includes(preview.uid));
  }
  return {
    credentials: { ...account, host: IMAP_HOST },
    binding,
    previous,
    version,
    known,
    commit,
    guard,
  };
}

async function sync(policy: MailPolicy, folder: Folder): Promise<SyncResult> {
  const state = await mailboxState(policy, folder);
  const { result, snapshot } = await withImap(state.credentials, folder, (session) =>
    readBatch(session, policy, folder, state.binding, state.previous, !!state.version, state.known),
  );
  if (result.status === 'synced' && snapshot.lastUid === state.previous?.lastUid) return result;
  const added = await state.commit(snapshot);
  return { ...result, added: added.length };
}

export function syncMailbox(request: ReadRequest, user: Reader) {
  return controlled(request, user, sync);
}

export function backfillMailbox(request: BackfillRequest, user: Reader): Promise<BackfillResult> {
  return controlled(request, user, async (policy, folder) => {
    const range = parseRange(request);
    const state = await mailboxState(policy, folder);
    const { snapshot, scanned, nextCursor } = await withImap(state.credentials, folder, (session) =>
      readHistory(session, policy, folder, state.binding, state.previous, range, state.known),
    );
    const inserted = await state.commit(snapshot);
    return {
      scanned,
      added: inserted.length,
      items: inserted.map((entry) => entry.preview),
      hasMore: !!nextCursor,
      nextCursor,
    };
  });
}

export function listPreviews(request: ListRequest, user: Reader): Promise<Preview[]> {
  return controlled(request, user, async (policy, folder) => {
    const { previous, version, guard } = await mailboxState(policy, folder);
    if (!previous) return [];
    return listMessages(policy.accountId, folder, version, request.beforeUid, guard);
  });
}

// The shared maintenance tick runs once a minute. Take one connection per tick
// so a slow mailbox cannot consume the whole invocation or starve its peers.
export async function runScheduledMailRead() {
  const jobs = policies()
    .filter((policy) => policy.scheduled)
    .flatMap((policy) =>
      (policy.includeSent ? (['inbox', 'sent'] as const) : (['inbox'] as const)).map((folder) => ({
        policy,
        folder,
      })),
    );
  if (!jobs.length) return;
  const job = jobs[Math.floor(Date.now() / 60_000) % jobs.length];
  await sync(job.policy, job.folder);
}
