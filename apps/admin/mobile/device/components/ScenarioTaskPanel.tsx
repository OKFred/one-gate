import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { matchesScenarioBinding } from '@this-time-tech/rpa-mobile-protocol';
import * as TaskAPI from '@/api/admin/mobile/async-task';
import {
  listScenarioBundles,
  type PublishedScenarioBundle,
} from '@/api/admin/mobile/client-deployment';
import { ResponsiveButton } from '@/components/Responsive';
import { permissions, usePermission } from '@/hooks/usePermission';
import { useTranslation } from '@/hooks/useTranslation';
import { captureAuthSession, isCurrentAuthSession, subscribeAuthChanges } from '@/utils/auth';
import { ScenarioParamFieldInput } from './ScenarioParamFieldInput';
import {
  reviewFields,
  buildScenarioParams,
  createInitialScenarioFormValues,
  parseScenarioParamsSchema,
} from './scenario-params';
import {
  collectScenarioOptions,
  matchesTask,
  type ScenarioOption,
  type ScenarioTask,
  type ReportedScript,
} from './scenario-task';
import { TheScenarioReceipt, TheScenarioValues } from './TheScenarioReceipt';
import { useScenarioRun, type ScenarioHost } from './useScenarioRun';

const mobile = permissions.admin.mobile;
const taskPermission = mobile.async_task;

function TheScenarioForm({
  host,
  option,
  check,
  onLock,
}: {
  host: ScenarioHost;
  option: ScenarioOption;
  check?: ScenarioOption;
  onLock: (locked: boolean) => void;
}) {
  const t = useTranslation();
  const schema = option.script.paramsSchema;
  const parsed = useMemo(
    () => parseScenarioParamsSchema(schema, option.control.requestIdField),
    [schema, option],
  );
  const [values, setValues] = useState(() => createInitialScenarioFormValues(parsed.fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const runner = useScenarioRun(host, option, check);
  const { run, action, review } = runner;
  const locked = Boolean(run || review);
  useEffect(() => onLock(locked), [locked, onLock]);
  const submit = () => {
    const built = buildScenarioParams({
      schema,
      fields: parsed.fields,
      values,
      requestIdField: option.control.requestIdField,
    });
    if (!built.ok) {
      setErrors(built.fieldErrors);
      return;
    }
    setErrors({});
    runner.submit(built.params);
  };
  const pending = run?.phase === 'sending' || runner.reading;
  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
        <Chip size="small" label={option.binding.bundleId + '@' + option.binding.bundleVersion} />
        <Chip
          size="small"
          color={option.active ? 'success' : 'default'}
          label={
            option.active
              ? t('mobile.scenario.capabilityReady')
              : t('mobile.scenario.capabilityMissing')
          }
        />
      </Stack>
      {option.script.description && (
        <Typography variant="body2" color="text.secondary">
          {option.script.description}
        </Typography>
      )}
      {!parsed.supported && <Alert severity="warning">{t('mobile.scenario.unsupported')}</Alert>}
      {runner.allowForm && option.control.preflight && !review && parsed.supported && (
        <Stack spacing={1}>
          <ResponsiveButton
            permissionCodes={[taskPermission.dispatch]}
            variant="outlined"
            disabled={!runner.canCheck}
            onClick={runner.runCheck}
          >
            {t('mobile.scenario.preflight')}
          </ResponsiveButton>
          {run?.task && (
            <Alert severity={runner.checked ? 'success' : 'warning'}>
              {runner.checked ? t('mobile.scenario.ready') : t('mobile.scenario.notReady')}
            </Alert>
          )}
        </Stack>
      )}
      {run && (
        <Stack spacing={1.5}>
          {pending && <LinearProgress aria-label={t('common.loading')} />}
          {run.task && action ? (
            <TheScenarioReceipt task={run.task} option={action} />
          ) : (
            <Alert
              role="status"
              severity={
                run.phase === 'rejected' ? 'error' : run.phase === 'unknown' ? 'warning' : 'info'
              }
            >
              {t('mobile.scenario.' + run.phase)}
            </Alert>
          )}
          {run.phase === 'unknown' && !run.task && run.attempt.identity && (
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
              {run.attempt.identity.taskId}
            </Typography>
          )}
          {run.phase === 'unknown' && (run.attempt.identity || action?.control.requestIdField) && (
            <Button disabled={runner.reading} onClick={runner.refresh}>
              {t('mobile.scenario.read')}
            </Button>
          )}
          {(run.phase === 'finished' ||
            run.phase === 'rejected' ||
            (run.phase === 'unknown' && run.attempt.check && !run.attempt.identity)) &&
            !review && (
              <Button
                color="inherit"
                disabled={runner.reading}
                onClick={() => {
                  runner.clear();
                  setValues(createInitialScenarioFormValues(parsed.fields));
                  setErrors({});
                }}
              >
                {t('mobile.scenario.reset')}
              </Button>
            )}
        </Stack>
      )}
      {runner.allowForm && parsed.supported && (
        <Stack spacing={2}>
          {review ? (
            <Stack spacing={2} data-testid="scenario-review">
              <Alert severity="warning">{option.control.confirm}</Alert>
              <TheScenarioValues fields={reviewFields(parsed.fields)} data={review} review />
              <Stack
                direction="row"
                spacing={1}
                sx={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}
                useFlexGap
              >
                <Button onClick={runner.back}>{t('mobile.scenario.edit')}</Button>
                <ResponsiveButton
                  permissionCodes={[taskPermission.dispatch]}
                  variant="contained"
                  disabled={!runner.canSubmit}
                  onClick={runner.confirm}
                >
                  {t('mobile.scenario.confirm')}
                </ResponsiveButton>
              </Stack>
            </Stack>
          ) : (
            <>
              <ScenarioParamFieldInput
                fields={parsed.fields}
                disabled={!option.active}
                errors={errors}
                values={values}
                onChange={(next) => {
                  setValues(next);
                  setErrors({});
                }}
              />
              {errors.form && <Alert severity="error">{t(errors.form)}</Alert>}
              <ResponsiveButton
                variant="contained"
                permissionCodes={[taskPermission.dispatch]}
                disabled={!runner.canSubmit}
                onClick={submit}
              >
                {option.control.confirm
                  ? t('mobile.scenario.review')
                  : t('mobile.scenario.dispatch')}
              </ResponsiveButton>
            </>
          )}
          {!host.available && (
            <Typography variant="caption" color="text.secondary">
              {t('mobile.scenario.unavailable')}
            </Typography>
          )}
        </Stack>
      )}
    </Stack>
  );
}

function TheScenarioHistory({
  clientId,
  options,
}: {
  clientId: string;
  options: ScenarioOption[];
}) {
  const t = useTranslation();
  const [reading, setReading] = useState(false);
  const [tasks, setTasks] = useState<ScenarioTask[] | null>(null);
  const [failed, setFailed] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  useEffect(() => () => activeRequest.current?.abort(), []);
  function readHistory() {
    activeRequest.current?.abort();
    const request = new AbortController();
    activeRequest.current = request;
    setFailed(false);
    setTasks(null);
    setReading(true);
    const session = captureAuthSession();
    const live = () => !request.signal.aborted && isCurrentAuthSession(session);
    void TaskAPI.listFn({
      ignoreAbort: true,
      errorPresentation: 'local',
      signal: request.signal,
      data: { clientId, pageNo: 1, pageSize: 20, orderBy: 'id', descend: true },
    })
      .then(
        ({ data }) => {
          if (!live()) return;
          if (!data.ok || !Array.isArray(data.data?.list)) {
            setFailed(true);
            return;
          }
          setTasks(
            data.data.list.filter((task) =>
              options.some((opt) => matchesTask(task, clientId, opt)),
            ),
          );
        },
        () => {
          if (live()) setFailed(true);
        },
      )
      .finally(() => {
        if (live()) setReading(false);
      });
  }
  return (
    <Stack spacing={1.5} data-testid="scenario-history">
      <Button disabled={reading} onClick={readHistory}>
        {t('mobile.scenario.history')}
      </Button>
      {reading && <LinearProgress aria-label={t('common.loading')} />}
      {failed && <Alert severity="warning">{t('mobile.scenario.readFailed')}</Alert>}
      {tasks?.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          {t('mobile.scenario.noHistory')}
        </Typography>
      )}
      {tasks?.map((task) => {
        const opt = options.find((candidate) => matchesTask(task, clientId, candidate));
        return (
          opt && (
            <Stack key={task.taskId} spacing={1}>
              <Divider />
              <Typography variant="subtitle2">
                {opt.control.title ?? opt.script.title} · {opt.binding.bundleVersion}
              </Typography>
              <TheScenarioReceipt task={task} option={opt} />
            </Stack>
          )
        );
      })}
    </Stack>
  );
}

export function ScenarioTaskPanel({
  reportedScripts,
  ...host
}: ScenarioHost & { reportedScripts: readonly ReportedScript[] }) {
  const t = useTranslation();
  const { hasAllPermissions } = usePermission();
  const canRead = hasAllPermissions([mobile.client_release.read, taskPermission.read]);
  const canDispatch = hasAllPermissions([taskPermission.dispatch]);
  const [bundles, setBundles] = useState<PublishedScenarioBundle[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selectedKey, setSelectedKey] = useState('');
  const [locked, setLocked] = useState(false);
  const [auth] = useState(captureAuthSession);
  const [authorized, setAuthorized] = useState(true);
  const options = useMemo(
    () => collectScenarioOptions(bundles ?? [], reportedScripts),
    [bundles, reportedScripts],
  );
  const active = options.filter(
    (opt) =>
      opt.active &&
      !options.some(
        (parent) =>
          parent.control.preflight?.scriptId === opt.script.scriptId &&
          matchesScenarioBinding(parent.binding, opt.binding),
      ),
  );
  const saved = host.attempts.get(host.clientId);
  const original =
    saved?.revision === auth.revision ? options.find((o) => o.key === saved.optionKey) : undefined;
  const option =
    saved?.revision === auth.revision
      ? original
      : (active.find((opt) => opt.key === selectedKey) ?? active[0]);
  const check = option?.control.preflight
    ? options.find(
        (opt) =>
          opt.script.scriptId === option.control.preflight?.scriptId &&
          matchesScenarioBinding(opt.binding, option.binding),
      )
    : undefined;

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    const unsubscribe = subscribeAuthChanges(() => {
      if (isCurrentAuthSession(auth)) return;
      controller.abort();
      setAuthorized(false);
      setBundles(null);
    });
    const live = () => !controller.signal.aborted && isCurrentAuthSession(auth);
    void listScenarioBundles({
      signal: controller.signal,
      ignoreAbort: true,
      errorPresentation: 'local',
    }).then(
      ({ data }) => {
        if (!live()) return;
        if (data.ok && Array.isArray(data.data)) setBundles(data.data);
        else setFailed(true);
      },
      () => {
        if (live()) setFailed(true);
      },
    );
    return () => {
      controller.abort();
      unsubscribe();
    };
  }, [auth, canRead, host.clientId]);
  if (!canRead || !authorized) return null;
  return (
    <Stack
      spacing={2}
      data-testid="scenario-task-panel"
      sx={{
        border: 1,
        borderColor: 'divider',
        borderRadius: 2,
        p: { xs: 1.5, sm: 2 },
        minWidth: 0,
        overflowWrap: 'anywhere',
      }}
    >
      <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>
        {t('mobile.scenario.title')}
      </Typography>
      {failed ? (
        <Alert severity="error">{t('mobile.scenario.loadFailed')}</Alert>
      ) : !bundles ? (
        <LinearProgress aria-label={t('common.loading')} />
      ) : (
        <>
          {canDispatch &&
            (!option ? (
              <Alert severity="info">
                {saved?.revision === auth.revision
                  ? t('mobile.scenario.unknown')
                  : t('mobile.scenario.empty')}
              </Alert>
            ) : (
              <>
                {active.length > 1 && option.active ? (
                  <TextField
                    select
                    size="small"
                    label={t('mobile.scenario.selectScript')}
                    value={option.key}
                    disabled={locked || host.busy}
                    onChange={(e) => setSelectedKey(e.target.value)}
                  >
                    {active.map((opt) => (
                      <MenuItem key={opt.key} value={opt.key}>
                        {opt.control.title ?? opt.script.title}
                      </MenuItem>
                    ))}
                  </TextField>
                ) : (
                  <Box>
                    <Typography variant="subtitle2">
                      {option.control.title ?? option.script.title}
                    </Typography>
                  </Box>
                )}
                <TheScenarioForm
                  key={option.key}
                  host={host}
                  option={option}
                  check={check}
                  onLock={setLocked}
                />
              </>
            ))}
          {options.length > 0 && <TheScenarioHistory clientId={host.clientId} options={options} />}
        </>
      )}
    </Stack>
  );
}
