import { useEffect, useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
} from '@mui/material';
import { Close } from '@mui/icons-material';
import { showSnackbar } from '@/components/Notification';
import { useResponsive } from '@/hooks/useResponsive';
import { useTranslation } from '@/hooks/useTranslation';
import { parentOptions, type TreeRecord } from './tree';

interface Fields extends TreeRecord {
  remark?: string | null;
}

export interface EditorProps<T extends Fields> {
  item?: T;
  parentId: number | null;
  onClose: () => void;
  onSaved: () => void;
}

interface Values {
  name: string;
  parentId: number | null;
  isEnabled: boolean;
  remark: string | null;
}

interface Props extends EditorProps<Fields> {
  nameLabel: string;
  parentLabel: string;
  rootLabel: string;
  parentName: (name: string, depth: number) => string;
  loadParents: () => Promise<TreeRecord[]>;
  save: (values: Values) => Promise<unknown>;
  missingName?: string;
  autoFocus?: boolean;
  beforeParent?: ReactNode;
  afterParent?: ReactNode;
}

export default function TheForm({
  item,
  parentId,
  onClose,
  onSaved,
  nameLabel,
  parentLabel,
  rootLabel,
  parentName,
  loadParents,
  save,
  missingName,
  autoFocus,
  beforeParent,
  afterParent,
}: Props) {
  const t = useTranslation();
  const { isMobile } = useResponsive();
  const [values, setValues] = useState<Values>({
    name: item?.name ?? '',
    isEnabled: item?.isEnabled ?? true,
    remark: item?.remark || null,
    parentId,
  });
  const [parents, setParents] = useState<ReturnType<typeof parentOptions>>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void loadParents()
      .then((items) => {
        if (active) setParents(parentOptions(items, item?.id));
      })
      .catch(() => {}); // 请求层已提示
    return () => {
      active = false;
    };
  }, [item, loadParents]);

  async function submit() {
    if (saving) return;
    if (missingName && !values.name.trim()) {
      setError(missingName);
      return;
    }
    setSaving(true);
    try {
      await save(values);
      showSnackbar({ message: t('dialog.operationSuccess'), type: 'success' });
      onSaved();
      onClose();
    } catch {
      setSaving(false); // 失败时保留输入，错误由请求层展示
    }
  }

  const button = {
    disabled: saving,
    fullWidth: isMobile,
    size: isMobile ? 'large' : 'medium',
  } as const;
  return (
    <Dialog
      open
      onClose={saving ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      fullScreen={isMobile}
    >
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        {item ? t('dialog.edit') : t('dialog.add')}
        {isMobile && (
          <IconButton
            edge="end"
            color="inherit"
            aria-label={t('dialog.cancel')}
            onClick={onClose}
            disabled={saving}
          >
            <Close />
          </IconButton>
        )}
      </DialogTitle>
      <DialogContent>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            label={nameLabel}
            value={values.name}
            onChange={({ target }) => setValues({ ...values, name: target.value })}
            autoFocus={autoFocus}
            fullWidth
            required
          />
          {beforeParent}
          <TextField
            select
            fullWidth
            label={parentLabel}
            value={values.parentId ?? ''}
            onChange={({ target }) =>
              setValues({
                ...values,
                parentId: target.value === '' ? null : Number(target.value),
              })
            }
          >
            <MenuItem value="">
              <em>{rootLabel}</em>
            </MenuItem>
            {parents.map(({ id, name, depth }) => (
              <MenuItem key={id} value={id}>
                {parentName(name, depth)}
              </MenuItem>
            ))}
          </TextField>
          {afterParent}
          <FormControlLabel
            control={
              <Switch
                checked={values.isEnabled}
                onChange={({ target }) => setValues({ ...values, isEnabled: target.checked })}
              />
            }
            label={t('status.enabled')}
          />
          <TextField
            label={t('column.remark')}
            value={values.remark ?? ''}
            onChange={({ target }) => setValues({ ...values, remark: target.value || null })}
            fullWidth
            multiline
            rows={2}
            slotProps={{ htmlInput: { maxLength: 500 } }}
            helperText={`${values.remark?.length ?? 0}/500`}
          />
        </Stack>
      </DialogContent>
      <DialogActions
        sx={{
          px: isMobile ? 2 : 3,
          py: 2,
          flexDirection: isMobile ? 'column-reverse' : 'row',
          gap: isMobile ? 1 : 0,
        }}
      >
        <Button {...button} onClick={onClose} variant="outlined">
          {t('dialog.cancel')}
        </Button>
        <Button {...button} onClick={submit} variant="contained">
          {t('dialog.save')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
