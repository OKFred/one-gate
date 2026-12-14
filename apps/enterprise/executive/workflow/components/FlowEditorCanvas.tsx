import React, { useCallback } from 'react';
import { Box, Button, Stack, Tooltip, Typography, useTheme } from '@mui/material';
import {
  Close as CloseIcon,
  Fullscreen as FullscreenIcon,
  FullscreenExit as FullscreenExitIcon,
  Redo as RedoIcon,
  Save as SaveIcon,
  Undo as UndoIcon,
} from '@mui/icons-material';
import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type OnEdgesChange,
  type OnNodesChange,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { useTranslation } from '@/hooks/useTranslation';
import type { FlowHistorySnapshot, WorkflowNodeKind, WorkflowObj } from '../types';

export interface FlowEditorCanvasProps {
  nodes: Node[];
  edges: Edge[];
  editingWorkflow: WorkflowObj;
  isFullscreen: boolean;
  past: FlowHistorySnapshot[];
  future: FlowHistorySnapshot[];
  onNodesChange: OnNodesChange;
  onEdgesChange: OnEdgesChange;
  onConnect: (params: Connection) => void;
  onNodeClick: (_: React.MouseEvent, node: Node) => void;
  onNodeDragStop: () => void;
  onNodesDelete: () => void;
  onEdgesDelete: () => void;
  onAddNode: (type: WorkflowNodeKind, position: { x: number; y: number }) => void;
  onSaveFlow: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleFullscreen: () => void;
  onExitEditor: () => void;
}

/** 画布内部交互视图，必须在 ReactFlowProvider 上下文中渲染以使用 useReactFlow。 */
function FlowEditorInner({
  nodes,
  edges,
  editingWorkflow,
  isFullscreen,
  past,
  future,
  onNodesChange,
  onEdgesChange,
  onConnect,
  onNodeClick,
  onNodeDragStop,
  onNodesDelete,
  onEdgesDelete,
  onAddNode,
  onSaveFlow,
  onUndo,
  onRedo,
  onToggleFullscreen,
  onExitEditor,
}: FlowEditorCanvasProps) {
  const { screenToFlowPosition } = useReactFlow();
  const t = useTranslation();
  const theme = useTheme();

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const type = event.dataTransfer.getData('application/reactflow') as WorkflowNodeKind;
      if (!type) return;
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      onAddNode(type, position);
    },
    [screenToFlowPosition, onAddNode],
  );

  const dragItemStyle = (color: string): React.CSSProperties => ({
    cursor: 'grab',
    padding: '4px 14px',
    borderRadius: '6px',
    fontSize: '13px',
    fontWeight: 600,
    color: '#fff',
    backgroundColor: color,
    userSelect: 'none',
    display: 'inline-block',
    boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
  });

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      onNodeClick={onNodeClick}
      onNodeDragStop={onNodeDragStop}
      onNodesDelete={onNodesDelete}
      onEdgesDelete={onEdgesDelete}
      onDrop={onDrop}
      onDragOver={onDragOver}
      fitView
    >
      <Background />
      <Controls />
      <MiniMap />

      {/* 右上角工具栏 */}
      <Panel
        position="top-right"
        style={{
          backgroundColor: theme.palette.background.paper,
          padding: '8px',
          borderRadius: '4px',
          display: 'flex',
          gap: '8px',
          zIndex: 10,
        }}
      >
        <Button variant="outlined" startIcon={<SaveIcon />} onClick={onSaveFlow}>
          {t('workflow.save')}
        </Button>
        <Tooltip title={t('workflow.undoTooltip')}>
          <span>
            <Button
              variant="outlined"
              startIcon={<UndoIcon />}
              onClick={onUndo}
              disabled={past.length === 0}
            >
              {t('workflow.undo')}
            </Button>
          </span>
        </Tooltip>
        <Tooltip title={t('workflow.redoTooltip')}>
          <span>
            <Button
              variant="outlined"
              startIcon={<RedoIcon />}
              onClick={onRedo}
              disabled={future.length === 0}
            >
              {t('workflow.redo')}
            </Button>
          </span>
        </Tooltip>
        <Button
          variant="outlined"
          startIcon={isFullscreen ? <FullscreenExitIcon /> : <FullscreenIcon />}
          onClick={onToggleFullscreen}
        >
          {isFullscreen ? t('workflow.exitFullscreen') : t('workflow.fullscreen')}
        </Button>
        <Button variant="contained" color="error" startIcon={<CloseIcon />} onClick={onExitEditor}>
          {t('workflow.exitEditor')}
        </Button>
      </Panel>

      {/* 左上角拖拽节点栏 */}
      <Panel
        position="top-left"
        style={{
          backgroundColor: theme.palette.background.paper,
          padding: '12px',
          borderRadius: '4px',
          zIndex: 10,
        }}
      >
        <Typography variant="subtitle2" sx={{ fontWeight: '600' }} gutterBottom>
          {t('workflow.dragPanelTitle', { name: editingWorkflow.name })}
        </Typography>
        <Stack spacing={1} direction="row">
          <div
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData('application/reactflow', 'cdp');
              e.dataTransfer.effectAllowed = 'move';
            }}
            style={dragItemStyle('#2e7d32')}
          >
            ⣿ CDP
          </div>
          <div
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData('application/reactflow', 'docker');
              e.dataTransfer.effectAllowed = 'move';
            }}
            style={dragItemStyle('#0288d1')}
          >
            ⣿ Docker
          </div>
        </Stack>
      </Panel>
    </ReactFlow>
  );
}

/** 工作流画布主区域容器，内置 ReactFlowProvider。 */
export function FlowEditorCanvas(props: FlowEditorCanvasProps) {
  return (
    <Box sx={{ flexGrow: 1, height: '100%' }}>
      <ReactFlowProvider>
        <FlowEditorInner {...props} />
      </ReactFlowProvider>
    </Box>
  );
}
