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
  Stack,
  Switch,
  TextField,
} from '@mui/material';
import { useTranslation } from '@/hooks/useTranslation';
import type { TenantAction, TenantFormState } from './types';

interface TenantActionDialogProps {
  action: TenantAction | null;
  form: TenantFormState;
  setForm: Dispatch<SetStateAction<TenantFormState>>;
  busy: boolean;
  onClose: () => void;
  onSubmit: (event: FormEvent) => Promise<void>;
}

export function TenantActionDialog({
  action,
  form,
  setForm,
  busy,
  onClose,
  onSubmit,
}: TenantActionDialogProps) {
  const t = useTranslation();

  return (
    <Dialog open={action !== null} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <Box component="form" onSubmit={onSubmit}>
        <DialogTitle>
          {t(
            action?.kind === 'create'
              ? 'tenantManagement.create'
              : action?.kind === 'recover'
                ? 'tenantManagement.recoverOwner'
                : 'common.edit',
          )}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {action?.kind === 'create' && (
              <TextField
                autoFocus
                label={t('tenantManagement.key')}
                required
                slotProps={{ htmlInput: { pattern: '[a-z0-9][a-z0-9_-]{1,63}', maxLength: 64 } }}
                value={form.key}
                onChange={(event) => setForm((value) => ({ ...value, key: event.target.value }))}
                disabled={busy}
              />
            )}
            {action?.kind !== 'recover' && (
              <TextField
                label={t('column.name')}
                required
                slotProps={{ htmlInput: { maxLength: 200 } }}
                value={form.name}
                onChange={(event) => setForm((value) => ({ ...value, name: event.target.value }))}
                disabled={busy}
              />
            )}
            {action?.kind === 'update' && (
              <FormControlLabel
                control={
                  <Switch
                    checked={form.isEnabled}
                    disabled={busy}
                    onChange={(_, isEnabled) => setForm((value) => ({ ...value, isEnabled }))}
                  />
                }
                label={t('common.isEnabled')}
              />
            )}
            {action?.kind !== 'update' && (
              <TextField
                label={t('tenantManagement.ownerUserId')}
                type="number"
                required
                slotProps={{ htmlInput: { min: 1, step: 1 } }}
                value={form.userId}
                onChange={(event) => setForm((value) => ({ ...value, userId: event.target.value }))}
                disabled={busy}
              />
            )}
            {action?.kind === 'recover' && (
              <>
                <Alert severity="warning">{t('tenantManagement.recoverHelp')}</Alert>
                <TextField
                  label={t('assetManagement.reason')}
                  required
                  multiline
                  minRows={2}
                  value={form.reason}
                  onChange={(event) =>
                    setForm((value) => ({ ...value, reason: event.target.value }))
                  }
                  disabled={busy}
                />
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={busy} variant="contained">
            {t('common.save')}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
