import { useState, type ReactNode } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Tooltip,
} from '@mui/material';
import { ContentCopy as CopyIcon } from '@mui/icons-material';
import dayjs from 'dayjs';
import { adminSystemApiTokenContract } from '@hodor/contracts/resources';
import { ContractCrudPage, type CrudExtensions } from '@/components/Crud/contract';
import { showSnackbar } from '@/components/Notification';
import { useTranslation } from '@/hooks/useTranslation';
import type { ListApiTokenRes } from '@/api/admin/system/type';
import { createdToken, effectiveStatus, formatPermissions } from './token';

type ApiTokenRecord = NonNullable<ListApiTokenRes['list']>[number] & Record<string, unknown>;

function statusChip(row: ApiTokenRecord, outlined = false) {
  const label = effectiveStatus(row, Date.now());
  const color = label === 'Revoked' ? 'error' : label === 'Active' ? 'success' : 'warning';
  return (
    <Chip label={label} color={color} size="small" variant={outlined ? 'outlined' : 'filled'} />
  );
}

export default function ThePage() {
  const t = useTranslation();
  const [rawToken, setRawToken] = useState('');

  const handleCloseTokenDialog = () => {
    setRawToken('');
  };

  const handleCopyToken = async () => {
    try {
      await navigator.clipboard.writeText(rawToken);
      showSnackbar({ message: t('apiToken.copied'), type: 'success' });
    } catch {
      // Clipboard API unavailable
    }
  };

  const extensions: CrudExtensions<ApiTokenRecord> = {
    customCells: {
      permissions: (row): ReactNode => {
        const { summary, full } = formatPermissions(row.permissions);
        return (
          <Tooltip title={<pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{full}</pre>} arrow>
            <span>{summary}</span>
          </Tooltip>
        );
      },
      status: (row) => statusChip(row, true),
    },
    customCardFields: (translate) => [
      { type: 'title', render: (row) => row.name },
      {
        type: 'subtitle',
        label: translate('apiToken.tokenPrefix'),
        render: (row) => `${row.tokenPrefix}••••`,
      },
      {
        type: 'content',
        label: translate('apiToken.permissions'),
        render: (row) => formatPermissions(row.permissions).summary,
      },
      {
        type: 'content',
        label: translate('apiToken.lastUsed'),
        render: (row) =>
          row.lastUsedTimeUtc ? dayjs(row.lastUsedTimeUtc).format('YYYY-MM-DD HH:mm') : '--',
      },
      {
        type: 'content',
        label: translate('apiToken.expireTime'),
        render: (row) =>
          row.expireTimeUtc
            ? dayjs(row.expireTimeUtc).format('YYYY-MM-DD HH:mm')
            : translate('apiToken.never'),
      },
      {
        type: 'tags',
        render: (row) => statusChip(row),
      },
    ],
    afterAdd: (response) => setRawToken(createdToken(response)),
    dialogs: () => (
      <Dialog open={Boolean(rawToken)} onClose={handleCloseTokenDialog} maxWidth="sm" fullWidth>
        <DialogTitle>{t('apiToken.tokenCreated')}</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 2 }}>
            {t('apiToken.tokenOnceWarning')}
          </Alert>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 1,
              p: 1.5,
              borderRadius: 1,
              bgcolor: 'action.hover',
              fontFamily: 'monospace',
              wordBreak: 'break-all',
            }}
          >
            <Box component="span" sx={{ fontSize: '0.875rem' }}>
              {rawToken}
            </Box>
            <IconButton
              size="small"
              onClick={() => void handleCopyToken()}
              aria-label={t('apiToken.copied')}
            >
              <CopyIcon fontSize="small" />
            </IconButton>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseTokenDialog} variant="contained">
            {t('common.confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    ),
  };

  return <ContractCrudPage contract={adminSystemApiTokenContract} extensions={extensions} />;
}
