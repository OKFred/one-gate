import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Box, LinearProgress, Stack, TextField, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import * as TaskAPI from '@/api/admin/mobile/async-task';
import type { DeviceTaskDetail } from '@/api/admin/mobile/async-task';
import { classifyApiFailure } from '@/api/config';
import { ConfirmationDialog } from '@/components/Notification/ConfirmationDialog';
import { ResponsiveButton } from '@/components/Responsive';
import { useTranslation } from '@/hooks/useTranslation';
import { captureAuthSession, isCurrentAuthSession, subscribeAuthChanges } from '@/utils/auth';

const SCRIPT_ID = 'iph-order.preview';
const EMPTY_FIELDS = { shop: '', items: '', pref: '', budget: '' };
const FIELD_NAMES = ['shop', 'items', 'pref', 'budget'] as const;
type Field = keyof typeof EMPTY_FIELDS;
type PreviewParams = {
  previewId: string;
  shop: string;
  items: string[];
  pref?: string;
  budgetFen: number;
};
type Feedback = 'accepted' | 'checking' | 'changed' | 'unknown' | 'rejected' | 'readFailed' | null;

function checkoutResult(detail: DeviceTaskDetail | null, attempt: PreviewParams | null) {
  if (!detail?.resultDataJson || !attempt) return null;
  try {
    const result: unknown = JSON.parse(detail.resultDataJson);
    if (
      !result ||
      typeof result !== 'object' ||
      !('submitted' in result) ||
      result.submitted !== false ||
      !('paid' in result) ||
      result.paid !== false
    )
      return null;
    const totalFen =
      'totalFen' in result &&
      typeof result.totalFen === 'number' &&
      Number.isSafeInteger(result.totalFen) &&
      result.totalFen >= 0 &&
      result.totalFen <= attempt.budgetFen
        ? result.totalFen
        : null;
    return {
      ready:
        detail.status === 'SUCCESS' &&
        detail.resultCode === 'IPH_PREVIEW_CHECKOUT_READY' &&
        'checkoutReached' in result &&
        result.checkoutReached === true &&
        'itemCount' in result &&
        result.itemCount === attempt.items.length &&
        totalFen !== null,
      totalFen,
      mayHaveChangedCart:
        'mayHaveChangedCart' in result && typeof result.mayHaveChangedCart === 'boolean'
          ? result.mayHaveChangedCart
          : null,
    };
  } catch {
    return null;
  }
}

/** One confirmed preview per ID; an uncertain dispatch is recovered by reading, never resending. */
export function IphonePreviewPanel({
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
  const id = useId();
  const [fields, setFields] = useState(EMPTY_FIELDS);
  const [errors, setErrors] = useState<Partial<Record<Field, boolean>>>({});
  const [confirmation, setConfirmation] = useState<PreviewParams | 'reset' | null>(null);
  const [attempt, setAttempt] = useState<PreviewParams | null>(null);
  const [detail, setDetail] = useState<DeviceTaskDetail | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [dispatching, setDispatching] = useState(false);
  const [polling, setPolling] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [readLoading, setReadLoading] = useState(false);
  const inputs = useRef<Partial<Record<Field, HTMLInputElement | HTMLTextAreaElement>>>({});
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
      setConfirmation(null);
    };
    const unsubscribe = subscribeAuthChanges(() => {
      if (isCurrentAuthSession(session.auth)) return;
      session.active = false;
      invalidate();
      setFields(EMPTY_FIELDS);
      setAttempt(null);
      setDetail(null);
      setFeedback(null);
      setPolling(false);
      setDispatching(false);
    });
    const visibility = () => {
      if (document.visibilityState === 'visible') return;
      setConfirmation(null);
      if (dispatchLock.current) {
        invalidate();
        setFeedback('unknown');
        setPolling(false);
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
    if (!attempt || !polling || terminal || readFailed || !current()) return;
    let active = true;
    let reading = false;
    const read = async () => {
      if (!active || reading || !current() || document.visibilityState !== 'visible') return;
      reading = true;
      setReadLoading(true);
      const generation = scope.current.generation;
      const abort = new AbortController();
      detailController.current = abort;
      const live = () =>
        active && current() && generation === scope.current.generation && !abort.signal.aborted;
      try {
        const response = await TaskAPI.getFn({
          data: { taskId: attempt.previewId },
          signal: abort.signal,
          ignoreAbort: true,
          errorPresentation: 'local',
          shouldPresentError: live,
        });
        if (!live()) return;
        const task = response.data.data;
        if (
          !response.data.ok ||
          task.taskId !== attempt.previewId ||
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
        if (live()) setReadLoading(false);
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
      setReadLoading(false);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [attempt, clientId, current, readFailed, polling, readAttempt, terminal]);

  const review = () => {
    if (!canRun || !current() || attempt || dispatchLock.current || confirmation) return;
    const shop = fields.shop.trim();
    const items = fields.items
      .trim()
      .split(/\r?\n/)
      .map((item) => item.trim());
    const pref = fields.pref.trim();
    const budget = fields.budget.trim();
    const [whole = '', fraction = ''] = budget.split('.');
    const budgetFen = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    const validText = (value: string, max: number) =>
      value.length > 0 && value.length <= max && !/\p{Cc}/u.test(value);
    const invalid = {
      shop: !validText(shop, 48),
      items: items.length > 8 || items.some((item) => !validText(item, 48)),
      pref: pref !== '' && !validText(pref, 32),
      budget:
        !/^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/.test(budget) ||
        !Number.isSafeInteger(budgetFen) ||
        budgetFen < 1 ||
        budgetFen > 50000,
    };
    setErrors(invalid);
    const first = FIELD_NAMES.find((field) => invalid[field]);
    if (first) {
      inputs.current[first]?.focus();
      return;
    }
    setFeedback(null);
    setConfirmation({
      previewId: crypto.randomUUID(),
      shop,
      items,
      ...(pref ? { pref } : {}),
      budgetFen,
    });
  };

  const dispatch = async (params: PreviewParams) => {
    if (!current() || attempt || dispatchLock.current || document.visibilityState !== 'visible')
      return;
    if (!canRun || !acquireAction()) {
      setFeedback('changed');
      return;
    }
    dispatchLock.current = true;
    setAttempt(params);
    setDispatching(true);
    setDetail(null);
    setFeedback(null);
    setPolling(false);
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
          params,
          timeoutMs: 300000,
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
        accepted.taskId !== params.previewId
      ) {
        setFeedback('unknown');
        return;
      }
      setFeedback('accepted');
      setPolling(true);
    } catch (error: unknown) {
      if (!live()) return;
      const failure = classifyApiFailure(error);
      if (failure.kind === 'session') {
        setFeedback('unknown');
        return;
      }
      setFeedback(
        failure.code !== 'IPH_PREVIEW_ALREADY_REQUESTED' &&
          failure.code !== 'IPH_PREVIEW_DISPATCH_OUTCOME_UNKNOWN' &&
          (failure.kind === 'business' || failure.code === 'IPH_PREVIEW_CALLBACK_UNAVAILABLE')
          ? 'rejected'
          : 'unknown',
      );
    } finally {
      dispatchLock.current = false;
      releaseAction();
      if (current()) setDispatching(false);
    }
  };

  const result = checkoutResult(detail, attempt);
  const message =
    feedback === 'unknown' ||
    feedback === 'rejected' ||
    feedback === 'readFailed' ||
    feedback === 'checking' ||
    feedback === 'changed'
      ? feedback
      : terminal
        ? result?.ready
          ? 'completed'
          : 'failed'
        : detail?.status === 'RUNNING'
          ? 'running'
          : detail?.status === 'PENDING' || feedback === 'accepted'
            ? 'accepted'
            : null;
  const field = (name: Field, multiline = false) => (
    <TextField
      id={`${id}-${name}`}
      name={name}
      label={t(`mobile.preview.${name}`)}
      value={fields[name]}
      disabled={attempt !== null || dispatching}
      required={name !== 'pref'}
      multiline={multiline}
      minRows={multiline ? 3 : undefined}
      error={errors[name] === true}
      helperText={t(`mobile.preview.${name}${errors[name] ? 'Error' : 'Hint'}`)}
      inputRef={(input: HTMLInputElement | HTMLTextAreaElement | null) => {
        if (input) inputs.current[name] = input;
      }}
      slotProps={{
        htmlInput: {
          maxLength: name === 'items' ? 391 : name === 'pref' ? 32 : name === 'budget' ? 6 : 48,
          ...(name === 'budget' ? { inputMode: 'decimal' } : {}),
          'aria-invalid': errors[name] === true,
        },
      }}
      onChange={(event) => {
        setFields((value) => ({ ...value, [name]: event.target.value }));
        setErrors((value) => ({ ...value, [name]: false }));
      }}
    />
  );

  return (
    <Stack spacing={1.5} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 2 }}>
      <Typography id={`${id}-title`} variant="subtitle1" component="h3">
        {t('mobile.preview.title')}
      </Typography>
      <Typography variant="body2">{t('mobile.preview.description')}</Typography>
      <Stack
        component="form"
        aria-labelledby={`${id}-title`}
        noValidate
        spacing={2}
        onSubmit={(event) => {
          event.preventDefault();
          review();
        }}
      >
        {field('shop')}
        {field('items', true)}
        {field('pref')}
        {field('budget')}
        <ResponsiveButton
          type="submit"
          variant="outlined"
          disabled={!canRun || attempt !== null || dispatching || confirmation !== null}
        >
          {t('mobile.preview.review')}
        </ResponsiveButton>
      </Stack>
      {!canRun && <Typography variant="caption">{t('mobile.preview.unavailable')}</Typography>}
      {dispatching && <LinearProgress aria-label={t('common.loading')} />}
      <Box role="status" aria-live="polite" aria-atomic="true">
        {message && <Typography>{t(`mobile.preview.${message}`)}</Typography>}
      </Box>
      {attempt && (
        <>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            {t('mobile.preview.previewId')}: {attempt.previewId}
          </Typography>
          {!terminal && feedback !== 'rejected' && (
            <ResponsiveButton
              type="button"
              variant="text"
              disabled={dispatching || readLoading}
              onClick={() => {
                setFeedback('checking');
                setPolling(true);
                setReadAttempt((value) => value + 1);
              }}
            >
              {t('mobile.preview.check')}
            </ResponsiveButton>
          )}
          {terminal && (
            <Stack spacing={0.5}>
              {result?.ready && result.totalFen !== null && (
                <Typography>
                  {t('mobile.preview.total', { value: (result.totalFen / 100).toFixed(2) })}
                </Typography>
              )}
              {!result?.ready && (
                <Typography>
                  {t('mobile.preview.cart', {
                    value: t(
                      result?.mayHaveChangedCart === true
                        ? 'mobile.preview.cartPossible'
                        : result?.mayHaveChangedCart === false
                          ? 'mobile.preview.cartNotReported'
                          : 'mobile.preview.cartUnknown',
                    ),
                  })}
                </Typography>
              )}
              <Typography>{t('mobile.preview.inspect')}</Typography>
            </Stack>
          )}
          {(terminal || feedback === 'rejected') && (
            <ResponsiveButton
              type="button"
              variant="text"
              disabled={dispatching}
              onClick={() => setConfirmation('reset')}
            >
              {t('mobile.preview.prepare')}
            </ResponsiveButton>
          )}
          <Typography variant="body2">
            <Link to="/admin/mobile/async-task">{t('mobile.asyncTask.title')}</Link>
          </Typography>
        </>
      )}
      {confirmation && (
        <ConfirmationDialog
          title={t('mobile.preview.confirmTitle')}
          message={
            confirmation === 'reset'
              ? t('mobile.preview.resetConfirm')
              : t('mobile.preview.confirm', {
                  shop: confirmation.shop,
                  items: confirmation.items.join(' / '),
                  option: confirmation.pref ?? t('mobile.preview.noOption'),
                  budget: (confirmation.budgetFen / 100).toFixed(2),
                })
          }
          confirmText={t(
            confirmation === 'reset' ? 'mobile.preview.inspected' : 'mobile.preview.start',
          )}
          onResult={(confirmed) => {
            const selected = confirmation;
            setConfirmation(null);
            if (!confirmed || !current()) return;
            if (selected === 'reset') {
              setAttempt(null);
              setDetail(null);
              setFeedback(null);
              setPolling(false);
              setFields(EMPTY_FIELDS);
              setErrors({});
            } else {
              void dispatch(selected);
            }
          }}
          onExited={() => setConfirmation(null)}
        />
      )}
    </Stack>
  );
}
