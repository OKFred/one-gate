import { useEffect, useRef, useState } from 'react';
import { matchesScenarioConditions } from '@this-time-tech/rpa-mobile-protocol';
import * as TaskAPI from '@/api/admin/mobile/async-task';
import { classifyApiFailure } from '@/api/config';
import { captureAuthSession, isCurrentAuthSession, subscribeAuthChanges } from '@/utils/auth';
import {
  identityOf,
  matchesTask,
  parseTaskObject,
  scenarioPhase,
  type ScenarioOption,
  type PendingScenario,
} from './scenario-task';

export type ScenarioHost = {
  clientId: string;
  sessionId?: string;
  busy: boolean;
  available: boolean;
  acquireAction: (scriptId: string) => boolean;
  releaseAction: () => void;
  onDispatched: () => void;
  attempts: Map<string, PendingScenario>;
};
type Run = {
  attempt: PendingScenario;
  phase: 'sending' | 'accepted' | 'unknown' | 'rejected' | 'finished';
  task?: TaskAPI.DeviceTaskDetail;
};

const local = { ignoreAbort: true, errorPresentation: 'local' } as const;
async function lookup(
  clientId: string,
  attempt: PendingScenario,
  option: ScenarioOption,
  signal: AbortSignal,
) {
  let identity = attempt.identity;
  if (!identity) {
    const key = option.control.requestIdField;
    if (!key || !attempt.params[key]) return null;
    const response = await TaskAPI.listFn({
      ...local,
      signal,
      data: { clientId, pageNo: 1, pageSize: 50, orderBy: 'id', descend: true },
    });
    if (!response.data.ok || !Array.isArray(response.data.data?.list)) return null;
    const matches = response.data.data.list.filter((task) =>
      matchesTask(task, clientId, option, attempt),
    );
    if (matches.length !== 1) return null;
    identity = identityOf(matches[0]);
  }
  if (!identity || signal.aborted) return null;
  const { data } = await TaskAPI.getFn({ ...local, signal, data: { taskId: identity.taskId } });
  return data.ok && data.data && matchesTask(data.data, clientId, option, { ...attempt, identity })
    ? data.data
    : null;
}

export function useScenarioRun(host: ScenarioHost, option: ScenarioOption, check?: ScenarioOption) {
  const { clientId, attempts, sessionId } = host;
  const [auth] = useState(captureAuthSession);
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  const [run, setRun] = useState<Run | null>(() => {
    const attempt = attempts.get(clientId);
    return attempt?.revision === auth.revision
      ? { attempt, phase: attempt.identity ? 'accepted' : 'unknown' }
      : null;
  });
  const [review, setReview] = useState<Record<string, unknown> | null>(null);
  const [reading, setReading] = useState(false);
  const writer = useRef<AbortController | null>(null);
  const writerActive = useRef(false);
  const current = () => isCurrentAuthSession(auth) && document.visibilityState === 'visible';
  const action = run?.attempt.check ? check : option;
  const running = run?.phase === 'accepted';
  const uncertain = run?.phase === 'unknown';
  // Expire from dispatch, so a slow response or a reopened drawer cannot extend validity.
  const validPreflight = () => !!run && performance.now() - run.attempt.startedAt < 120_000;
  const checked = Boolean(
    validPreflight() &&
    check &&
    run?.attempt.check &&
    run.phase === 'finished' &&
    run.task &&
    check.active &&
    run.attempt.sessionId === sessionId &&
    option.control.preflight &&
    scenarioPhase(run.task, check) === 'succeeded' &&
    matchesScenarioConditions(parseTaskObject(run.task.resultDataJson), [option.control.preflight]),
  );
  const available = Boolean(
    host.available &&
    sessionId &&
    visible &&
    option.active &&
    (!option.control.preflight || check?.active),
  );
  const allowForm = !run || Boolean(run.attempt.check && run.phase === 'finished');
  const canSubmit = available && !host.busy && allowForm && (!option.control.preflight || checked);
  const canCheck = available && !host.busy && allowForm && !review && !!check;

  useEffect(() => {
    const invalidate = () => {
      writer.current?.abort();
      setReview(null);
      setReading(false);
      setRun((old) => (old?.phase === 'sending' ? { ...old, phase: 'unknown' } : old));
    };
    const visibility = () => {
      setVisible(document.visibilityState === 'visible');
      if (document.visibilityState !== 'visible') invalidate();
    };
    const stop = subscribeAuthChanges(() => {
      if (isCurrentAuthSession(auth)) return;
      invalidate();
      setRun(null);
    });
    document.addEventListener('visibilitychange', visibility);
    return () => {
      writer.current?.abort();
      stop();
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [auth]);

  useEffect(() => {
    if (!available || (option.control.preflight && !checked)) setReview(null);
  }, [available, checked, option]);

  // A lost acknowledgement is resolved only through a user-initiated lookup.
  const polling = running || reading;
  const attempt = run?.attempt;
  useEffect(() => {
    if (!visible || !polling || !attempt || !action) return;
    const abort = new AbortController();
    const live = () =>
      !abort.signal.aborted && isCurrentAuthSession(auth) && document.visibilityState === 'visible';
    let timer: number | undefined;
    async function poll(active: PendingScenario, script: ScenarioOption) {
      const task = await lookup(clientId, active, script, abort.signal).catch(() => null);
      if (!live()) return;
      if (!task) {
        setRun({ attempt: active, phase: 'unknown' });
        setReading(false);
        return;
      }
      const saved = active.identity ? active : { ...active, identity: identityOf(task) };
      const pending = task.status === 'PENDING' || task.status === 'RUNNING';
      attempts.set(clientId, saved);
      setRun({
        attempt: saved,
        task,
        phase: pending
          ? 'accepted'
          : scenarioPhase(task, script) === 'unknown'
            ? 'unknown'
            : 'finished',
      });
      setReading(false);
      if (pending && active === saved)
        timer = window.setTimeout(() => void poll(saved, script), 2000);
    }
    void poll(attempt, action);
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [action, attempt, attempts, auth, clientId, polling, visible]);

  async function send(script: ScenarioOption, params: Record<string, unknown>, isCheck = false) {
    if (
      !sessionId ||
      !current() ||
      writerActive.current ||
      (isCheck ? !canCheck : !canSubmit) ||
      (!isCheck && option.control.confirm && params !== review) ||
      (!isCheck && option.control.preflight && !validPreflight()) ||
      !host.acquireAction(script.script.scriptId)
    )
      return;
    writerActive.current = true;
    const controller = new AbortController();
    writer.current = controller;
    const pending: PendingScenario = {
      startedAt: performance.now(),
      revision: auth.revision,
      sessionId,
      key: script.key,
      optionKey: option.key,
      check: isCheck,
      params,
      identity: null,
    };
    attempts.set(clientId, pending);
    setRun({ attempt: pending, phase: 'sending' });
    setReview(null);
    try {
      const { data } = await TaskAPI.dispatchFn({
        ...local,
        signal: controller.signal,
        data: {
          clientId,
          scenario: script.binding,
          scriptId: script.script.scriptId,
          params,
          priority: 'LOW',
          preemptRunning: false,
          timeoutMs: script.control.timeoutMs ?? script.script.defaultTimeoutMs,
          ...(script.control.confirm ? { confirmed: true } : {}),
          ...(script.control.preflight ? { preflightTaskId: run?.task?.taskId } : {}),
        },
      });
      if (!current() || controller.signal.aborted) return;
      const identity = data.ok && data.data?.status === 'PENDING' ? identityOf(data.data) : null;
      const saved = { ...pending, identity };
      attempts.set(clientId, saved);
      setRun({ attempt: saved, phase: identity ? 'accepted' : 'unknown' });
    } catch (error) {
      if (!current() || controller.signal.aborted) return;
      const failure = classifyApiFailure(error);
      const rejected =
        failure.kind === 'business' &&
        [
          'PERMISSION_DENIED',
          'NOT_EXIST_OR_DISABLED',
          'INVALID_PARAMS',
          'VALIDATION_FAILED',
        ].includes(failure.code ?? '');
      setRun({ attempt: pending, phase: rejected ? 'rejected' : 'unknown' });
      if (rejected) attempts.delete(clientId);
    } finally {
      writer.current = null;
      writerActive.current = false;
      host.releaseAction();
      if (!controller.signal.aborted && current()) host.onDispatched();
    }
  }
  function clear() {
    if (writerActive.current || reading || running) return;
    attempts.delete(clientId);
    setRun(null);
    setReview(null);
  }
  return {
    run,
    action,
    review,
    reading,
    allowForm,
    canSubmit,
    canCheck,
    checked,
    runCheck: () => check && void send(check, {}, true),
    submit: (params: Record<string, unknown>) => {
      if (!current() || !canSubmit) return;
      if (option.control.confirm) setReview(params);
      else void send(option, params);
    },
    confirm: () => review && void send(option, review),
    back: () => setReview(null),
    refresh: () => {
      if (uncertain && !reading) setReading(true);
    },
    clear,
  };
}
