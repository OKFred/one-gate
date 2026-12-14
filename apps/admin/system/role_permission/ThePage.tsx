import { useState, useEffect, useRef } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import { useSearchParams } from 'react-router-dom';
import { PageLayout } from '@/components/Responsive/index';
import { showSnackbar } from '@/components/Notification';
import { useTranslation } from '@/hooks/useTranslation';
import * as RoleAPI from '@/api/admin/system/role';
import * as RolePermissionAPI from '@/api/admin/system/role_permission';
import * as PermissionAPI from '@/api/admin/system/permission';
import type { ListAllRoleRes } from '@/api/admin/system/type';
import { captureRequestAuthSession, isCurrentAuthSession } from '@/utils/auth';
import TheTree from './TheTree';
import { changes, toggle } from './selection';
import { loadSelection, savePermissions, type Selection } from './service';

export default function ThePage() {
  const [params] = useSearchParams();
  const initialRole = Number(params.get('roleId')) || null;
  return <RolePermissions key={initialRole} initialRole={initialRole} />;
}

function RolePermissions({ initialRole }: { initialRole: number | null }) {
  const t = useTranslation();
  const [roles, setRoles] = useState<ListAllRoleRes>([]);
  const [roleId, setRoleId] = useState(initialRole);
  const [selection, setSelection] = useState<Selection>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reload, setReload] = useState<{ pending?: ReturnType<typeof changes> }>({});
  const submitting = useRef(false);

  useEffect(() => {
    void RoleAPI.listAllFn({ data: {} })
      .then(({ data }) => setRoles(data.data ?? []))
      .catch(() => {}); // 请求层已提示
    return () => {
      submitting.current = false;
    };
  }, []);

  useEffect(() => {
    if (!roleId) return;
    let active = true;
    void loadSelection(
      PermissionAPI.listAllFn({ data: {}, errorPresentation: 'local' }).then(({ data }) => data),
      RolePermissionAPI.getPermissionsByRoleFn({
        data: { roleId },
        errorPresentation: 'local',
      }).then(({ data }) => data),
      reload.pending,
    )
      .then((snapshot) => {
        if (active) setSelection(snapshot);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [roleId, reload]);

  const diff = selection && changes(selection.initial, selection.selected);
  const dirty = diff && (diff.added.length > 0 || diff.removed.length > 0);

  async function save() {
    setConfirmOpen(false);
    if (!roleId || !diff || !dirty || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    const session = captureRequestAuthSession();
    try {
      const pending = await savePermissions(roleId, diff, {
        add: async (data) => (await RolePermissionAPI.batchAddFn({ data })).data,
        remove: async (data) => (await RolePermissionAPI.batchDeleteFn({ data })).data,
      });
      if (!submitting.current || !isCurrentAuthSession(session)) return;
      if (!pending) showSnackbar({ message: t('dialog.operationSuccess'), type: 'success' });
      setSelection(undefined);
      setReload({ pending });
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <PageLayout
      title={t('rolePermission.title')}
      actions={
        <Button
          variant="contained"
          startIcon={<SaveIcon />}
          onClick={() => setConfirmOpen(true)}
          disabled={saving || !dirty}
          size="small"
        >
          {saving ? t('common.saving') : t('dialog.save')}
        </Button>
      }
    >
      <Box sx={{ px: 2, pt: 2, pb: 1 }}>
        <TextField
          fullWidth
          select
          size="small"
          disabled={saving}
          label={t('rolePermission.selectRole')}
          value={roleId ?? ''}
          onChange={({ target }) => {
            const next = Number(target.value) || initialRole;
            if (next === roleId) return;
            setRoleId(next);
            setSelection(undefined);
            setLoadFailed(false);
            setReload({});
          }}
        >
          <MenuItem value="">
            <em>{t('form.select')}</em>
          </MenuItem>
          {roles.map((role) => (
            <MenuItem key={role.id} value={role.id}>
              {role.name}
            </MenuItem>
          ))}
        </TextField>
      </Box>
      {selection && reload.pending && (
        <Alert severity="warning" sx={{ mx: 2 }}>
          {t('rolePermission.reconciled')}
        </Alert>
      )}
      {!roleId ? (
        <Typography color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>
          {t('system.rolePermission.tree.selectRole')}
        </Typography>
      ) : loadFailed ? (
        <Alert
          severity="error"
          sx={{ m: 2 }}
          action={
            <Button
              color="inherit"
              onClick={() => {
                setLoadFailed(false);
                setReload({ ...reload });
              }}
            >
              {t('common.refresh')}
            </Button>
          }
        >
          {t('rolePermission.reloadFailed')}
        </Alert>
      ) : selection ? (
        <TheTree
          {...selection}
          onToggle={(ids) => {
            if (!saving)
              setSelection((prev) => prev && { ...prev, selected: toggle(prev.selected, ids) });
          }}
        />
      ) : (
        <Box sx={{ display: 'flex', justifyContent: 'center', p: 4, gap: 1 }}>
          <CircularProgress size={20} />
          <Typography variant="body2">{t('common.loading')}</Typography>
        </Box>
      )}
      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)}>
        <DialogTitle>{t('dialog.confirm')}</DialogTitle>
        <DialogContent>{t('dialog.confirmContent')}</DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)}>{t('dialog.cancel')}</Button>
          <Button onClick={save} variant="contained" autoFocus>
            {t('dialog.confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </PageLayout>
  );
}
