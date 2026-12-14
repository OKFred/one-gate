import { useState, type FormEvent } from 'react';
import { Alert, Box, Button, Stack, TextField } from '@mui/material';
import * as MappingAPI from '@/api/enterprise/asset-mapping';
import { useTranslation } from '@/hooks/useTranslation';
import { localNow, parseTime, useRequestScope, useScopedMutation } from '../sharedHooks';
import { measurementFields } from './shared';

export function AssetMappingResolver({ tenantId }: { tenantId: number }) {
  const t = useTranslation();
  const scope = useRequestScope(`mapping-resolve:${tenantId}`);
  const mutation = useScopedMutation(scope);
  const [form, setForm] = useState({
    sourceSystem: '',
    collectorId: '',
    deviceId: '',
    metric: '',
    channel: '',
    observedTime: localNow(),
  });
  const [result, setResult] = useState<
    Awaited<ReturnType<typeof MappingAPI.resolveFn>>['data']['data'] | null
  >(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setResult(null);
    let resolved: Awaited<ReturnType<typeof MappingAPI.resolveFn>>['data']['data'] | null = null;
    const success = await mutation.run(async (requestOptions) => {
      resolved = (
        await MappingAPI.resolveFn({
          ...requestOptions,
          data: {
            tenantId,
            sourceSystem: form.sourceSystem.trim(),
            collectorId: form.collectorId.trim(),
            deviceId: form.deviceId.trim(),
            metric: form.metric.trim(),
            channel: form.channel.trim(),
            observedTimeUtc: parseTime(form.observedTime),
          },
        })
      ).data.data;
    });
    if (success) setResult(resolved);
  };
  return (
    <Box component="form" onSubmit={submit}>
      <Stack spacing={2}>
        <Alert severity="info">{t('assetManagement.resolveHelp')}</Alert>
        {measurementFields.map((field) => (
          <TextField
            key={field}
            required={field !== 'channel'}
            label={t(`assetManagement.${field}`)}
            value={form[field]}
            disabled={mutation.busy}
            slotProps={{ htmlInput: { maxLength: 100 } }}
            onChange={(event) => {
              setResult(null);
              setForm((value) => ({ ...value, [field]: event.target.value }));
            }}
          />
        ))}
        <TextField
          type="datetime-local"
          required
          label={t('assetManagement.observedTime')}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { step: 0.001 } }}
          value={form.observedTime}
          disabled={mutation.busy}
          onChange={(event) => {
            setResult(null);
            setForm((value) => ({ ...value, observedTime: event.target.value }));
          }}
        />
        <Box>
          <Button type="submit" variant="contained" loading={mutation.busy}>
            {t('assetManagement.resolve')}
          </Button>
        </Box>
        {result && (
          <Alert severity={result.status === 'matched' ? 'success' : 'info'}>
            {result.status === 'matched' && result.mapping
              ? `${t('assetManagement.matched')}: ${result.mapping.assetId}`
              : t('assetManagement.unmapped')}
          </Alert>
        )}
      </Stack>
    </Box>
  );
}
