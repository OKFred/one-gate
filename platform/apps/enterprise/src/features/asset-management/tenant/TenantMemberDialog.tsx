import type { Dispatch, FormEvent, SetStateAction } from 'react';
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
import { useTranslation } from '@/hooks/useTranslation';
import { QueryStatus } from '../shared';
import type { QueryRefreshResult, TenantRow } from '../sharedHooks';
import {
  roles,
  type Grant,
  type Member,
  type MemberDialogMode,
  type MemberFormState,
} from './types';

interface TenantMemberDialogProps {
  tenant: TenantRow;
  myId: number | undefined;
  dialog: MemberDialogMode | null;
  member: Member | null;
  grant: Grant | null;
  form: MemberFormState;
  setForm: Dispatch<SetStateAction<MemberFormState>>;
  busy: boolean;
  sourceOwner: Member | undefined;
  transferMembers: {
    data: Member[] | null;
    loading: boolean;
    failed: boolean;
    refresh: () => Promise<QueryRefreshResult>;
  };
  onClose: () => void;
  onSubmit: (event: FormEvent) => Promise<void>;
}

export function TenantMemberDialog({
  tenant,
  myId,
  dialog,
  member,
  grant,
  form,
  setForm,
  busy,
  sourceOwner,
  transferMembers,
  onClose,
  onSubmit,
}: TenantMemberDialogProps) {
  const t = useTranslation();

  return (
    <Dialog open={dialog !== null} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <Box component="form" onSubmit={onSubmit}>
        <DialogTitle>
          {t(
            dialog === 'member'
              ? 'tenantManagement.members'
              : dialog === 'grant'
                ? 'tenantManagement.tokens'
                : 'tenantManagement.transferOwner',
          )}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {dialog === 'member' && (
              <>
                <TextField
                  autoFocus
                  required
                  type="number"
                  slotProps={{ htmlInput: { min: 1, step: 1 } }}
                  label={t('tenantManagement.userId')}
                  value={form.userId}
                  disabled={busy || member !== null}
                  onChange={(event) =>
                    setForm((value) => ({ ...value, userId: event.target.value }))
                  }
                />
                <TextField
                  select
                  label={t('tenantManagement.role')}
                  value={form.role}
                  disabled={busy}
                  onChange={(event) => {
                    const role = roles.find((value) => value === event.target.value);
                    if (role) setForm((value) => ({ ...value, role }));
                  }}
                >
                  {roles
                    .filter((role) => tenant.memberRole === 'owner' || role !== 'owner')
                    .map((role) => (
                      <MenuItem key={role} value={role}>
                        {t(`tenantManagement.role.${role}`)}
                      </MenuItem>
                    ))}
                </TextField>
              </>
            )}
            {dialog === 'grant' && (
              <TextField
                autoFocus
                required
                type="number"
                slotProps={{ htmlInput: { min: 1, step: 1 } }}
                label={t('tenantManagement.tokenId')}
                value={form.tokenId}
                disabled={busy || grant !== null}
                onChange={(event) =>
                  setForm((value) => ({ ...value, tokenId: event.target.value }))
                }
              />
            )}
            {dialog === 'transfer' ? (
              <>
                <Alert severity="warning">{t('tenantManagement.transferHelp')}</Alert>
                <QueryStatus
                  loading={transferMembers.loading}
                  failed={transferMembers.failed}
                  refresh={transferMembers.refresh}
                />
                <TextField
                  select
                  required
                  label={t('tenantManagement.newOwner')}
                  value={form.toUserId}
                  disabled={busy || !sourceOwner}
                  onChange={(event) =>
                    setForm((value) => ({ ...value, toUserId: event.target.value }))
                  }
                >
                  {transferMembers.data
                    ?.filter((row) => row.userId !== myId && row.isEnabled && row.userIsEnabled)
                    .map((row) => (
                      <MenuItem key={row.id} value={String(row.userId)}>
                        {row.username} (#{row.userId})
                      </MenuItem>
                    ))}
                </TextField>
                {transferMembers.data &&
                  transferMembers.data.filter(
                    (row) => row.userId !== myId && row.isEnabled && row.userIsEnabled,
                  ).length === 0 && (
                    <Alert severity="info">{t('tenantManagement.transferUnavailable')}</Alert>
                  )}
              </>
            ) : (
              <FormControlLabel
                control={
                  <Switch
                    checked={form.isEnabled}
                    disabled={
                      busy ||
                      (dialog === 'grant' &&
                        grant !== null &&
                        grant.creatorId !== myId &&
                        !grant.isEnabled)
                    }
                    onChange={(_, isEnabled) => setForm((value) => ({ ...value, isEnabled }))}
                  />
                }
                label={t('common.isEnabled')}
              />
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            variant="contained"
            loading={busy}
            disabled={dialog === 'transfer' && (!sourceOwner || !form.toUserId)}
          >
            {t('common.save')}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
