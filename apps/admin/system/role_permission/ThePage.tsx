import { useState, useEffect } from 'react';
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
import type { ListAllRoleRes, ListAllPermissionRes } from '@/api/admin/system/type';
import TheTree from './TheTree';
import { changes, toggle } from './selection';

interface Selection {
  permissions: ListAllPermissionRes;
  initial: Set<number>;
  selected: Set<number>;
}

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
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    void RoleAPI.listAllFn({ data: {} })
      .then(({ data }) => setRoles(data.data ?? []))
      .catch(() => {}); // 请求层已提示
  }, []);

  useEffect(() => {
    if (!roleId) return;
    let active = true;
    void Promise.all([
      PermissionAPI.listAllFn({ data: {} }),
      RolePermissionAPI.getPermissionsByRoleFn({ data: { roleId } }),
    ])
      .then(([all, assigned]) => {
        if (!active) return;
        const initial = new Set((assigned.data.data ?? []).map((item) => item.id));
        setSelection({ permissions: all.data.data ?? [], initial, selected: initial });
      })
      .catch((err: unknown) => {
        if (active) setError(String(err));
      });
    return () => {
      active = false;
    };
  }, [roleId, revision]);

  const diff = selection && changes(selection.initial, selection.selected);
  const dirty = diff && (diff.added.length > 0 || diff.removed.length > 0);
  async function save() {
    setConfirmOpen(false);
    if (!roleId || !diff || !dirty || saving) return;
    setSaving(true);
    try {
      const { added, removed } = diff;
      await Promise.all([
        added.length && RolePermissionAPI.batchAddFn({ data: { roleId, permissionIds: added } }),
        removed.length &&
          RolePermissionAPI.batchDeleteFn({ data: { roleId, permissionIds: removed } }),
      ]);
      showSnackbar({ message: t('dialog.operationSuccess'), type: 'success' });
      setSelection(undefined);
      setRevision((value) => value + 1);
    } catch {
      // 保留待保存的选择，请求层已提示。
    } finally {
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
            setError('');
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
      {!roleId ? (
        <Typography color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>
          {t('system.rolePermission.tree.selectRole')}
        </Typography>
      ) : error ? (
        <Alert severity="error" sx={{ m: 2 }}>
          {error}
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
