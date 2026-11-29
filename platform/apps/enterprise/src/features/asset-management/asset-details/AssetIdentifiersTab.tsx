import { useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
} from '@mui/material';
import * as AssetAPI from '@/api/enterprise/asset';
import { showSnackbar } from '@/components/Notification';
import { useTranslation } from '@/hooks/useTranslation';
import { DataTable, QueryStatus } from '../shared';
import { useRequestScope, useScopedMutation, useScopedQuery } from '../sharedHooks';
import type { DetailProps } from './shared';

type Identifier = Awaited<
  ReturnType<typeof AssetAPI.identifierListFn>
>['data']['data']['list'][number];

const identifierTypes = ['sn', 'wwn', 'gpu_uuid', 'sid', 'other'] as const;
const confidenceLevels = ['high', 'medium', 'low'] as const;

export function AssetIdentifiersTab({ asset, canEdit, changed }: DetailProps) {
  const t = useTranslation();
  const scope = useRequestScope(`asset-identifiers:${asset.tenantId}:${asset.id}`);
  const mutation = useScopedMutation(scope);
  const [pageNo, setPage] = useState(1);
  const [dialog, setDialog] = useState<{ row: Identifier | null } | null>(null);
  const [form, setForm] = useState({
    identifierType: 'sn' as Identifier['identifierType'],
    namespace: '',
    value: '',
    source: '',
    confidence: 'medium' as Identifier['confidence'],
    isVerified: false,
  });
  const list = useScopedQuery(
    scope,
    String(pageNo),
    async (requestOptions) =>
      (
        await AssetAPI.identifierListFn({
          ...requestOptions,
          data: {
            tenantId: asset.tenantId,
            assetId: asset.id,
            pageNo,
            pageSize: 10,
            descend: true,
          },
        })
      ).data.data,
  );
  const open = (row: Identifier | null) => {
    setForm({
      identifierType: row?.identifierType ?? 'sn',
      namespace: row?.namespace ?? '',
      value: row?.value ?? '',
      source: row?.source ?? '',
      confidence: row?.confidence ?? 'medium',
      isVerified: row?.isVerified ?? false,
    });
    setDialog({ row });
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!dialog) return;
    const row = dialog.row;
    const data = {
      tenantId: asset.tenantId,
      assetId: asset.id,
      expectedAssetUpdateTimeUtc: asset.updateTimeUtc,
      ...form,
      namespace: form.namespace.trim(),
      value: form.value.trim(),
      source: form.source.trim(),
    };
    const success = await mutation.run((requestOptions) =>
      row
        ? AssetAPI.identifierUpdateFn({
            ...requestOptions,
            data: { ...data, id: row.id, expectedUpdateTimeUtc: row.updateTimeUtc },
          })
        : AssetAPI.identifierAddFn({ ...requestOptions, data }),
    );
    if (!success) return;
    setDialog(null);
    showSnackbar({ message: t('common.saveSuccess'), type: 'success' });
    await changed();
  };
  return (
    <Stack spacing={2}>
      <Alert severity="info">{t('assetManagement.identifierHelp')}</Alert>
      {canEdit && (
        <Box>
          <Button onClick={() => open(null)}>{t('assetManagement.addIdentifier')}</Button>
        </Box>
      )}
      <QueryStatus loading={list.loading} failed={list.failed} refresh={list.refresh} />
      {list.data && (
        <DataTable
          label={t('assetManagement.identifiers')}
          rows={list.data.list}
          page={list.data}
          onPage={setPage}
          columns={[
            {
              key: 'type',
              label: t('assetManagement.identifierType'),
              render: (row) => row.identifierType,
            },
            {
              key: 'namespace',
              label: t('assetManagement.namespace'),
              render: (row) => row.namespace || '—',
            },
            {
              key: 'value',
              label: t('assetManagement.identifierValue'),
              render: (row) => row.value,
            },
            {
              key: 'normalized',
              label: t('assetManagement.normalizedValue'),
              render: (row) => row.normalizedValue,
            },
            { key: 'source', label: t('assetManagement.source'), render: (row) => row.source },
            {
              key: 'confidence',
              label: t('assetManagement.confidence'),
              render: (row) => t(`assetManagement.confidence.${row.confidence}`),
            },
            {
              key: 'verified',
              label: t('assetManagement.verified'),
              render: (row) => t(row.isVerified ? 'status.enabled' : 'status.disabled'),
            },
          ]}
          actions={
            canEdit
              ? (row) => <Button onClick={() => open(row)}>{t('common.edit')}</Button>
              : undefined
          }
        />
      )}
      <Dialog
        open={dialog !== null}
        onClose={mutation.busy ? undefined : () => setDialog(null)}
        fullWidth
        maxWidth="sm"
      >
        <Box component="form" onSubmit={save}>
          <DialogTitle>
            {t(dialog?.row ? 'common.edit' : 'assetManagement.addIdentifier')}
          </DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ pt: 1 }}>
              <TextField
                select
                label={t('assetManagement.identifierType')}
                value={form.identifierType}
                disabled={mutation.busy}
                onChange={(event) => {
                  const identifierType = identifierTypes.find(
                    (value) => value === event.target.value,
                  );
                  if (identifierType) setForm((value) => ({ ...value, identifierType }));
                }}
              >
                {identifierTypes.map((value) => (
                  <MenuItem key={value} value={value}>
                    {value}
                  </MenuItem>
                ))}
              </TextField>
              {(['namespace', 'value', 'source'] as const).map((field) => (
                <TextField
                  key={field}
                  autoFocus={field === 'value'}
                  required={field !== 'namespace'}
                  label={t(
                    field === 'value'
                      ? 'assetManagement.identifierValue'
                      : `assetManagement.${field}`,
                  )}
                  value={form[field]}
                  disabled={mutation.busy}
                  slotProps={{ htmlInput: { maxLength: field === 'namespace' ? 100 : 250 } }}
                  onChange={(event) =>
                    setForm((value) => ({ ...value, [field]: event.target.value }))
                  }
                />
              ))}
              <TextField
                select
                label={t('assetManagement.confidence')}
                value={form.confidence}
                disabled={mutation.busy}
                onChange={(event) => {
                  const confidence = confidenceLevels.find((value) => value === event.target.value);
                  if (confidence) setForm((value) => ({ ...value, confidence }));
                }}
              >
                {confidenceLevels.map((value) => (
                  <MenuItem key={value} value={value}>
                    {t(`assetManagement.confidence.${value}`)}
                  </MenuItem>
                ))}
              </TextField>
              <FormControlLabel
                control={
                  <Switch
                    checked={form.isVerified}
                    disabled={mutation.busy}
                    onChange={(_, isVerified) => setForm((value) => ({ ...value, isVerified }))}
                  />
                }
                label={t('assetManagement.verified')}
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button disabled={mutation.busy} onClick={() => setDialog(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="contained" type="submit" loading={mutation.busy}>
              {t('common.save')}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>
    </Stack>
  );
}
