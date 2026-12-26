import { Alert, Box, Stack, Typography } from '@mui/material';
import dayjs from 'dayjs';
import { readScenarioField, type ScenarioReceiptField } from '@this-time-tech/rpa-mobile-protocol';
import type { ScenarioTask } from './scenario-task';
import { useTranslation } from '@/hooks/useTranslation';
import TheTaskMedia from './TheTaskMedia';
import { parseTaskObject, receiptValue, scenarioPhase, type ScenarioOption } from './scenario-task';

export function TheScenarioValues({
  fields,
  data,
  review = false,
}: {
  fields: readonly ScenarioReceiptField[];
  data: unknown;
  review?: boolean;
}) {
  const t = useTranslation();
  const scalar = (value: unknown, minor = false) => {
    if (typeof value === 'boolean')
      return value ? t('mobile.scenario.yes') : t('mobile.scenario.no');
    if (review && !minor && typeof value === 'string') return value;
    if (review && Array.isArray(value) && value.every((v) => typeof v === 'string'))
      return value.join(' · ');
    return receiptValue(value, minor);
  };
  return (
    <Stack spacing={1.25} sx={{ overflowWrap: 'anywhere' }}>
      {fields.map((field) => {
        const value = readScenarioField(data, field.path);
        if (value === undefined && review) return null;
        if (field.format === 'rows' && Array.isArray(value))
          return (
            <Stack key={field.path} spacing={1}>
              <Typography variant="subtitle2">{field.label}</Typography>
              {value.length === 0 && <Typography variant="body2">—</Typography>}
              {value.slice(0, 100).map((row, index) => (
                <Box key={index} sx={{ borderLeft: 2, borderColor: 'divider', pl: 1.5 }}>
                  <TheScenarioValues fields={field.columns ?? []} data={row} review={review} />
                </Box>
              ))}
            </Stack>
          );
        return (
          <Box
            key={field.path}
            sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 3fr)', gap: 1 }}
          >
            <Typography variant="body2" color="text.secondary">
              {field.label}
            </Typography>
            <Typography variant="body2" sx={{ textAlign: 'right', whiteSpace: 'pre-wrap' }}>
              {scalar(value, field.format === 'minorUnits')}
            </Typography>
          </Box>
        );
      })}
    </Stack>
  );
}

export function TheScenarioReceipt({
  task,
  option,
}: {
  task: ScenarioTask;
  option: ScenarioOption;
}) {
  const t = useTranslation();
  const phase = scenarioPhase(task, option);
  const result = parseTaskObject(task.resultDataJson);
  return (
    <Stack
      spacing={1.25}
      data-testid="scenario-receipt"
      sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
    >
      <Alert
        role="status"
        severity={
          phase === 'succeeded'
            ? 'success'
            : phase === 'accepted' || phase === 'running'
              ? 'info'
              : phase === 'unknown' || phase === 'timeout'
                ? 'warning'
                : 'error'
        }
      >
        {t('mobile.scenario.' + phase)}
      </Alert>
      <Stack spacing={0.25}>
        <Typography variant="caption" color="text.secondary">
          {t('mobile.asyncTask.taskId')}
        </Typography>
        <Typography variant="body2">{task.taskId}</Typography>
      </Stack>
      {task.finishedAtUtc && (
        <Typography variant="caption" color="text.secondary">
          {dayjs(task.finishedAtUtc).format('YYYY-MM-DD HH:mm:ss')}
        </Typography>
      )}
      <TheTaskMedia
        taskId={task.taskId}
        clientId={task.clientId}
        active={task.status === 'RUNNING' || task.status === 'PENDING'}
      />
      {option.control.receipt && result && (
        <TheScenarioValues fields={option.control.receipt} data={result} />
      )}
    </Stack>
  );
}
