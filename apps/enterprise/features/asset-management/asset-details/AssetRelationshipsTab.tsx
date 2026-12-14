import { useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
} from '@mui/material';
import dayjs from 'dayjs';
import * as AssetAPI from '@/api/enterprise/asset';
import { showSnackbar } from '@/components/Notification';
import { useTranslation } from '@/hooks/useTranslation';
import { DataTable, QueryStatus } from '../shared';
import {
  formatTime,
  localNow,
  parseTime,
  useRequestScope,
  useScopedMutation,
  useScopedQuery,
} from '../sharedHooks';
import { measurementFields, type DetailProps } from './shared';

type Assignment = Awaited<
  ReturnType<typeof AssetAPI.assignmentListFn>
>['data']['data']['list'][number];
type Binding = Awaited<ReturnType<typeof AssetAPI.bindingListFn>>['data']['data']['list'][number];
type Relation = Assignment | Binding;
type RelationAction = { mode: 'new' } | { mode: 'replace' | 'close'; row: Relation };

export function AssetRelationshipsTab({
  kind,
  asset,
  canEdit,
  changed,
}: DetailProps & { kind: 'assignment' | 'binding' }) {
  const t = useTranslation();
  const scope = useRequestScope(`asset-${kind}:${asset.tenantId}:${asset.id}`);
  const mutation = useScopedMutation(scope);
  const [pageNo, setPage] = useState(1);
  const [action, setAction] = useState<RelationAction | null>(null);
  const [form, setForm] = useState({
    hostAssetId: '',
    location: '',
    sourceSystem: '',
    collectorId: '',
    deviceId: '',
    metric: '',
    channel: '',
    validFrom: localNow(),
    validTo: '',
    reason: '',
  });
  const list = useScopedQuery(scope, String(pageNo), async (requestOptions) => {
    const data = {
      tenantId: asset.tenantId,
      assetId: asset.id,
      pageNo,
      pageSize: 10,
      descend: true,
    };
    const result =
      kind === 'assignment'
        ? await AssetAPI.assignmentListFn({ ...requestOptions, data })
        : await AssetAPI.bindingListFn({ ...requestOptions, data });
    return result.data.data;
  });
  const open = (next: RelationAction) => {
    const row = next.mode === 'new' ? null : next.row;
    setForm({
      hostAssetId:
        row && 'hostAssetId' in row && row.hostAssetId !== null ? String(row.hostAssetId) : '',
      location: row && 'location' in row ? row.location : '',
      sourceSystem: row && 'sourceSystem' in row ? row.sourceSystem : '',
      collectorId: row && 'collectorId' in row ? row.collectorId : '',
      deviceId: row && 'deviceId' in row ? row.deviceId : '',
      metric: row && 'metric' in row ? row.metric : '',
      channel: row && 'channel' in row ? row.channel : '',
      validFrom: localNow(),
      validTo: next.mode === 'close' ? localNow() : '',
      reason: '',
    });
    setAction(next);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!action) return;
    const operation = action;
    const parent = {
      tenantId: asset.tenantId,
      assetId: asset.id,
      expectedAssetUpdateTimeUtc: asset.updateTimeUtc,
    };
    const success = await mutation.run((requestOptions) => {
      if (operation.mode === 'close') {
        const data = {
          ...parent,
          id: operation.row.id,
          expectedUpdateTimeUtc: operation.row.updateTimeUtc,
          validToUtc: parseTime(form.validTo),
          reason: form.reason.trim(),
        };
        return kind === 'assignment'
          ? AssetAPI.closeAssignmentFn({ ...requestOptions, data })
          : AssetAPI.closeBindingFn({ ...requestOptions, data });
      }
      const interval = {
        ...parent,
        validFromUtc: parseTime(form.validFrom),
        validToUtc: form.validTo ? parseTime(form.validTo) : null,
        reason: form.reason.trim(),
        ...(operation.mode === 'replace'
          ? { replacesId: operation.row.id, expectedUpdateTimeUtc: operation.row.updateTimeUtc }
          : {}),
      };
      if (kind === 'assignment')
        return AssetAPI.assignFn({
          ...requestOptions,
          data: {
            ...interval,
            hostAssetId: form.hostAssetId ? Number(form.hostAssetId) : null,
            location: form.location.trim(),
          },
        });
      return AssetAPI.bindFn({
        ...requestOptions,
        data: {
          ...interval,
          sourceSystem: form.sourceSystem.trim(),
          collectorId: form.collectorId.trim(),
          deviceId: form.deviceId.trim(),
          metric: form.metric.trim(),
          channel: form.channel.trim(),
        },
      });
    });
    if (!success) return;
    setAction(null);
    showSnackbar({ message: t('common.saveSuccess'), type: 'success' });
    await changed();
  };
  const columns = [
    {
      key: 'target',
      label: t(kind === 'assignment' ? 'assetManagement.location' : 'assetManagement.metric'),
      render: (row: Relation) =>
        'hostAssetId' in row
          ? `${row.location || '—'} (${row.hostAssetId ?? '—'})`
          : `${row.sourceSystem} / ${row.collectorId} / ${row.deviceId} / ${row.metric} / ${row.channel || '—'}`,
    },
    {
      key: 'from',
      label: t('assetManagement.validFrom'),
      render: (row: Relation) => formatTime(row.validFromUtc),
    },
    {
      key: 'to',
      label: t('assetManagement.validTo'),
      render: (row: Relation) =>
        row.validToUtc === null ? t('assetManagement.openEnded') : formatTime(row.validToUtc),
    },
    { key: 'reason', label: t('assetManagement.reason'), render: (row: Relation) => row.reason },
    {
      key: 'close',
      label: t('assetManagement.closeReason'),
      render: (row: Relation) => row.closeReason ?? '—',
    },
  ];
  return (
    <Stack spacing={2}>
      <Alert severity="info">{t('assetManagement.intervalHelp')}</Alert>
      {canEdit && (
        <Box>
          <Button onClick={() => open({ mode: 'new' })}>
            {t(kind === 'assignment' ? 'assetManagement.install' : 'assetManagement.bind')}
          </Button>
        </Box>
      )}
      <QueryStatus loading={list.loading} failed={list.failed} refresh={list.refresh} />
      {list.data && (
        <DataTable<Relation>
          label={t(
            kind === 'assignment' ? 'assetManagement.assignments' : 'assetManagement.bindings',
          )}
          rows={list.data.list}
          columns={columns}
          page={list.data}
          onPage={setPage}
          actions={
            canEdit
              ? (row) =>
                  row.validToUtc === null ? (
                    <>
                      <Button onClick={() => open({ mode: 'replace', row })}>
                        {t('assetManagement.move')}
                      </Button>
                      <Button onClick={() => open({ mode: 'close', row })}>
                        {t('assetManagement.end')}
                      </Button>
                    </>
                  ) : null
              : undefined
          }
        />
      )}
      <Dialog
        open={action !== null}
        onClose={mutation.busy ? undefined : () => setAction(null)}
        fullWidth
        maxWidth="sm"
      >
        <Box component="form" onSubmit={save}>
          <DialogTitle>
            {t(
              action?.mode === 'close'
                ? 'assetManagement.end'
                : action?.mode === 'replace'
                  ? 'assetManagement.move'
                  : kind === 'assignment'
                    ? 'assetManagement.install'
                    : 'assetManagement.bind',
            )}
          </DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ pt: 1 }}>
              {action?.mode === 'replace' && (
                <Alert severity="info">
                  {t('assetManagement.replaces')}: #{action.row.id}
                </Alert>
              )}
              {action?.mode !== 'close' && (
                <>
                  {kind === 'assignment' ? (
                    <>
                      <TextField
                        type="number"
                        label={t('assetManagement.hostAssetId')}
                        helperText={t('assetManagement.hostHelp')}
                        slotProps={{ htmlInput: { min: 1, step: 1 } }}
                        value={form.hostAssetId}
                        disabled={mutation.busy}
                        onChange={(event) =>
                          setForm((value) => ({ ...value, hostAssetId: event.target.value }))
                        }
                      />
                      <TextField
                        label={t('assetManagement.location')}
                        value={form.location}
                        slotProps={{ htmlInput: { maxLength: 250 } }}
                        disabled={mutation.busy}
                        onChange={(event) =>
                          setForm((value) => ({ ...value, location: event.target.value }))
                        }
                      />
                    </>
                  ) : (
                    measurementFields.map((field) => (
                      <TextField
                        key={field}
                        required={field !== 'channel'}
                        label={t(`assetManagement.${field}`)}
                        value={form[field]}
                        disabled={mutation.busy}
                        slotProps={{ htmlInput: { maxLength: 100 } }}
                        onChange={(event) =>
                          setForm((value) => ({ ...value, [field]: event.target.value }))
                        }
                      />
                    ))
                  )}
                  <TextField
                    type="datetime-local"
                    required
                    label={t('assetManagement.validFrom')}
                    slotProps={{
                      inputLabel: { shrink: true },
                      htmlInput: { step: 0.001, max: localNow() },
                    }}
                    value={form.validFrom}
                    disabled={mutation.busy}
                    onChange={(event) =>
                      setForm((value) => ({ ...value, validFrom: event.target.value }))
                    }
                  />
                </>
              )}
              <TextField
                type="datetime-local"
                required={action?.mode === 'close'}
                label={t('assetManagement.validTo')}
                slotProps={{
                  inputLabel: { shrink: true },
                  htmlInput: {
                    step: 0.001,
                    min:
                      action?.mode === 'close'
                        ? dayjs(action.row.validFromUtc + 1).format('YYYY-MM-DDTHH:mm:ss.SSS')
                        : form.validFrom,
                  },
                }}
                value={form.validTo}
                disabled={mutation.busy}
                onChange={(event) =>
                  setForm((value) => ({ ...value, validTo: event.target.value }))
                }
              />
              <TextField
                required
                label={t('assetManagement.reason')}
                multiline
                minRows={2}
                slotProps={{ htmlInput: { maxLength: 500 } }}
                value={form.reason}
                disabled={mutation.busy}
                onChange={(event) => setForm((value) => ({ ...value, reason: event.target.value }))}
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button disabled={mutation.busy} onClick={() => setAction(null)}>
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
