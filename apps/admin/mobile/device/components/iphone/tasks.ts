import * as TaskAPI from '@/api/admin/mobile/async-task';
import type { DeviceTaskState, DeviceTaskDetail } from '@/api/admin/mobile/async-task';
import { classifyApiFailure } from '@/api/config';
import { matchesPreview, type PreviewParams } from './rules';

export const CHECK = 'iph-order.preflight';
export const PREVIEW = 'iph-order.preview';
type Identity = { taskId: string; traceId: string };
export type PendingPreview = {
  revision: number;
  params: PreviewParams;
  identity: Identity | null;
};

export type PreviewHost = {
  clientId: string;
  previews: Map<string, PendingPreview>;
  online: boolean;
  scripts: ReadonlyArray<{ scriptId: string; version: number }>;
  busy: boolean;
  snapshot: DeviceTaskState['snapshot'];
  acquire: (scriptId: typeof CHECK | typeof PREVIEW) => boolean;
  release: () => void;
  t: (key: string, params?: Record<string, string | number>) => string;
};

function identityOf(task: { taskId: string; traceId: string | null }): Identity | null {
  const valid = (id: unknown): id is string =>
    typeof id === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(id);
  return valid(task?.taskId) && valid(task.traceId)
    ? { taskId: task.taskId, traceId: task.traceId }
    : null;
}

const local = { ignoreAbort: true, errorPresentation: 'local' } as const;

export async function dispatch(
  clientId: string,
  params: PreviewParams | null,
  signal: AbortSignal,
) {
  try {
    const { data } = await TaskAPI.dispatchFn({
      ...local,
      signal,
      data: {
        clientId,
        scriptId: params ? PREVIEW : CHECK,
        params: params ?? {},
        timeoutMs: params ? 300_000 : 30_000,
        priority: 'LOW',
        preemptRunning: false,
      },
    });
    const accepted = data.ok === true && data.data?.status === 'PENDING' && identityOf(data.data);
    return accepted || 'unknown';
  } catch (error) {
    const failure = classifyApiFailure(error);
    // Generic publishing errors may follow a successful write. Only known preconditions prove rejection.
    if (
      failure.kind === 'business' &&
      [
        'VALIDATION_FAILED',
        'INVALID_PARAMS',
        'PERMISSION_DENIED',
        'NOT_EXIST_OR_DISABLED',
      ].includes(failure.code ?? '')
    )
      return 'rejected';
    return 'unknown';
  }
}

/** Recover a lost acknowledgement only when exactly one recent task matches the confirmed order. */
export async function findPreview(clientId: string, params: PreviewParams, signal: AbortSignal) {
  const { data } = await TaskAPI.listFn({
    ...local,
    signal,
    data: { clientId, pageNo: 1, pageSize: 50, orderBy: 'id', descend: true },
  });
  if (data.ok !== true || !Array.isArray(data.data.list)) return null;
  const matches = data.data.list.filter(
    (task) =>
      task.clientId === clientId &&
      task.scriptId === PREVIEW &&
      task.scriptVersion === 1 &&
      matchesPreview(task.paramsJson, params),
  );
  return matches.length === 1 ? identityOf(matches[0]) : null;
}

export async function readTask(
  clientId: string,
  identity: Identity,
  params: PreviewParams | null,
  signal: AbortSignal,
): Promise<DeviceTaskDetail | null> {
  const { data } = await TaskAPI.getFn({
    ...local,
    signal,
    data: { taskId: identity.taskId },
  });
  const task = data.data;
  if (
    data.ok !== true ||
    task?.taskId !== identity.taskId ||
    task.traceId !== identity.traceId ||
    task.clientId !== clientId ||
    task.protocolVersion !== 2 ||
    task.scriptVersion !== 1 ||
    task.scriptId !== (params ? PREVIEW : CHECK) ||
    (params && !matchesPreview(task.paramsJson, params)) ||
    !['PENDING', 'RUNNING', 'SUCCESS', 'FAILURE', 'REJECTED', 'CANCELLED', 'TIMEOUT'].includes(
      task.status,
    )
  )
    return null;
  return task;
}
