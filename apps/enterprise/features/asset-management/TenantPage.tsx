import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Box, Button, Chip, Stack, TextField } from '@mui/material';
import * as TenantAPI from '@/api/enterprise/tenant';
import { PageLayout } from '@/components/Responsive/PageLayout';
import { showSnackbar } from '@/components/Notification';
import { permissions, usePermission } from '@/hooks/usePermission';
import { useTranslation } from '@/hooks/useTranslation';
import { DataTable, QueryStatus } from './shared';
import {
  formatTime,
  useRequestScope,
  useScopedMutation,
  useScopedQuery,
  type TenantRow,
} from './sharedHooks';
import { TenantActionDialog } from './tenant/TenantActionDialog';
import { TenantMembers } from './tenant/TenantMembersPanel';
import type { TenantAction, TenantFormState } from './tenant/types';

export default function TenantPage() {
  const t = useTranslation();
  const { hasAllPermissions, loading: permissionLoading } = usePermission();
  const canRead = hasAllPermissions([permissions.enterprise.tenant.read]);
  if (permissionLoading) return <Box sx={{ p: 3 }}>{t('common.loading')}</Box>;
  if (!canRead) return <Alert severity="warning">{t('assetManagement.noPermission')}</Alert>;
  return <TenantDirectory />;
}

function TenantDirectory() {
  const t = useTranslation();
  const { hasAllPermissions } = usePermission();
  const canAdd = hasAllPermissions([permissions.enterprise.tenant.add]);
  const canEdit = hasAllPermissions([permissions.enterprise.tenant.edit]);
  const [platform, setPlatform] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [query, setQuery] = useState({ pageNo: 1, keyword: '' });
  const [selected, setSelected] = useState<number | null>(null);
  const [selectionEpoch, setSelectionEpoch] = useState(0);
  const [action, setAction] = useState<TenantAction | null>(null);
  const [form, setForm] = useState<TenantFormState>({
    key: '',
    name: '',
    userId: '',
    isEnabled: true,
    reason: '',
  });
  const scope = useRequestScope(`tenant-directory:${platform}`);
  const mutation = useScopedMutation(scope);
  const directory = useScopedQuery(scope, JSON.stringify(query), async (requestOptions) => {
    const response = await (platform ? TenantAPI.platformListFn : TenantAPI.listFn)({
      ...requestOptions,
      data: { ...query, pageSize: 10, orderBy: 'id', descend: false },
    });
    return response.data.data;
  });
  const current = directory.data?.list.find((row) => row.id === selected);
  const canManagePlatform = directory.data?.canManagePlatform === true;
  useEffect(() => {
    setSelected(null);
    setAction(null);
    setSelectionEpoch((value) => value + 1);
  }, [scope.key]);

  const choose = (tenant: TenantRow) => {
    setSelected(tenant.id);
    setSelectionEpoch((value) => value + 1);
  };
  const open = (next: TenantAction) => {
    setForm({
      key: '',
      name: next.kind === 'create' ? '' : next.row.name,
      userId: '',
      isEnabled: next.kind === 'create' ? true : next.row.isEnabled,
      reason: '',
    });
    setAction(next);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!action) return;
    const selectedAction = action;
    const success = await mutation.run((requestOptions) => {
      if (selectedAction.kind === 'create')
        return TenantAPI.createFn({
          ...requestOptions,
          data: { key: form.key.trim(), name: form.name.trim(), ownerUserId: Number(form.userId) },
        });
      if (selectedAction.kind === 'recover')
        return TenantAPI.recoverOwnerFn({
          ...requestOptions,
          data: {
            tenantId: selectedAction.row.id,
            userId: Number(form.userId),
            expectedUpdateTimeUtc: selectedAction.row.updateTimeUtc,
            reason: form.reason.trim(),
          },
        });
      return TenantAPI.updateFn({
        ...requestOptions,
        data: {
          tenantId: selectedAction.row.id,
          name: form.name.trim(),
          isEnabled: form.isEnabled,
          expectedUpdateTimeUtc: selectedAction.row.updateTimeUtc,
        },
      });
    });
    if (!success) return;
    setAction(null);
    showSnackbar({ message: t('common.saveSuccess'), type: 'success' });
    await directory.refresh();
  };
  return (
    <PageLayout
      title={t('tenantManagement.title')}
      actions={
        <Stack direction="row" spacing={1}>
          <Button onClick={() => void directory.refresh()}>{t('common.refresh')}</Button>
          {(platform || canManagePlatform) && (
            <Button
              onClick={() => {
                setPlatform((value) => !value);
                setQuery({ pageNo: 1, keyword: '' });
                setKeyword('');
                setSelected(null);
                setAction(null);
              }}
            >
              {t(platform ? 'tenantManagement.myEnterprises' : 'tenantManagement.platform')}
            </Button>
          )}
          {platform && canManagePlatform && canAdd && (
            <Button variant="contained" onClick={() => open({ kind: 'create' })}>
              {t('tenantManagement.create')}
            </Button>
          )}
        </Stack>
      }
    >
      <Stack spacing={2}>
        <Alert severity="info">
          {t(platform ? 'tenantManagement.platformHelp' : 'tenantManagement.memberHelp')}
        </Alert>
        <Box
          component="form"
          onSubmit={(event) => {
            event.preventDefault();
            setSelected(null);
            setQuery({ pageNo: 1, keyword: keyword.trim() });
          }}
        >
          <Stack direction="row" spacing={1}>
            <TextField
              label={t('filter.keyword')}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              size="small"
            />
            <Button type="submit">{t('common.search')}</Button>
          </Stack>
        </Box>
        <QueryStatus
          loading={directory.loading}
          failed={directory.failed}
          refresh={directory.refresh}
        />
        {directory.data && (
          <DataTable
            label={t('tenantManagement.title')}
            rows={directory.data.list}
            page={directory.data}
            onPage={(pageNo) => {
              setSelected(null);
              setQuery((value) => ({ ...value, pageNo }));
            }}
            columns={[
              {
                key: 'name',
                label: t('column.name'),
                render: (row) => <Button onClick={() => choose(row)}>{row.name}</Button>,
              },
              { key: 'key', label: t('tenantManagement.key'), render: (row) => row.key },
              {
                key: 'role',
                label: t('tenantManagement.role'),
                render: (row) =>
                  row.memberRole ? t(`tenantManagement.role.${row.memberRole}`) : '—',
              },
              {
                key: 'status',
                label: t('column.status'),
                render: (row) => (
                  <Chip
                    size="small"
                    color={row.frozen ? 'warning' : 'success'}
                    label={t(row.frozen ? 'tenantManagement.frozen' : 'status.enabled')}
                  />
                ),
              },
              {
                key: 'updated',
                label: t('column.updateTime'),
                render: (row) => formatTime(row.updateTimeUtc),
              },
            ]}
            actions={(row) => (
              <>
                <Button onClick={() => choose(row)}>{t('common.view')}</Button>
                {platform && canManagePlatform && canEdit && (
                  <>
                    <Button onClick={() => open({ kind: 'update', row })}>
                      {t('common.edit')}
                    </Button>
                    <Button onClick={() => open({ kind: 'recover', row })}>
                      {t('tenantManagement.recoverOwner')}
                    </Button>
                  </>
                )}
              </>
            )}
          />
        )}
        {current && (
          <TenantMembers
            key={`${scope.key}:${current.id}:${selectionEpoch}`}
            tenant={current}
            onChanged={directory.refresh}
          />
        )}
      </Stack>
      <TenantActionDialog
        action={action}
        form={form}
        setForm={setForm}
        busy={mutation.busy}
        onClose={() => setAction(null)}
        onSubmit={save}
      />
    </PageLayout>
  );
}
