import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { captureAuthSession, isCurrentAuthSession, subscribeAuthChanges } from '@/utils/auth';
import { checkoutResult, preflightResult, type PreviewParams } from './rules';
import {
  CHECK,
  PREVIEW,
  dispatch,
  findPreview,
  readTask,
  type PendingPreview,
  type PreviewHost,
} from './tasks';

type Phase =
  | 'idle'
  | 'sending'
  | 'accepted'
  | 'running'
  | 'rejected'
  | 'unknown'
  | 'readFailed'
  | 'finished'
  | 'changed';

type Identity = PendingPreview['identity'];
type State = {
  phase: Phase;
  deviceSession?: string;
  review?: PreviewParams;
  attempt: PreviewParams | null;
  identity: Identity;
  check?: ReturnType<typeof preflightResult>;
  receipt?: ReturnType<typeof checkoutResult>;
  times?: { label: string; time: number }[];
  reason?: string;
  reading?: boolean;
};

const empty: State = { phase: 'idle', attempt: null, identity: null };

function failureReason(status: string, code: string | null) {
  if (status === 'TIMEOUT') return 'timedOut';
  if (status === 'CANCELLED') return 'cancelled';
  if (status === 'REJECTED') return 'taskRejected';
  if (status === 'FAILURE') {
    if (code === 'IPH_PREVIEW_BUDGET_EXCEEDED') return 'overBudget';
    if (code === 'IPH_PREVIEW_CART_NOT_PROVEN_EMPTY') return 'cartNotEmpty';
  }
}

export function useIphoneTask(host: PreviewHost) {
  const { clientId, previews, snapshot, scripts } = host;
  const [session] = useState(captureAuthSession);
  const [active, setActive] = useState(true);
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  const [state, setState] = useState<State>(() => {
    const saved = previews.get(clientId);
    if (saved?.revision !== session.revision) return empty;
    return {
      phase: saved.identity ? 'accepted' : 'unknown',
      identity: saved.identity,
      attempt: saved.params,
    };
  });
  const { phase, attempt, identity, review, check, deviceSession } = state;
  const sending = useRef<AbortController | null>(null);
  const waiting = phase === 'accepted' || phase === 'running';
  const uncertain = phase === 'unknown' || phase === 'readFailed';
  const tasks =
    snapshot?.deviceId === clientId
      ? snapshot.running
        ? [snapshot.running, ...snapshot.queued]
        : snapshot.queued
      : [];
  const progress = tasks.find(
    (item) => item.taskId === identity?.taskId && item.scriptId === (attempt ? PREVIEW : CHECK),
  );
  const supported = (script: string) =>
    scripts.some((s) => s.scriptId === script && s.version === 1);
  const unavailable = !host.online
    ? 'offline'
    : !snapshot?.sessionId || snapshot.deviceId !== clientId
      ? 'stale'
      : tasks.some((task) => task !== progress && task.scriptId.startsWith('iph-order.'))
        ? 'occupied'
        : !supported(CHECK)
          ? 'noCheck'
          : check?.readyCount === 1 && !supported(PREVIEW)
            ? 'noPreview'
            : null;

  // Bind preflight and confirmation to one device process. A submitted preview remains queryable.
  const invalid =
    !attempt &&
    deviceSession !== undefined &&
    (deviceSession !== snapshot?.sessionId ||
      (unavailable !== null && unavailable !== 'noPreview'));
  const canCheck =
    !attempt &&
    !review &&
    !host.busy &&
    (!unavailable || unavailable === 'noPreview') &&
    ['idle', 'finished', 'rejected', 'changed'].includes(phase);
  const ready = !invalid && !attempt && !unavailable && check?.readyCount === 1;

  useLayoutEffect(() => {
    if (invalid) {
      sending.current?.abort();
      setState({ ...empty, phase: 'changed' });
    } else if (review && unavailable) {
      setState((value) => ({ ...value, review: undefined }));
    }
  }, [invalid, review, unavailable]);

  useEffect(() => {
    const unsubscribe = subscribeAuthChanges(() => {
      if (isCurrentAuthSession(session)) return;
      sending.current?.abort();
      setState(empty);
      setActive(false);
    });
    function visibility() {
      const showing = document.visibilityState === 'visible';
      setVisible(showing);
      if (!showing) {
        sending.current?.abort();
        setState((value) => ({
          ...value,
          phase: value.phase === 'sending' ? 'unknown' : value.phase,
          review: undefined,
          reading: false,
        }));
      }
    }
    document.addEventListener('visibilitychange', visibility);
    return () => {
      unsubscribe();
      sending.current?.abort();
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [session]);

  // Only a read can run in an effect. Lost dispatch acknowledgements require a manual lookup.
  const [refresh, setRefresh] = useState(0);
  const polling = waiting || (uncertain && state.reading);
  useEffect(() => {
    if (!active || !visible || !polling || invalid) return;
    const request = new AbortController();
    const live = () =>
      !request.signal.aborted &&
      document.visibilityState === 'visible' &&
      isCurrentAuthSession(session);
    let timer: number | undefined;
    async function read() {
      if (!live()) return;
      setState((value) => ({ ...value, reading: true }));
      try {
        const id = identity ?? (attempt && (await findPreview(clientId, attempt, request.signal)));
        if (!live()) return;
        if (!id) {
          setState((value) => ({ ...value, phase: 'unknown', reading: false }));
          return;
        }
        if (!identity && attempt) {
          previews.set(clientId, { revision: session.revision, params: attempt, identity: id });
          setState((value) => ({ ...value, identity: id }));
          return;
        }
        const task = await readTask(clientId, id, attempt, request.signal);
        if (!live()) return;
        if (!task) {
          setState((value) => ({ ...value, phase: 'readFailed', reading: false }));
          return;
        }
        const times = [
          { label: 'created', time: task.createTimeUtc },
          { label: 'started', time: task.startedAtUtc },
          { label: 'ended', time: task.finishedAtUtc },
        ].filter(
          (entry): entry is { label: string; time: number } =>
            typeof entry.time === 'number' &&
            Number.isSafeInteger(entry.time) &&
            entry.time > 0 &&
            entry.time < 8.64e15,
        );
        if (task.status === 'PENDING' || task.status === 'RUNNING') {
          setState((value) => ({
            ...value,
            times,
            reading: false,
            phase: task.status === 'RUNNING' ? 'running' : 'accepted',
          }));
          timer = window.setTimeout(read, 5000);
        } else {
          const result = attempt
            ? { receipt: checkoutResult(task, attempt) }
            : { check: preflightResult(task) };
          setState((value) => ({
            ...value,
            ...result,
            times,
            reading: false,
            phase: 'finished',
            reason: failureReason(task.status, task.resultCode),
          }));
        }
      } catch {
        if (live()) setState((value) => ({ ...value, phase: 'readFailed', reading: false }));
      }
    }
    void read();
    return () => {
      request.abort();
      window.clearTimeout(timer);
    };
  }, [active, visible, polling, invalid, refresh, attempt, identity, clientId, session, previews]);

  async function send(params: PreviewParams | null) {
    if (
      sending.current ||
      !active ||
      !isCurrentAuthSession(session) ||
      document.visibilityState !== 'visible' ||
      host.busy ||
      (params ? !ready || params !== review : !canCheck)
    )
      return;
    if (!host.acquire(params ? PREVIEW : CHECK)) return;
    const request = new AbortController();
    sending.current = request;
    setState({
      ...empty,
      phase: 'sending',
      attempt: params,
      deviceSession: snapshot?.sessionId,
      check: params ? check : undefined,
    });
    if (params) previews.set(clientId, { revision: session.revision, params, identity: null });
    try {
      const result = await dispatch(clientId, params, request.signal);
      if (request.signal.aborted || !isCurrentAuthSession(session)) return;
      if (typeof result === 'string') {
        if (result === 'rejected') previews.delete(clientId);
        setState((value) => ({ ...value, phase: result }));
      } else {
        if (params)
          previews.set(clientId, { revision: session.revision, params, identity: result });
        setState((value) => ({ ...value, phase: 'accepted', identity: result }));
      }
    } finally {
      sending.current = null;
      host.release();
    }
  }

  function reset() {
    if (
      phase !== 'finished' &&
      phase !== 'rejected' &&
      !(phase === 'unknown' && !attempt && !identity)
    )
      return;
    previews.delete(clientId);
    setState(empty);
  }

  return {
    ...state,
    active,
    waiting,
    uncertain,
    progress,
    unavailable,
    ready,
    canCheck,
    send,
    reset,
    setReview: (params?: PreviewParams) => setState((value) => ({ ...value, review: params })),
    read: () => {
      setState((value) => ({ ...value, reading: true }));
      setRefresh((version) => version + 1);
    },
  };
}
