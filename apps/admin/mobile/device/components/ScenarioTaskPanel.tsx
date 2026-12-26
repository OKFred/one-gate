import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Chip,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { Link } from 'react-router-dom';
import * as TaskAPI from '@/api/admin/mobile/async-task';
import {
  listScenarioBundles,
  type PublishedScenarioBundle,
  type ScenarioScriptItem,
} from '@/api/admin/mobile/client-deployment';
import { classifyApiFailure } from '@/api/config';
import { ResponsiveButton } from '@/components/Responsive';
import { permissions, usePermission } from '@/hooks/usePermission';
import { useTranslation } from '@/hooks/useTranslation';
import { captureAuthSession, isCurrentAuthSession, subscribeAuthChanges } from '@/utils/auth';
import { ScenarioParamFieldInput } from './ScenarioParamFieldInput';
import {
  buildScenarioParams,
  createInitialScenarioFormValues,
  parseScenarioParamsSchema,
  type ScenarioFormValues,
} from './scenario-params';

interface ScenarioScriptOption {
  optionKey: string;
  bundleId: string;
  bundleVersion: string;
  script: ScenarioScriptItem;
}

type Feedback =
  { kind: 'accepted'; taskId: string } | { kind: 'rejected' } | { kind: 'unknown' } | null;

const RELEASE_PERMISSION = permissions.admin.mobile.client_release;
const TASK_PERMISSION = permissions.admin.mobile.async_task;

function collectScriptOptions(bundles: readonly PublishedScenarioBundle[]): ScenarioScriptOption[] {
  const seen = new Set<string>();
  const options: ScenarioScriptOption[] = [];
  for (const bundle of bundles) {
    for (const script of bundle.manifest.scripts) {
      // The checkout preview requires a reviewed order. Its local lock must never be dispatched.
      if (script.scriptId.startsWith('iph-order.')) continue;
      const identity = `${script.scriptId}@v${String(script.version)}`;
      if (seen.has(identity)) continue;
      seen.add(identity);
      options.push({
        optionKey: `${bundle.bundleId}@${bundle.bundleVersion}::${script.scriptId}`,
        bundleId: bundle.bundleId,
        bundleVersion: bundle.bundleVersion,
        script,
      });
    }
  }
  return options;
}

export function ScenarioTaskPanel({
  clientId,
  deviceOnline,
  runtimeFresh,
  reportedScripts,
  busy,
  acquireAction,
  releaseAction,
  onDispatched,
}: {
  clientId: string;
  deviceOnline: boolean;
  runtimeFresh: boolean;
  reportedScripts: ReadonlyArray<{ scriptId: string; version: number }>;
  busy: boolean;
  acquireAction: (scriptId: string) => boolean;
  releaseAction: () => void;
  onDispatched: () => void;
}) {
  const t = useTranslation();
  const { hasAllPermissions } = usePermission();
  const canReadScenarios = hasAllPermissions([RELEASE_PERMISSION.read]);
  const [bundles, setBundles] = useState<PublishedScenarioBundle[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedKey, setSelectedKey] = useState('');
  const [jsonMode, setJsonMode] = useState(false);
  const [rawJson, setRawJson] = useState('{}');
  const [values, setValues] = useState<ScenarioFormValues>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formErrorKey, setFormErrorKey] = useState<string | null>(null);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [dispatching, setDispatching] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const scope = useRef({ active: true, auth: captureAuthSession(), generation: 0 });
  const reportedScriptsRef = useRef(reportedScripts);
  const loadController = useRef<AbortController | null>(null);
  const dispatchController = useRef<AbortController | null>(null);

  useEffect(() => {
    reportedScriptsRef.current = reportedScripts;
  }, [reportedScripts]);

  const current = useCallback(
    () => scope.current.active && isCurrentAuthSession(scope.current.auth),
    [],
  );

  const options = useMemo(() => collectScriptOptions(bundles), [bundles]);
  const selectedOption = useMemo(
    () => options.find((item) => item.optionKey === selectedKey) ?? options[0] ?? null,
    [options, selectedKey],
  );
  const parsedSchema = useMemo(
    () => parseScenarioParamsSchema(selectedOption?.script.paramsSchema),
    [selectedOption],
  );

  const resetFormForOption = useCallback((option: ScenarioScriptOption | null) => {
    const schemaInfo = parseScenarioParamsSchema(option?.script.paramsSchema);
    setValues(createInitialScenarioFormValues(schemaInfo.fields));
    setJsonMode(schemaInfo.requiresRawJsonFallback);
    setRawJson('{}');
    setFieldErrors({});
    setFormErrorKey(null);
    setSchemaError(null);
    setFeedback(null);
  }, []);

  useEffect(() => {
    const session = scope.current;
    session.active = true;
    const invalidate = () => {
      session.generation += 1;
      loadController.current?.abort();
      dispatchController.current?.abort();
    };
    const unsubscribe = subscribeAuthChanges(() => {
      if (isCurrentAuthSession(session.auth)) return;
      session.active = false;
      invalidate();
      setBundles([]);
      setSelectedKey('');
      setDispatching(false);
      setFeedback(null);
    });
    return () => {
      session.active = false;
      invalidate();
      unsubscribe();
    };
  }, [clientId]);

  useEffect(() => {
    if (!canReadScenarios) {
      setBundles([]);
      setLoadFailed(false);
      setLoading(false);
      return;
    }
    const generation = scope.current.generation;
    loadController.current?.abort();
    const abort = new AbortController();
    loadController.current = abort;
    const live = () =>
      current() && generation === scope.current.generation && !abort.signal.aborted;
    setLoading(true);
    setLoadFailed(false);
    void listScenarioBundles({
      signal: abort.signal,
      ignoreAbort: true,
      errorPresentation: 'local',
      shouldPresentError: live,
    })
      .then(
        (response) => {
          if (!live()) return;
          if (response.data.ok !== true || !Array.isArray(response.data.data)) {
            setLoadFailed(true);
            return;
          }
          const nextBundles = response.data.data;
          setBundles(nextBundles);
          const nextOptions = collectScriptOptions(nextBundles);
          const preferred =
            nextOptions.find((opt) =>
              reportedScriptsRef.current.some(
                (rep) => rep.scriptId === opt.script.scriptId && rep.version === opt.script.version,
              ),
            ) ??
            nextOptions[0] ??
            null;
          setSelectedKey(preferred?.optionKey ?? '');
          resetFormForOption(preferred);
        },
        (error: unknown) => {
          if (!live() || classifyApiFailure(error).kind === 'session') return;
          setLoadFailed(true);
        },
      )
      .finally(() => {
        if (live()) setLoading(false);
      });
  }, [canReadScenarios, clientId, current, resetFormForOption]);

  const handleSelectOption = (nextKey: string) => {
    setSelectedKey(nextKey);
    const nextOption = options.find((item) => item.optionKey === nextKey) ?? null;
    resetFormForOption(nextOption);
  };

  const handleFieldValueChange = (name: string, nextValue: string | boolean) => {
    setValues((prev) => ({ ...prev, [name]: nextValue }));
    setFieldErrors((prev) => ({ ...prev, [name]: '' }));
  };

  const deviceHasCapability =
    selectedOption !== null &&
    reportedScripts.some(
      (item) =>
        item.scriptId === selectedOption.script.scriptId &&
        item.version === selectedOption.script.version,
    );
  const canSubmit =
    selectedOption !== null &&
    deviceOnline &&
    runtimeFresh &&
    deviceHasCapability &&
    !busy &&
    !dispatching;

  const submitScenarioTask = async () => {
    if (!selectedOption || !canSubmit || !current() || document.visibilityState !== 'visible') {
      return;
    }
    const built = buildScenarioParams({
      schema: selectedOption.script.paramsSchema,
      fields: parsedSchema.fields,
      values,
      jsonMode,
      rawJson,
    });
    if (!built.ok) {
      setFieldErrors(built.fieldErrors);
      setFormErrorKey(built.formErrorKey ?? null);
      setSchemaError(built.schemaError ?? null);
      return;
    }
    if (!acquireAction(selectedOption.script.scriptId)) return;

    setFieldErrors({});
    setFormErrorKey(null);
    setSchemaError(null);
    setFeedback(null);
    setDispatching(true);
    const generation = scope.current.generation;
    const abort = new AbortController();
    dispatchController.current = abort;
    const live = () =>
      current() && generation === scope.current.generation && !abort.signal.aborted;

    try {
      const response = await TaskAPI.dispatchFn({
        data: {
          clientId,
          scriptId: selectedOption.script.scriptId,
          params: built.params,
        },
        signal: abort.signal,
        ignoreAbort: true,
        errorPresentation: 'local',
        shouldPresentError: live,
      });
      if (!live()) return;
      const accepted = response.data.data;
      if (
        response.data.ok !== true ||
        accepted.status !== 'PENDING' ||
        typeof accepted.taskId !== 'string' ||
        !accepted.taskId
      ) {
        setFeedback({ kind: 'unknown' });
        return;
      }
      setFeedback({ kind: 'accepted', taskId: accepted.taskId });
      onDispatched();
    } catch (error: unknown) {
      if (!live()) return;
      const failure = classifyApiFailure(error);
      if (failure.kind === 'session') return;
      setFeedback({ kind: failure.kind === 'business' ? 'rejected' : 'unknown' });
    } finally {
      releaseAction();
      if (current()) setDispatching(false);
    }
  };

  if (bundles.length > 0 && !options.length) return null;
  return (
    <Stack
      spacing={1.5}
      data-testid="scenario-task-panel"
      sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 2 }}
    >
      <Typography variant="subtitle1" component="h3">
        {t('mobile.scenario.title')}
      </Typography>
      {loading && <LinearProgress aria-label={t('common.loading')} />}
      {loadFailed && <Alert severity="error">{t('mobile.scenario.loadFailed')}</Alert>}
      {!loading && !loadFailed && options.length === 0 && (
        <Alert severity="info">{t('mobile.scenario.empty')}</Alert>
      )}
      {!loading && !loadFailed && selectedOption && (
        <>
          <TextField
            select
            size="small"
            label={t('mobile.scenario.selectScript')}
            value={selectedOption.optionKey}
            disabled={dispatching}
            onChange={(event) => handleSelectOption(event.target.value)}
          >
            {options.map((opt) => (
              <MenuItem key={opt.optionKey} value={opt.optionKey}>
                {`${opt.script.title} (${opt.script.scriptId} v${String(opt.script.version)})`}
              </MenuItem>
            ))}
          </TextField>

          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{ flexWrap: 'wrap', alignItems: 'center' }}
          >
            <Chip
              size="small"
              label={`${selectedOption.bundleId}@${selectedOption.bundleVersion}`}
            />
            <Chip
              size="small"
              color={deviceHasCapability ? 'success' : 'default'}
              label={
                deviceHasCapability
                  ? t('mobile.scenario.capabilityReady')
                  : t('mobile.scenario.capabilityMissing')
              }
            />
          </Stack>

          {selectedOption.script.description && (
            <Typography variant="body2" color="text.secondary">
              {selectedOption.script.description}
            </Typography>
          )}

          {(parsedSchema.fields.length > 0 || parsedSchema.requiresRawJsonFallback) && (
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={jsonMode}
                  disabled={dispatching || parsedSchema.requiresRawJsonFallback}
                  onChange={(event) => {
                    setJsonMode(event.target.checked);
                    setFieldErrors({});
                    setFormErrorKey(null);
                    setSchemaError(null);
                  }}
                />
              }
              label={t('mobile.scenario.jsonMode')}
            />
          )}

          {jsonMode ? (
            <TextField
              size="small"
              label={t('mobile.scenario.rawJson')}
              multiline
              minRows={4}
              disabled={dispatching}
              value={rawJson}
              error={Boolean(formErrorKey || schemaError)}
              helperText={formErrorKey ? t(formErrorKey) : (schemaError ?? undefined)}
              onChange={(event) => {
                setRawJson(event.target.value);
                setFormErrorKey(null);
                setSchemaError(null);
              }}
            />
          ) : (
            parsedSchema.fields.length > 0 && (
              <Stack spacing={1.5}>
                {parsedSchema.fields.map((field) => (
                  <ScenarioParamFieldInput
                    key={field.name}
                    field={field}
                    values={values}
                    errorKey={fieldErrors[field.name]}
                    disabled={dispatching}
                    onChangeValue={handleFieldValueChange}
                  />
                ))}
              </Stack>
            )
          )}

          {!jsonMode && (formErrorKey || schemaError) && (
            <Alert severity="error">{formErrorKey ? t(formErrorKey) : schemaError}</Alert>
          )}

          <ResponsiveButton
            variant="outlined"
            permissionCodes={[TASK_PERMISSION.dispatch]}
            disabled={!canSubmit}
            onClick={() => void submitScenarioTask()}
          >
            {dispatching ? t('common.loading') : t('mobile.scenario.dispatch')}
          </ResponsiveButton>

          {!canSubmit && !dispatching && (
            <Typography variant="caption" color="text.secondary">
              {t('mobile.scenario.unavailable')}
            </Typography>
          )}

          {dispatching && <LinearProgress aria-label={t('common.loading')} />}

          <Box role="status" aria-live="polite" aria-atomic="true">
            {feedback?.kind === 'accepted' && (
              <Alert severity="success">{t('mobile.scenario.accepted')}</Alert>
            )}
            {feedback?.kind === 'rejected' && (
              <Alert severity="error">{t('mobile.scenario.rejected')}</Alert>
            )}
            {feedback?.kind === 'unknown' && (
              <Alert severity="warning">{t('mobile.scenario.unknown')}</Alert>
            )}
          </Box>

          {feedback?.kind === 'accepted' && (
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
              {t('mobile.asyncTask.taskId')}: {feedback.taskId}
            </Typography>
          )}
          {feedback && (
            <Typography variant="body2">
              <Link to="/admin/mobile/async-task">{t('mobile.asyncTask.title')}</Link>
            </Typography>
          )}
        </>
      )}
    </Stack>
  );
}
