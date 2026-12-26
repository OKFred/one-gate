import { lazy, Suspense, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  InputAdornment,
  LinearProgress,
  Link,
  Paper,
  Stack,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
} from '@mui/material';
import PhoneIphoneOutlined from '@mui/icons-material/PhoneIphoneOutlined';
import dayjs from 'dayjs';
import { validate, type Fields } from './rules';
import type { PreviewHost } from './tasks';
import { useIphoneTask } from './useIphoneTask';

// Demo code receives only translations. Production excludes the entire simulation.
const Demo =
  import.meta.env.DEV || import.meta.env.MODE === 'demo'
    ? lazy(() => import('./demo/TheIphoneDemo'))
    : null;

const empty: Fields = { shop: '', budget: '', items: '', pref: '' };
const money = (fen: number) => '¥' + (fen / 100).toFixed(2);

function statusLabel({ phase, receipt, check }: ReturnType<typeof useIphoneTask>) {
  if (phase !== 'finished') return phase;
  if (receipt) return receipt.ready ? 'verified' : 'failed';
  const count = check?.readyCount;
  if (count === 1) return 'ready';
  if (count === 0) return 'none';
  return count ? 'multiple' : 'checkFailed';
}

export default function TheIphonePanel(host: PreviewHost) {
  const task = useIphoneTask(host);
  const {
    review,
    attempt,
    identity,
    phase,
    check,
    receipt,
    reason,
    reading,
    progress,
    unavailable,
    ready,
    canCheck,
    waiting,
    uncertain,
    times = [],
  } = task;
  const [showDemo, setShowDemo] = useState(false);
  const [fields, setFields] = useState(empty);
  const [errors, setErrors] = useState<Partial<Record<keyof Fields, boolean>>>({});
  const m = (key: string) => host.t('mobile.iphone.' + key);
  const order = review ?? attempt;
  const status = statusLabel(task);
  const severity =
    waiting || phase === 'sending'
      ? 'info'
      : status === 'verified' || status === 'ready'
        ? 'success'
        : uncertain || status === 'multiple'
          ? 'warning'
          : 'error';

  function reviewOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || host.busy || review) return;
    const result = validate(fields);
    if (!result.ok) {
      setErrors(result.errors);
      const first = event.currentTarget.elements.namedItem(Object.keys(result.errors)[0]);
      if (first instanceof HTMLElement) first.focus();
      return;
    }
    task.setReview({ ...result.value, previewId: crypto.randomUUID() });
  }

  function field(name: keyof Fields, hint?: string) {
    return {
      name,
      label: m(name === 'pref' ? 'optional' : name),
      required: name !== 'pref',
      error: Boolean(errors[name]),
      helperText: errors[name] ? m(name + 'Error') : hint && m(hint),
      value: fields[name],
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setFields({ ...fields, [name]: event.target.value });
        if (errors[name]) setErrors({ ...errors, [name]: false });
      },
    };
  }

  if (!task.active) return null;
  return (
    <Paper
      variant="outlined"
      component="section"
      data-testid="iphone-preview"
      aria-label={m('title')}
      sx={{ minWidth: 0, p: { xs: 1.75, sm: 2.5 }, overflowWrap: 'anywhere' }}
    >
      <Stack spacing={2}>
        <Stack direction="row" sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
          <PhoneIphoneOutlined color="primary" />
          <Box sx={{ flex: '1 1 190px' }}>
            <Typography component="h3" variant="h6">
              {m('title')}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {m('limit')}
            </Typography>
          </Box>
          {Demo && (
            <Button variant="outlined" onClick={() => setShowDemo(true)}>
              {m('demo.open')}
            </Button>
          )}
        </Stack>
        {Demo && showDemo && (
          <Suspense fallback={<LinearProgress aria-label={host.t('common.loading')} />}>
            <Demo m={m} onClose={() => setShowDemo(false)} />
          </Suspense>
        )}
        <Stepper alternativeLabel activeStep={attempt ? 2 : check?.readyCount === 1 ? 1 : 0}>
          {['pair', 'review', 'receipt'].map((step) => (
            <Step key={step}>
              <StepLabel>{m(step)}</StepLabel>
            </Step>
          ))}
        </Stepper>

        {!attempt && (
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
          >
            <Box>
              <Typography variant="subtitle2">
                {m('count')} · {check?.readyCount ?? '—'}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {check?.wrapperStatus
                  ? 'Node ' +
                    (check.nodeVersion ?? '—') +
                    ' · ' +
                    m('wrapper.' + check.wrapperStatus)
                  : m('one')}
              </Typography>
            </Box>
            {!review && (
              <Button variant="outlined" disabled={!canCheck} onClick={() => void task.send(null)}>
                {m('check')}
              </Button>
            )}
          </Stack>
        )}
        {unavailable && !attempt && <Alert severity="warning">{m(unavailable)}</Alert>}
        {order && (
          <Box>
            <Typography component="h4" variant="subtitle1">
              {m(review ? 'confirm' : 'request')}
            </Typography>
            <Box
              component="dl"
              sx={{
                display: 'grid',
                gridTemplateColumns: 'minmax(64px, 26%) 1fr',
                gap: 1,
                my: 0.5,
                typography: 'body2',
                '& dt': { color: 'text.secondary' },
                '& dd': { m: 0, fontWeight: 600 },
              }}
            >
              <dt>{m('shop')}</dt>
              <dd>{order.shop}</dd>
              <dt>{m('items')}</dt>
              <dd>{order.items.join(' / ')}</dd>
              <dt>{m('pref')}</dt>
              <dd>{order.pref ?? '—'}</dd>
              <dt>{m('budget')}</dt>
              <dd>{money(order.budgetFen)}</dd>
            </Box>
          </Box>
        )}

        {phase !== 'idle' && !review && (
          <Alert
            severity={severity}
            role="status"
            aria-live="polite"
            sx={{ '& .MuiAlert-message': { minWidth: 0 } }}
          >
            <strong>{m(status)}</strong>
            {phase === 'finished' && reason && <div>{m(reason)}</div>}
            {waiting && progress && (
              <div>
                {host.t('mobile.taskRuntime.phase.' + progress.phase)}
                {progress.position
                  ? host.t('mobile.taskRuntime.position', { position: progress.position })
                  : ''}
              </div>
            )}
            {identity ? (
              <div>
                {host.t('mobile.asyncTask.taskId')} · {identity.taskId}
              </div>
            ) : (
              attempt && (
                <div>
                  {m('previewId')} · {attempt.previewId}
                </div>
              )
            )}
            {times.length > 0 && (
              <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 1.5, mt: 0.5 }}>
                {times.map(({ label, time }) => (
                  <Typography variant="caption" key={label}>
                    {m(label)} {dayjs(time).format('HH:mm:ss')}
                  </Typography>
                ))}
              </Stack>
            )}
            {uncertain && <div>{m('noRetry')}</div>}
            {(waiting || uncertain) && (
              <Stack direction="row" sx={{ alignItems: 'center', gap: 1, flexWrap: 'wrap', mt: 1 }}>
                {(identity || attempt) && (
                  <Button
                    size="small"
                    variant="outlined"
                    color="inherit"
                    disabled={reading}
                    onClick={task.read}
                  >
                    {m('read')}
                  </Button>
                )}
                {phase === 'unknown' && !identity && !attempt && (
                  <Button size="small" variant="outlined" color="inherit" onClick={task.reset}>
                    {m('clearCheck')}
                  </Button>
                )}
                {uncertain && (
                  <Link
                    color="inherit"
                    href="#/admin/mobile/async-task"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {host.t('mobile.asyncTask.title')}
                  </Link>
                )}
              </Stack>
            )}
          </Alert>
        )}

        {!order && (
          <Stack component="form" noValidate autoComplete="off" spacing={2} onSubmit={reviewOrder}>
            <Box sx={{ display: 'grid', gridTemplateColumns: { sm: '3fr 2fr' }, gap: 2 }}>
              <TextField {...field('shop')} size="small" />
              <TextField
                {...field('budget', 'range')}
                size="small"
                slotProps={{
                  htmlInput: { inputMode: 'decimal' },
                  input: { startAdornment: <InputAdornment position="start">¥</InputAdornment> },
                }}
              />
            </Box>
            <TextField {...field('items', 'lines')} multiline rows={3} size="small" />
            <TextField {...field('pref')} size="small" />
            <Button type="submit" variant="contained" disabled={!ready || host.busy}>
              {m('reviewButton')}
            </Button>
          </Stack>
        )}
        {review && (
          <>
            <Alert severity="warning">{m('warning')}</Alert>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1}
              sx={{ justifyContent: 'end' }}
            >
              <Button variant="outlined" onClick={() => task.setReview()}>
                {m('edit')}
              </Button>
              <Button
                variant="contained"
                disabled={!ready || host.busy}
                onClick={() => void task.send(review)}
              >
                {m('start')}
              </Button>
            </Stack>
          </>
        )}
        {receipt && (
          <Stack spacing={1}>
            {receipt.totalFen !== null && (
              <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="subtitle2">{m('total')}</Typography>
                <Typography variant="h6" color="primary">
                  {money(receipt.totalFen)}
                </Typography>
              </Stack>
            )}
            {!receipt.ready && (
              <Alert severity="warning">
                {m(
                  receipt.mayHaveChangedCart === true
                    ? 'cartChanged'
                    : receipt.mayHaveChangedCart === false
                      ? 'cartUnreported'
                      : 'cartUnknown',
                )}
              </Alert>
            )}
            <Typography component="h4" variant="subtitle1">
              {m('selected')}
            </Typography>
            {receipt.selectedItems.map((item, index) => (
              <Stack
                key={index}
                direction="row"
                sx={{ gap: 1, flexWrap: 'wrap', alignItems: 'center' }}
              >
                <Typography variant="body2">
                  {item.name ?? m('hidden')} ×{item.quantity}
                </Typography>
                {item.required && (
                  <Chip label={m('required')} size="small" color="primary" variant="outlined" />
                )}
                <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
                  {m(item.source)}
                </Typography>
              </Stack>
            ))}
            {!receipt.selectedItems.length && (
              <Typography variant="body2">{m('noSelection')}</Typography>
            )}
            <Typography variant="body2" color="text.secondary">
              {m('inspect')}
            </Typography>
          </Stack>
        )}
        {attempt && (receipt || phase === 'rejected') && (
          <Button
            variant="outlined"
            onClick={() => {
              task.reset();
              setFields(empty);
              setErrors({});
            }}
          >
            {m(receipt ? 'reset' : 'clear')}
          </Button>
        )}
        <Divider />
        <Typography variant="caption" color="text.secondary">
          {m('noVideo')}
        </Typography>
      </Stack>
    </Paper>
  );
}
