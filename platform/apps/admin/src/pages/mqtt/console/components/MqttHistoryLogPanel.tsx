import { useState, useEffect, useCallback } from 'react';
import {
  Box,
  Card,
  CardContent,
  Typography,
  Grid,
  TextField,
  Button,
  MenuItem,
  Chip,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Paper,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  CircularProgress,
  Tooltip,
} from '@mui/material';
import {
  Refresh as RefreshIcon,
  Code as CodeIcon,
  ContentCopy as CopyIcon,
} from '@mui/icons-material';
import dayjs from 'dayjs';
import { useTranslation } from '@/hooks/useTranslation';
import { showSnackbar } from '@/components/Notification';
import * as MqttAPI from '@/api/admin/mqtt';
import type { MqttLogRow } from '../types';

interface MqttHistoryLogPanelProps {
  refreshVersion: number;
}

export function MqttHistoryLogPanel({ refreshVersion }: MqttHistoryLogPanelProps) {
  const t = useTranslation();

  const [logs, setLogs] = useState<MqttLogRow[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [filterTopic, setFilterTopic] = useState('');
  const [filterDirection, setFilterDirection] = useState<'IN' | 'OUT' | ''>('');
  const [selectedPayload, setSelectedPayload] = useState<string | null>(null);

  const fetchLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const res = await MqttAPI.logsFn({
        data: {
          pageNo: 1,
          pageSize: 50,
          topic: filterTopic || undefined,
          direction: (filterDirection as 'IN' | 'OUT') || undefined,
        },
      });
      if (res?.data?.data?.list) {
        setLogs(res.data.data.list as unknown as MqttLogRow[]);
      }
    } catch {
      // 全局拦截器处理错误
    } finally {
      setLoadingLogs(false);
    }
  }, [filterTopic, filterDirection]);

  useEffect(() => {
    void refreshVersion;
    void fetchLogs();
  }, [fetchLogs, refreshVersion]);

  const handleCopyText = (text: string) => {
    navigator.clipboard.writeText(text);
    showSnackbar({ message: t('admin.mqtt.msg.copied'), type: 'info' });
  };

  return (
    <>
      <Card
        elevation={0}
        sx={{
          mt: 3,
          borderRadius: 2,
          border: 1,
          borderColor: 'divider',
          bgcolor: 'background.paper',
        }}
      >
        <CardContent sx={{ p: 3 }}>
          <Box
            sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}
          >
            <Typography variant="h6" sx={{ fontWeight: 'bold' }}>
              {t('admin.mqtt.log.title')}
            </Typography>
            <Button
              size="small"
              startIcon={<RefreshIcon />}
              onClick={fetchLogs}
              disabled={loadingLogs}
            >
              {t('common.refresh')}
            </Button>
          </Box>

          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 6, md: 4 }}>
              <TextField
                size="small"
                fullWidth
                label={t('admin.mqtt.log.filterTopic')}
                value={filterTopic}
                onChange={(e) => setFilterTopic(e.target.value)}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 4 }}>
              <TextField
                select
                size="small"
                fullWidth
                label={t('admin.mqtt.log.colDirection')}
                value={filterDirection}
                onChange={(e) => setFilterDirection(e.target.value as 'IN' | 'OUT' | '')}
              >
                <MenuItem value="">{t('admin.mqtt.log.allDirections')}</MenuItem>
                <MenuItem value="OUT">{t('admin.mqtt.log.directionOut')}</MenuItem>
                <MenuItem value="IN">{t('admin.mqtt.log.directionIn')}</MenuItem>
              </TextField>
            </Grid>
          </Grid>

          <TableContainer
            component={Paper}
            elevation={0}
            sx={{ border: 1, borderColor: 'divider' }}
          >
            <Table size="small">
              <TableHead sx={{ bgcolor: 'action.hover' }}>
                <TableRow>
                  <TableCell width={80}>ID</TableCell>
                  <TableCell width={100}>{t('admin.mqtt.log.colDirection')}</TableCell>
                  <TableCell>{t('admin.mqtt.log.colTopic')}</TableCell>
                  <TableCell width={80}>{t('admin.mqtt.log.colQos')}</TableCell>
                  <TableCell width={180}>{t('admin.mqtt.log.colTime')}</TableCell>
                  <TableCell>{t('admin.mqtt.publish.remark')}</TableCell>
                  <TableCell width={100} align="center">
                    {t('admin.mqtt.log.colPayload')}
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {loadingLogs ? (
                  <TableRow>
                    <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                      <CircularProgress size={24} />
                    </TableCell>
                  </TableRow>
                ) : logs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                      {t('admin.mqtt.log.empty')}
                    </TableCell>
                  </TableRow>
                ) : (
                  logs.map((row) => {
                    const isOut = row.logValue?.direction === 'OUT';
                    return (
                      <TableRow key={row.id} hover>
                        <TableCell>{row.id}</TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            color={isOut ? 'primary' : 'success'}
                            variant="outlined"
                            label={
                              isOut
                                ? t('admin.mqtt.log.directionOut')
                                : t('admin.mqtt.log.directionIn')
                            }
                          />
                        </TableCell>
                        <TableCell sx={{ fontFamily: 'monospace', fontWeight: 'medium' }}>
                          {row.logValue?.topic || '--'}
                        </TableCell>
                        <TableCell>{row.logValue?.qos ?? '--'}</TableCell>
                        <TableCell>
                          {row.createTimeUtc
                            ? dayjs(row.createTimeUtc).format('YYYY-MM-DD HH:mm:ss')
                            : '--'}
                        </TableCell>
                        <TableCell>{row.remark || '--'}</TableCell>
                        <TableCell align="center">
                          <IconButton
                            size="small"
                            onClick={() => {
                              const pStr =
                                typeof row.logValue?.payload === 'object'
                                  ? JSON.stringify(row.logValue.payload, null, 2)
                                  : String(row.logValue?.payload ?? '');
                              setSelectedPayload(pStr);
                            }}
                          >
                            <Tooltip title={t('admin.mqtt.log.viewPayload')}>
                              <CodeIcon fontSize="small" />
                            </Tooltip>
                          </IconButton>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(selectedPayload)}
        onClose={() => setSelectedPayload(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle
          sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
        >
          <Typography variant="h6">{t('admin.mqtt.log.payloadDialogTitle')}</Typography>
          <IconButton
            size="small"
            onClick={() => selectedPayload && handleCopyText(selectedPayload)}
          >
            <CopyIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <Box
            component="pre"
            sx={{
              m: 0,
              p: 2,
              borderRadius: 1,
              bgcolor: 'grey.900',
              color: 'common.white',
              fontFamily: 'monospace',
              fontSize: 13,
              overflowX: 'auto',
            }}
          >
            {selectedPayload}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSelectedPayload(null)} variant="contained">
            {t('common.close')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
