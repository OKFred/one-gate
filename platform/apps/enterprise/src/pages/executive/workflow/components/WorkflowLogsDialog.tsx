import {
  Box,
  Chip,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  List,
  ListItem,
  ListItemText,
  Typography,
} from '@mui/material';
import { Close as CloseIcon } from '@mui/icons-material';
import dayjs from 'dayjs';
import { useTranslation } from '@/hooks/useTranslation';
import type { LogObj, WorkflowLogStep, WorkflowObj } from '../types';

interface WorkflowLogsDialogProps {
  logWorkflow: WorkflowObj | null;
  logsList: LogObj[];
  logsLoading: boolean;
  selectedLog: LogObj | null;
  onSelectLog: (log: LogObj) => void;
  onClose: () => void;
}

/** 渲染单次工作流运行日志列表与步骤追踪弹窗。 */
export function WorkflowLogsDialog({
  logWorkflow,
  logsList,
  logsLoading,
  selectedLog,
  onSelectLog,
  onClose,
}: WorkflowLogsDialogProps) {
  const t = useTranslation();

  return (
    <Dialog open={!!logWorkflow} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>{t('workflow.logTitle', { name: logWorkflow?.name || '' })}</span>
        <IconButton onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {logsLoading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
            <CircularProgress />
          </Box>
        ) : (
          <Grid container spacing={2} sx={{ minHeight: 400 }}>
            {/* 日志历史记录 */}
            <Grid size={4} sx={{ borderRight: '1px solid', borderColor: 'divider', pr: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: '600' }} gutterBottom>
                {t('workflow.runBatchList')}
              </Typography>
              <List>
                {logsList.map((log) => (
                  <ListItem
                    key={log.id}
                    onClick={() => onSelectLog(log)}
                    sx={{
                      borderRadius: 1,
                      mb: 1,
                      cursor: 'pointer',
                      bgcolor: selectedLog?.id === log.id ? 'action.selected' : 'transparent',
                      border: '1px solid',
                      borderColor: selectedLog?.id === log.id ? 'primary.main' : 'transparent',
                    }}
                  >
                    <ListItemText
                      primary={
                        <Box
                          sx={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                          }}
                        >
                          <Typography variant="body2" sx={{ fontWeight: '500' }}>
                            #{log.id}
                          </Typography>
                          <Chip
                            label={
                              log.status === 'success'
                                ? t('workflow.statusSuccess')
                                : log.status === 'running'
                                  ? t('workflow.statusRunning')
                                  : t('workflow.statusFailed')
                            }
                            color={
                              log.status === 'success'
                                ? 'success'
                                : log.status === 'running'
                                  ? 'warning'
                                  : 'error'
                            }
                            size="small"
                          />
                        </Box>
                      }
                      secondary={
                        <>
                          <Typography
                            variant="caption"
                            component="span"
                            sx={{ display: 'block' }}
                            color="text.secondary"
                          >
                            {t('workflow.time', {
                              time: dayjs(log.startTimeUtc).format('MM-DD HH:mm:ss'),
                            })}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {t('workflow.triggerType', {
                              type:
                                log.triggerType === 'manual'
                                  ? t('workflow.triggerManual')
                                  : t('workflow.triggerCron'),
                            })}
                          </Typography>
                        </>
                      }
                    />
                  </ListItem>
                ))}
                {logsList.length === 0 && (
                  <Typography color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>
                    {t('workflow.noLogs')}
                  </Typography>
                )}
              </List>
            </Grid>
            {/* 单批次步骤日志详情 */}
            <Grid size={8} sx={{ pl: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: '600' }} gutterBottom>
                {t('workflow.stepExecutionTrack')}
              </Typography>
              {selectedLog ? (
                <Box
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    maxHeight: 400,
                    overflowY: 'auto',
                  }}
                >
                  {(() => {
                    try {
                      const steps = JSON.parse(selectedLog.logs || '[]') as WorkflowLogStep[];
                      return steps.map((step, idx) => (
                        <Box
                          key={idx}
                          sx={{
                            p: 1.5,
                            border: '1px solid',
                            borderColor: 'divider',
                            borderRadius: '6px',
                            bgcolor: 'background.default',
                          }}
                        >
                          <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
                            <Typography variant="subtitle2" sx={{ fontWeight: '600' }}>
                              {step.nodeName || t('workflow.systemNode')} ({step.type})
                            </Typography>
                            <Chip
                              label={
                                step.status === 'success'
                                  ? t('workflow.stepRan')
                                  : t('workflow.stepFailed')
                              }
                              color={step.status === 'success' ? 'success' : 'error'}
                              size="small"
                            />
                          </Box>
                          <Typography
                            variant="body2"
                            color="text.secondary"
                            sx={{ whiteSpace: 'pre-wrap', mb: 1 }}
                          >
                            {step.message}
                          </Typography>
                          {step.result !== undefined && (
                            <Box
                              sx={{
                                mt: 1.5,
                                bgcolor: 'action.hover',
                                p: 1.2,
                                borderRadius: '6px',
                                border: '1px solid',
                                borderColor: 'divider',
                              }}
                            >
                              <Typography
                                variant="caption"
                                component="div"
                                sx={{ fontWeight: '600', mb: 0.5, color: 'text.secondary' }}
                              >
                                {t('workflow.executionResult')}
                              </Typography>
                              <Box
                                component="pre"
                                sx={{
                                  m: 0,
                                  fontSize: '12px',
                                  fontFamily: 'Consolas, Monaco, monospace',
                                  overflowX: 'auto',
                                  color: 'primary.dark',
                                  whiteSpace: 'pre-wrap',
                                  wordBreak: 'break-all',
                                }}
                              >
                                {typeof step.result === 'object'
                                  ? JSON.stringify(step.result, null, 2)
                                  : String(step.result)}
                              </Box>
                            </Box>
                          )}
                          {step.screenshot && (
                            <Box sx={{ mt: 1 }}>
                              <Typography
                                variant="caption"
                                component="span"
                                sx={{ display: 'block', fontWeight: '600' }}
                                gutterBottom
                              >
                                {t('workflow.browserScreenshot')}
                              </Typography>
                              <img
                                src={`data:image/png;base64,${step.screenshot}`}
                                alt="browser screenshot"
                                style={{
                                  maxWidth: '100%',
                                  maxHeight: 200,
                                  borderRadius: '4px',
                                }}
                              />
                            </Box>
                          )}
                        </Box>
                      ));
                    } catch {
                      return (
                        <Typography color="error">{t('workflow.parseLogsFailed')}</Typography>
                      );
                    }
                  })()}
                </Box>
              ) : (
                <Typography color="text.secondary" sx={{ textAlign: 'center', py: 8 }}>
                  {t('workflow.selectLogToViewSteps')}
                </Typography>
              )}
            </Grid>
          </Grid>
        )}
      </DialogContent>
    </Dialog>
  );
}
