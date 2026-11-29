import React from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  Grid,
  IconButton,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  Add as AddIcon,
  Delete as DeleteIcon,
  Edit as EditIcon,
  History as LogIcon,
  PlayArrow as RunIcon,
} from '@mui/icons-material';
import dayjs from 'dayjs';
import { PageLayout } from '@/components/Responsive/index';
import { useTranslation } from '@/hooks/useTranslation';
import type { WorkflowObj } from '../types';

interface WorkflowListViewProps {
  workflows: WorkflowObj[];
  loading: boolean;
  openAddDialog: boolean;
  newWorkflowName: string;
  newWorkflowDesc: string;
  deleteTargetId: number | null;
  onOpenAddDialog: () => void;
  onCloseAddDialog: () => void;
  onChangeWorkflowName: (value: string) => void;
  onChangeWorkflowDesc: (value: string) => void;
  onCreateWorkflow: () => void;
  onEnterEditor: (wf: WorkflowObj) => void;
  onRunWorkflow: (id: number) => void;
  onOpenLogs: (wf: WorkflowObj) => void;
  onRequestDeleteWorkflow: (id: number) => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  logsDialog?: React.ReactNode;
}

/** 渲染工作流卡片列表页、新建工作流弹窗与删除确认弹窗。 */
export function WorkflowListView({
  workflows,
  loading,
  openAddDialog,
  newWorkflowName,
  newWorkflowDesc,
  deleteTargetId,
  onOpenAddDialog,
  onCloseAddDialog,
  onChangeWorkflowName,
  onChangeWorkflowDesc,
  onCreateWorkflow,
  onEnterEditor,
  onRunWorkflow,
  onOpenLogs,
  onRequestDeleteWorkflow,
  onCancelDelete,
  onConfirmDelete,
  logsDialog,
}: WorkflowListViewProps) {
  const t = useTranslation();

  return (
    <PageLayout
      actions={
        <Button variant="contained" startIcon={<AddIcon />} onClick={onOpenAddDialog}>
          {t('workflow.newWorkflow')}
        </Button>
      }
    >
      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
          <CircularProgress />
        </Box>
      ) : (
        <Grid container spacing={3}>
          {workflows.map((wf) => (
            <Grid size={{ xs: 12, sm: 6, md: 4 }} key={wf.id}>
              <Card sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                <CardContent sx={{ flexGrow: 1 }}>
                  <Typography variant="h6" gutterBottom sx={{ fontWeight: '600' }}>
                    {wf.name}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ minHeight: 40, mb: 2 }}>
                    {wf.description || t('workflow.noDescription')}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t('workflow.createTime')}:{' '}
                    {dayjs(wf.createTimeUtc).format('YYYY-MM-DD HH:mm:ss')}
                  </Typography>
                </CardContent>
                <Divider />
                <Box sx={{ display: 'flex', justifyContent: 'space-between', px: 2, py: 1 }}>
                  <Tooltip title={t('workflow.editFlow')}>
                    <IconButton color="primary" onClick={() => onEnterEditor(wf)}>
                      <EditIcon />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={t('workflow.runOnce')}>
                    <IconButton color="success" onClick={() => onRunWorkflow(wf.id)}>
                      <RunIcon />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={t('workflow.viewHistory')}>
                    <IconButton color="info" onClick={() => onOpenLogs(wf)}>
                      <LogIcon />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={t('workflow.deleteWorkflow')}>
                    <IconButton color="error" onClick={() => onRequestDeleteWorkflow(wf.id)}>
                      <DeleteIcon />
                    </IconButton>
                  </Tooltip>
                </Box>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}

      {/* 新建工作流 Dialog */}
      <Dialog open={openAddDialog} onClose={onCloseAddDialog} fullWidth maxWidth="sm">
        <DialogTitle>{t('workflow.newWorkflow')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label={t('workflow.workflowName')}
              value={newWorkflowName}
              onChange={(e) => onChangeWorkflowName(e.target.value)}
              fullWidth
              required
            />
            <TextField
              label={t('workflow.description')}
              value={newWorkflowDesc}
              onChange={(e) => onChangeWorkflowDesc(e.target.value)}
              fullWidth
              multiline
              rows={3}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onCloseAddDialog}>{t('workflow.cancel')}</Button>
          <Button onClick={onCreateWorkflow} variant="contained">
            {t('workflow.confirmCreate')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* 删除工作流确认 Dialog */}
      <Dialog open={deleteTargetId !== null} onClose={onCancelDelete} maxWidth="xs" fullWidth>
        <DialogTitle>{t('workflow.deleteWorkflow')}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('workflow.deleteConfirmText')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={onCancelDelete}>{t('workflow.cancel')}</Button>
          <Button onClick={onConfirmDelete} color="error" variant="contained" autoFocus>
            {t('workflow.confirmDelete')}
          </Button>
        </DialogActions>
      </Dialog>

      {logsDialog}
    </PageLayout>
  );
}
