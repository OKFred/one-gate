import {
  Box,
  Button,
  Divider,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { Delete as DeleteIcon } from '@mui/icons-material';
import type { Node } from 'reactflow';
import { useTranslation } from '@/hooks/useTranslation';

interface WorkflowNodeConfigPanelProps {
  selectedNode: Node | null;
  onUpdateNodeData: (field: string, val: string) => void;
  onTakeSnapshot: () => void;
  onDeleteSelectedNode: () => void;
}

/** 渲染工作流编辑器右侧选中节点属性与参数配置面板。 */
export function WorkflowNodeConfigPanel({
  selectedNode,
  onUpdateNodeData,
  onTakeSnapshot,
  onDeleteSelectedNode,
}: WorkflowNodeConfigPanelProps) {
  const t = useTranslation();

  return (
    <Box
      sx={{
        width: 320,
        borderLeft: '1px solid #ddd',
        bgcolor: 'background.paper',
        p: 2,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
      }}
    >
      <Box>
        <Typography variant="subtitle2" sx={{ fontWeight: '600' }} gutterBottom>
          {t('workflow.nodeParamConfig')}
        </Typography>
        <Divider sx={{ mb: 2 }} />

        {selectedNode ? (
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              {t('workflow.nodeId', { id: selectedNode.id })}
            </Typography>
            <TextField
              label={t('workflow.nodeName')}
              value={selectedNode.data.label || ''}
              onChange={(e) => onUpdateNodeData('label', e.target.value)}
              onFocus={onTakeSnapshot}
              fullWidth
            />

            {/* 针对 CDP 节点 */}
            {selectedNode.id.includes('cdp') && (
              <>
                <FormControl fullWidth>
                  <InputLabel>{t('workflow.actionType')}</InputLabel>
                  <Select
                    value={selectedNode.data.action || 'navigate'}
                    label={t('workflow.actionType')}
                    onChange={(e) => {
                      onTakeSnapshot();
                      onUpdateNodeData('action', e.target.value);
                    }}
                    onFocus={onTakeSnapshot}
                  >
                    <MenuItem value="navigate">{t('workflow.actionNavigate')}</MenuItem>
                    <MenuItem value="click">{t('workflow.actionClick')}</MenuItem>
                    <MenuItem value="input">{t('workflow.actionInput')}</MenuItem>
                    <MenuItem value="screenshot">{t('workflow.actionScreenshot')}</MenuItem>
                    <MenuItem value="extract">{t('workflow.actionExtractText')}</MenuItem>
                    <MenuItem value="evaluate">{t('workflow.actionEvaluateJs')}</MenuItem>
                  </Select>
                </FormControl>

                {['click', 'input', 'extract'].includes(selectedNode.data.action) && (
                  <TextField
                    label={t('workflow.cssSelector')}
                    value={selectedNode.data.selector || ''}
                    onChange={(e) => onUpdateNodeData('selector', e.target.value)}
                    onFocus={onTakeSnapshot}
                    placeholder="e.g. #username, .btn-submit"
                    fullWidth
                  />
                )}

                {['navigate', 'input'].includes(selectedNode.data.action) && (
                  <TextField
                    label={
                      selectedNode.data.action === 'navigate'
                        ? t('workflow.targetUrl')
                        : t('workflow.inputValue')
                    }
                    value={selectedNode.data.value || ''}
                    onChange={(e) => onUpdateNodeData('value', e.target.value)}
                    onFocus={onTakeSnapshot}
                    placeholder={
                      selectedNode.data.action === 'navigate'
                        ? 'https://google.com'
                        : t('workflow.inputContentPlaceholder')
                    }
                    fullWidth
                  />
                )}

                {selectedNode.data.action === 'evaluate' && (
                  <TextField
                    label={t('workflow.pageScript')}
                    value={selectedNode.data.code || ''}
                    onChange={(e) => onUpdateNodeData('code', e.target.value)}
                    onFocus={onTakeSnapshot}
                    multiline
                    rows={8}
                    fullWidth
                    placeholder={t('workflow.evaluateJsPlaceholder')}
                    slotProps={{
                      htmlInput: { style: { fontFamily: 'monospace', fontSize: '12px' } },
                    }}
                  />
                )}
              </>
            )}

            {/* 针对 Docker 节点 */}
            {selectedNode.id.includes('docker') && (
              <>
                <TextField
                  label={t('workflow.dockerImage')}
                  value={selectedNode.data.image || ''}
                  onChange={(e) => onUpdateNodeData('image', e.target.value)}
                  onFocus={onTakeSnapshot}
                  placeholder="e.g. alpine, node:20"
                  fullWidth
                />
                <TextField
                  label={t('workflow.commandArgs')}
                  value={selectedNode.data.command || ''}
                  onChange={(e) => onUpdateNodeData('command', e.target.value)}
                  onFocus={onTakeSnapshot}
                  placeholder="e.g. echo hello"
                  fullWidth
                />
              </>
            )}
          </Stack>
        ) : (
          <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
            {t('workflow.selectNodeToConfigure')}
          </Typography>
        )}
      </Box>

      {selectedNode && (
        <Box sx={{ mt: 2 }}>
          <Button
            variant="contained"
            color="error"
            fullWidth
            startIcon={<DeleteIcon />}
            onClick={onDeleteSelectedNode}
          >
            {t('workflow.deleteNode')}
          </Button>
        </Box>
      )}
    </Box>
  );
}
