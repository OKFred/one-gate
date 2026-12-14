import { useState, type FormEvent } from 'react';
import { Alert, Button, Stack, Typography } from '@mui/material';
import * as TenantAPI from '@/api/enterprise/tenant';
import { showSnackbar } from '@/components/Notification';
import { permissions, usePermission } from '@/hooks/usePermission';
import { useTranslation } from '@/hooks/useTranslation';
import { authUtils } from '@/utils/auth';
import { DataTable, QueryStatus } from '../shared';
import {
  formatTime,
  useRequestScope,
  useScopedMutation,
  useScopedQuery,
  type QueryRefreshResult,
  type TenantRow,
} from '../sharedHooks';
import { TenantMemberDialog } from './TenantMemberDialog';
import type { Grant, Member, MemberDialogMode, MemberFormState } from './types';

export function TenantMembers({
  tenant,
  onChanged,
}: {
  tenant: TenantRow;
  onChanged: () => Promise<QueryRefreshResult>;
}) {
  const t = useTranslation();
  const { hasAllPermissions } = usePermission();
  const canManage =
    !tenant.frozen &&
    hasAllPermissions([permissions.enterprise.tenant.edit]) &&
    (tenant.memberRole === 'owner' || tenant.memberRole === 'admin');
  if (!canManage)
    return (
      <Alert severity={tenant.frozen ? 'warning' : 'info'}>
        {t(tenant.frozen ? 'tenantManagement.frozenHelp' : 'tenantManagement.readOnlyMembers')}
      </Alert>
    );
  return <TenantMembersContent tenant={tenant} onChanged={onChanged} />;
}

function TenantMembersContent({
  tenant,
  onChanged,
}: {
  tenant: TenantRow;
  onChanged: () => Promise<QueryRefreshResult>;
}) {
  const t = useTranslation();
  const scope = useRequestScope(`tenant-members:${tenant.id}`);
  const mutation = useScopedMutation(scope);
  const [memberPage, setMemberPage] = useState(1);
  const [grantPage, setGrantPage] = useState(1);
  const [dialog, setDialog] = useState<MemberDialogMode | null>(null);
  const [member, setMember] = useState<Member | null>(null);
  const [grant, setGrant] = useState<Grant | null>(null);
  const [form, setForm] = useState<MemberFormState>({
    userId: '',
    role: 'viewer',
    isEnabled: true,
    tokenId: '',
    toUserId: '',
  });
  const members = useScopedQuery(
    scope,
    `members:${memberPage}`,
    async (requestOptions) =>
      (
        await TenantAPI.memberListFn({
          ...requestOptions,
          data: { tenantId: tenant.id, pageNo: memberPage, pageSize: 20 },
        })
      ).data.data,
  );
  const grants = useScopedQuery(
    scope,
    `grants:${grantPage}`,
    async (requestOptions) =>
      (
        await TenantAPI.tokenGrantListFn({
          ...requestOptions,
          data: { tenantId: tenant.id, pageNo: grantPage, pageSize: 20 },
        })
      ).data.data,
  );
  const transferMembers = useScopedQuery(
    scope,
    `transfer:${dialog === 'transfer'}`,
    async (requestOptions) => {
      const rows: Member[] = [];
      if (dialog !== 'transfer') return rows;
      for (let pageNo = 1; ; pageNo += 1) {
        const data = (
          await TenantAPI.memberListFn({
            ...requestOptions,
            data: { tenantId: tenant.id, pageNo, pageSize: 1000 },
          })
        ).data.data;
        rows.push(...data.list);
        if (pageNo >= data.totalPage) return rows;
      }
    },
  );
  const myId = authUtils.getUserInfo()?.id;
  const sourceOwner = transferMembers.data?.find(
    (value) => value.userId === myId && value.role === 'owner' && value.isEnabled,
  );
  const openMember = (row: Member | null) => {
    setMember(row);
    setForm({
      userId: row ? String(row.userId) : '',
      role: row?.role ?? 'viewer',
      isEnabled: row?.isEnabled ?? true,
      tokenId: '',
      toUserId: '',
    });
    setDialog('member');
  };
  const openGrant = (row: Grant | null) => {
    setGrant(row);
    setForm({
      userId: '',
      role: 'viewer',
      isEnabled: row?.isEnabled ?? true,
      tokenId: row ? String(row.tokenId) : '',
      toUserId: '',
    });
    setDialog('grant');
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const mode = dialog;
    const target = transferMembers.data?.find((row) => String(row.userId) === form.toUserId);
    if (mode === 'transfer' && (!sourceOwner || !target)) return;
    const success = await mutation.run((requestOptions) => {
      if (mode === 'member')
        return TenantAPI.memberSetFn({
          ...requestOptions,
          data: {
            tenantId: tenant.id,
            userId: Number(form.userId),
            role: form.role,
            isEnabled: form.isEnabled,
            expectedUpdateTimeUtc: member?.updateTimeUtc ?? null,
          },
        });
      if (mode === 'grant')
        return TenantAPI.tokenGrantSetFn({
          ...requestOptions,
          data: {
            tenantId: tenant.id,
            tokenId: Number(form.tokenId),
            isEnabled: form.isEnabled,
            expectedUpdateTimeUtc: grant?.updateTimeUtc ?? null,
          },
        });
      if (mode === 'transfer' && sourceOwner && target)
        return TenantAPI.transferOwnerFn({
          ...requestOptions,
          data: {
            tenantId: tenant.id,
            toUserId: target.userId,
            expectedSourceTimeUtc: sourceOwner.updateTimeUtc,
            expectedTargetTimeUtc: target.updateTimeUtc,
          },
        });
      return Promise.reject(new Error('No selected tenant operation'));
    });
    if (!success) return;
    setDialog(null);
    showSnackbar({ message: t('common.saveSuccess'), type: 'success' });
    await onChanged();
  };
  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Typography variant="h6" sx={{ flex: 1 }}>
          {tenant.name} · {t('tenantManagement.members')}
        </Typography>
        <Button onClick={() => openMember(null)}>{t('tenantManagement.addMember')}</Button>
        {tenant.memberRole === 'owner' && (
          <Button
            onClick={() => {
              setForm((value) => ({ ...value, toUserId: '' }));
              setDialog('transfer');
            }}
          >
            {t('tenantManagement.transferOwner')}
          </Button>
        )}
      </Stack>
      <QueryStatus loading={members.loading} failed={members.failed} refresh={members.refresh} />
      {members.data && (
        <DataTable
          label={t('tenantManagement.members')}
          rows={members.data.list}
          page={members.data}
          onPage={setMemberPage}
          columns={[
            {
              key: 'user',
              label: t('tenantManagement.user'),
              render: (row) => `${row.username ?? '—'} (#${row.userId})`,
            },
            {
              key: 'role',
              label: t('tenantManagement.role'),
              render: (row) => t(`tenantManagement.role.${row.role}`),
            },
            {
              key: 'status',
              label: t('column.status'),
              render: (row) =>
                t(row.isEnabled && row.userIsEnabled ? 'status.enabled' : 'status.disabled'),
            },
          ]}
          actions={(row) =>
            tenant.memberRole === 'owner' || (row.role !== 'owner' && row.userId !== myId) ? (
              <Button onClick={() => openMember(row)}>{t('common.edit')}</Button>
            ) : null
          }
        />
      )}
      <Stack direction="row" sx={{ alignItems: 'center' }}>
        <Typography variant="h6" sx={{ flex: 1 }}>
          {t('tenantManagement.tokens')}
        </Typography>
        <Button onClick={() => openGrant(null)}>{t('tenantManagement.addGrant')}</Button>
      </Stack>
      <Alert severity="info">{t('tenantManagement.tokenHelp')}</Alert>
      <QueryStatus loading={grants.loading} failed={grants.failed} refresh={grants.refresh} />
      {grants.data && (
        <DataTable
          label={t('tenantManagement.tokens')}
          rows={grants.data.list}
          page={grants.data}
          onPage={setGrantPage}
          columns={[
            { key: 'token', label: t('tenantManagement.tokenId'), render: (row) => row.tokenId },
            {
              key: 'status',
              label: t('column.status'),
              render: (row) => t(row.isEnabled ? 'status.enabled' : 'status.disabled'),
            },
            {
              key: 'updated',
              label: t('column.updateTime'),
              render: (row) => formatTime(row.updateTimeUtc),
            },
          ]}
          actions={(row) => <Button onClick={() => openGrant(row)}>{t('common.edit')}</Button>}
        />
      )}
      <TenantMemberDialog
        tenant={tenant}
        myId={myId}
        dialog={dialog}
        member={member}
        grant={grant}
        form={form}
        setForm={setForm}
        busy={mutation.busy}
        sourceOwner={sourceOwner}
        transferMembers={transferMembers}
        onClose={() => setDialog(null)}
        onSubmit={save}
      />
    </Stack>
  );
}
