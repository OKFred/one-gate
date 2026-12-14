import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, LinearProgress, Stack, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import * as TaskAPI from '@/api/admin/mobile/async-task';
import type { DeviceTaskDetail } from '@/api/admin/mobile/async-task';
import { classifyApiFailure } from '@/api/config';
import { ResponsiveButton } from '@/components/Responsive';
import { useTranslation } from '@/hooks/useTranslation';
import { captureAuthSession, isCurrentAuthSession, subscribeAuthChanges } from '@/utils/auth';

const SCRIPT_ID = 'iph-order.preflight';
const WRAPPER_STATUSES = ['not_checked', 'missing', 'unsafe', 'unusable', 'executable'] as const;
type Feedback = 'accepted' | 'unknown' | 'rejected' | 'readFailed' | null;

function preflightResult(value: string | null) {
  if (!value) return null;
  try {
    const result: unknown = JSON.parse(value);
    if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
    const wrapperStatus =
      'wrapperStatus' in result
        ? WRAPPER_STATUSES.find((status) => status === result.wrapperStatus)
        : undefined;
    return {
      nodeVersion:
        'nodeVersion' in result &&
        typeof result.nodeVersion === 'string' &&
        /^v?\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(result.nodeVersion)
          ? result.nodeVersion
          : null,
      nodeSupported:
        'nodeSupported' in result && typeof result.nodeSupported === 'boolean'
          ? result.nodeSupported
          : null,
      wrapperStatus: wrapperStatus ?? 'unknown',
      readyCount:
        'readyCount' in result &&
        typeof result.readyCount === 'number' &&
        Number.isSafeInteger(result.readyCount) &&
        result.readyCount >= 0
          ? result.readyCount
          : null,
    };
  } catch {
    return null;
  }
}

export function IphonePreflightPanel({
  clientId,
  canRun,
  acquireAction,
  releaseAction,
}: {
  clientId: string;
  canRun: boolean;
  acquireAction: () => boolean;
  releaseAction: () => void;
}) {
  const t = useTranslation();
  const [dispatching, setDispatching] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DeviceTaskDetail | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const scope = useRef({ active: true, auth: captureAuthSession(), generation: 0 });
  const dispatchLock = useRef(false);
  const dispatchController = useRef<AbortController | null>(null);
  const detailController = useRef<AbortController | null>(null);
  const terminal = detail !== null && !['PENDING', 'RUNNING'].includes(detail.status);
  const readFailed = feedback === 'readFailed';
  const current = useCallback(
    () => scope.current.active && isCurrentAuthSession(scope.current.auth),
    [],
  );

  useEffect(() => {
    const session = scope.current;
    session.active = true;
    const invalidate = () => {
      session.generation++;
      dispatchController.current?.abort();
      detailController.current?.abort();
    };
    const unsubscribe = subscribeAuthChanges(() => {
      if (isCurrentAuthSession(session.auth)) return;
      session.active = false;
      invalidate();
      setTaskId(null);
      setDetail(null);
      setFeedback(null);
      setDispatching(false);
    });
    const visibility = () => {
      if (document.visibilityState !== 'visible' && dispatchLock.current) {
        invalidate();
        setFeedback('unknown');
      }
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      session.active = false;
      invalidate();
      unsubscribe();
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [clientId]);

  useEffect(() => {
    if (!taskId || terminal || readFailed || !current()) return;
    let active = true;
    let reading = false;
    const read = async () => {
      if (!active || reading || !current() || document.visibilityState !== 'visible') return;
      reading = true;
      const generation = scope.current.generation;
      const abort = new AbortController();
      detailController.current = abort;
      const live = () =>
        active && current() && generation === scope.current.generation && !abort.signal.aborted;
      try {
        const response = await TaskAPI.getFn({
          data: { taskId },
          signal: abort.signal,
          ignoreAbort: true,
          errorPresentation: 'local',
          shouldPresentError: live,
        });
        if (!live()) return;
        const task = response.data.data;
        if (
          !response.data.ok ||
          task.taskId !== taskId ||
          task.clientId !== clientId ||
          task.scriptId !== SCRIPT_ID
        ) {
          setFeedback('readFailed');
          return;
        }
        setDetail(task);
        setFeedback(null);
      } catch (error: unknown) {
        if (live() && classifyApiFailure(error).kind !== 'session') setFeedback('readFailed');
      } finally {
        reading = false;
      }
    };
    const visibility = () => {
      detailController.current?.abort();
      if (document.visibilityState === 'visible') void read();
    };
    void read();
    const timer = window.setInterval(() => void read(), 5000);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      active = false;
      detailController.current?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [clientId, current, readAttempt, readFailed, taskId, terminal]);

  const dispatch = async () => {
    if (
      !canRun ||
      !current() ||
      dispatchLock.current ||
      feedback === 'unknown' ||
      (taskId !== null && !terminal) ||
      document.visibilityState !== 'visible' ||
      !acquireAction()
    )
      return;
    dispatchLock.current = true;
    setDispatching(true);
    setTaskId(null);
    setDetail(null);
    setFeedback(null);
    const generation = scope.current.generation;
    const abort = new AbortController();
    dispatchController.current = abort;
    const live = () =>
      current() && generation === scope.current.generation && !abort.signal.aborted;
    try {
      const response = await TaskAPI.dispatchFn({
        data: {
          clientId,
          scriptId: SCRIPT_ID,
          params: {},
          timeoutMs: 30000,
          priority: 'LOW',
          preemptRunning: false,
        },
        signal: abort.signal,
        ignoreAbort: true,
        errorPresentation: 'local',
        shouldPresentError: live,
      });
      if (!live()) return;
      const accepted = response.data.data;
      if (
        !response.data.ok ||
        accepted.status !== 'PENDING' ||
        typeof accepted.taskId !== 'string' ||
        !accepted.taskId
      ) {
        setFeedback('unknown');
        return;
      }
      setTaskId(accepted.taskId);
      setFeedback('accepted');
    } catch (error: unknown) {
      if (!live()) return;
      const failure = classifyApiFailure(error);
      if (failure.kind === 'session') return;
      setFeedback(
        failure.code !== 'IPH_PREFLIGHT_DISPATCH_OUTCOME_UNKNOWN' &&
          (failure.kind === 'business' || failure.code === 'IPH_PREFLIGHT_CALLBACK_UNAVAILABLE')
          ? 'rejected'
          : 'unknown',
      );
    } finally {
      dispatchLock.current = false;
      releaseAction();
      if (current()) {
        setDispatching(false);
      }
    }
  };

  const result = preflightResult(detail?.resultDataJson ?? null);
  const message =
    feedback === 'unknown' || feedback === 'rejected' || feedback === 'readFailed'
      ? feedback
      : detail?.status === 'RUNNING'
        ? 'running'
        : detail?.status === 'SUCCESS'
          ? 'completed'
          : terminal
            ? 'failed'
            : taskId
              ? 'accepted'
              : null;

  return (
    <Stack spacing={1} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 2 }}>
      <Typography variant="subtitle1" component="h3">
        {t('mobile.preflight.title')}
      </Typography>
      <Typography variant="body2">{t('mobile.preflight.description')}</Typography>
      <ResponsiveButton
        variant="outlined"
        disabled={
          !canRun || dispatching || feedback === 'unknown' || (taskId !== null && !terminal)
        }
        onClick={() => void dispatch()}
      >
        {t('mobile.preflight.run')}
      </ResponsiveButton>
      {!canRun && <Typography variant="caption">{t('mobile.preflight.unavailable')}</Typography>}
      {dispatching && <LinearProgress aria-label={t('common.loading')} />}
      <Box role="status" aria-live="polite" aria-atomic="true">
        {message && (
          <Typography
            color={
              feedback === 'rejected' || (terminal && detail?.status !== 'SUCCESS')
                ? 'error'
                : 'text.primary'
            }
          >
            {t(`mobile.preflight.${message}`)}
          </Typography>
        )}
      </Box>
      {taskId && (
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {t('mobile.asyncTask.taskId')}: {taskId}
        </Typography>
      )}
      {taskId && !terminal && (
        <ResponsiveButton
          variant="text"
          disabled={dispatching}
          onClick={() => {
            setFeedback(null);
            setReadAttempt((value) => value + 1);
          }}
        >
          {t('mobile.preflight.check')}
        </ResponsiveButton>
      )}
      {terminal && (
        <Stack spacing={0.5}>
          <Typography>
            {t('mobile.preflight.nodeVersion', {
              value: result?.nodeVersion ?? t('mobile.preflight.unknownValue'),
            })}
          </Typography>
          <Typography>
            {t('mobile.preflight.nodeSupported', {
              value:
                result?.nodeSupported === null || !result
                  ? t('mobile.preflight.unknownValue')
                  : t(
                      result.nodeSupported
                        ? 'mobile.preflight.supported'
                        : 'mobile.preflight.unsupported',
                    ),
            })}
          </Typography>
          <Typography>
            {t('mobile.preflight.wrapper', {
              value: t(`mobile.preflight.wrapper.${result?.wrapperStatus ?? 'unknown'}`),
            })}
          </Typography>
          <Typography>
            {t('mobile.preflight.readyCount', {
              value: result?.readyCount ?? t('mobile.preflight.unknownValue'),
            })}
          </Typography>
        </Stack>
      )}
      {(taskId || feedback === 'unknown' || feedback === 'readFailed') && (
        <Typography variant="body2">
          <Link to="/admin/mobile/async-task">{t('mobile.asyncTask.title')}</Link>
        </Typography>
      )}
    </Stack>
  );
}
