import React, { useCallback, useEffect, useState } from 'react';
import { Box } from '@mui/material';
import { addEdge, useEdgesState, useNodesState, type Connection, type Node } from 'reactflow';

import * as WorkflowAPI from '@/api/enterprise/executive/workflow';
import { showSnackbar } from '@/components/Notification';
import { useTranslation } from '@/hooks/useTranslation';

import { FlowEditorCanvas } from './components/FlowEditorCanvas';
import { WorkflowListView } from './components/WorkflowListView';
import { WorkflowLogsDialog } from './components/WorkflowLogsDialog';
import { WorkflowNodeConfigPanel } from './components/WorkflowNodeConfigPanel';
import { useWorkflowHistory } from './hooks/useWorkflowHistory';
import type { LogObj, WorkflowNodeKind, WorkflowObj } from './types';

export default function WorkflowManagement() {
  const t = useTranslation();
  // 列表与弹窗状态
  const [workflows, setWorkflows] = useState<WorkflowObj[]>([]);
  const [loading, setLoading] = useState(false);
  const [openAddDialog, setOpenAddDialog] = useState(false);
  const [newWorkflowName, setNewWorkflowName] = useState('');
  const [newWorkflowDesc, setNewWorkflowDesc] = useState('');
  const [deleteTargetId, setDeleteTargetId] = useState<number | null>(null);

  // 编辑器画布状态
  const [editingWorkflow, setEditingWorkflow] = useState<WorkflowObj | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [selectedNode, setSelectedNode] = useState<Node | null>(null);

  // 撤销/重做历史管理
  const { past, future, takeSnapshot, undo, redo, resetHistory } = useWorkflowHistory({
    nodes,
    edges,
    setNodes,
    setEdges,
    isEditorActive: Boolean(editingWorkflow),
  });

  // 日志查看状态
  const [logWorkflow, setLogWorkflow] = useState<WorkflowObj | null>(null);
  const [logsList, setLogsList] = useState<LogObj[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [selectedLog, setSelectedLog] = useState<LogObj | null>(null);

  // 1. 获取工作流列表
  const fetchWorkflows = useCallback(async () => {
    setLoading(true);
    try {
      const res = await WorkflowAPI.listFn({ data: { pageNo: 1, pageSize: 100 } });
      setWorkflows(res.data.data.list as WorkflowObj[]);
    } catch {
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchWorkflows();
  }, [fetchWorkflows]);

  // 2. 新建工作流
  const handleCreateWorkflow = async () => {
    if (!newWorkflowName.trim()) {
      showSnackbar({ message: t('workflow.inputNameRequired'), type: 'warning' });
      return;
    }

    try {
      const initialFlow = {
        nodes: [
          {
            id: 'node-start',
            type: 'input',
            data: { label: t('workflow.startNodeLabel') },
            position: { x: 250, y: 50 },
            style: { background: '#1976d2', color: '#fff', borderRadius: '8px' },
          },
        ],
        edges: [],
      };

      await WorkflowAPI.addFn({
        data: {
          name: newWorkflowName,
          description: newWorkflowDesc,
          flowData: JSON.stringify(initialFlow),
          isEnabled: true,
        },
      });

      showSnackbar({ message: t('workflow.createSuccess'), type: 'success' });
      setOpenAddDialog(false);
      setNewWorkflowName('');
      setNewWorkflowDesc('');
      fetchWorkflows();
    } catch {}
  };

  // 3. 进入编辑器
  const handleEnterEditor = (wf: WorkflowObj) => {
    setEditingWorkflow(wf);
    try {
      const flow = JSON.parse(wf.flowData);
      setNodes(flow.nodes || []);
      setEdges(flow.edges || []);
    } catch {
      setNodes([]);
      setEdges([]);
    }
    setSelectedNode(null);
    resetHistory();
  };

  // 4. 保存工作流图数据
  const handleSaveFlow = async () => {
    if (!editingWorkflow) return;
    try {
      const flowDataStr = JSON.stringify({ nodes, edges });
      await WorkflowAPI.updateFn({
        data: {
          id: editingWorkflow.id,
          name: editingWorkflow.name,
          description: editingWorkflow.description,
          isEnabled: editingWorkflow.isEnabled,
          flowData: flowDataStr,
        },
      });
      showSnackbar({ message: t('workflow.saveSuccess'), type: 'success' });

      setWorkflows((prev) =>
        prev.map((w) => (w.id === editingWorkflow.id ? { ...w, flowData: flowDataStr } : w)),
      );
    } catch {}
  };

  // 5. 退出编辑器
  const handleExitEditor = () => {
    setEditingWorkflow(null);
    setIsFullscreen(false);
  };

  // 6. 执行工作流测试
  const handleRunWorkflow = async (id: number) => {
    try {
      await WorkflowAPI.runFn({ data: { id } });
      showSnackbar({ message: t('workflow.runSuccess'), type: 'success' });
    } catch {}
  };

  // 7. 删除工作流
  const handleDeleteWorkflow = (id: number) => {
    setDeleteTargetId(id);
  };

  const handleConfirmDelete = async () => {
    if (deleteTargetId === null) return;
    try {
      await WorkflowAPI.deleteFn({ data: { id: deleteTargetId } });
      showSnackbar({ message: t('workflow.deleteSuccess'), type: 'success' });
      fetchWorkflows();
    } catch {
    } finally {
      setDeleteTargetId(null);
    }
  };

  // 8. 查看执行日志
  const handleOpenLogs = async (wf: WorkflowObj) => {
    setLogWorkflow(wf);
    setLogsLoading(true);
    setSelectedLog(null);
    try {
      const res = await WorkflowAPI.listLogsFn({
        data: { pageNo: 1, pageSize: 20, workflowId: wf.id },
      });
      setLogsList(res.data.data.list as LogObj[]);
    } catch {
    } finally {
      setLogsLoading(false);
    }
  };

  // 9. 连线与画布快照回调
  const onConnect = useCallback(
    (params: Connection) => {
      takeSnapshot();
      setEdges((eds) => addEdge(params, eds));
    },
    [setEdges, takeSnapshot],
  );

  const onNodeClick = (_: React.MouseEvent, node: Node) => {
    setSelectedNode(node);
  };

  const onNodeDragStop = useCallback(() => {
    takeSnapshot();
  }, [takeSnapshot]);

  const onNodesDelete = useCallback(() => {
    takeSnapshot();
  }, [takeSnapshot]);

  const onEdgesDelete = useCallback(() => {
    takeSnapshot();
  }, [takeSnapshot]);

  // 10. 在画布中添加新节点（position 由拖拽落点决定，未传则居中随机分布）
  const handleAddNodeToFlow = useCallback(
    (type: WorkflowNodeKind, position?: { x: number; y: number }) => {
      takeSnapshot();
      const id = `node-${type}-${Date.now()}`;

      let label = '';
      let nodeData:
        | { action: string; selector: string; value: string }
        | { image: string; command: string }
        | Record<string, never> = {};
      let color = '#ccc';

      if (type === 'cdp') {
        label = t('workflow.nodeCdpLabel');
        nodeData = { action: 'navigate', selector: '', value: '' };
        color = '#2e7d32';
      } else if (type === 'docker') {
        label = t('workflow.nodeDockerLabel');
        nodeData = { image: 'alpine', command: 'echo hello' };
        color = '#0288d1';
      }

      const newNode: Node = {
        id,
        type: 'default',
        position: position ?? { x: 150 + Math.random() * 300, y: 150 + Math.random() * 200 },
        data: { label, ...nodeData },
        style: { background: color, color: '#fff', borderRadius: '8px', padding: '10px' },
      };

      setNodes((nds) => nds.concat(newNode));
    },
    [takeSnapshot, setNodes, t],
  );

  // 11. 更新当前选中节点的参数
  const handleUpdateNodeData = (field: string, val: string) => {
    if (!selectedNode) return;
    setNodes((nds) =>
      nds.map((n) => {
        if (n.id === selectedNode.id) {
          const updatedNode = {
            ...n,
            data: {
              ...n.data,
              [field]: val,
            },
          };
          setSelectedNode(updatedNode);
          return updatedNode;
        }
        return n;
      }),
    );
  };

  // 12. 删除画布中选中的节点
  const handleDeleteSelectedNode = () => {
    if (!selectedNode) return;
    if (selectedNode.id === 'node-start') {
      showSnackbar({ message: t('workflow.startNodeCannotDelete'), type: 'warning' });
      return;
    }
    takeSnapshot();
    setNodes((nds) => nds.filter((n) => n.id !== selectedNode.id));
    setEdges((eds) =>
      eds.filter((e) => e.source !== selectedNode.id && e.target !== selectedNode.id),
    );
    setSelectedNode(null);
  };

  if (!editingWorkflow) {
    return (
      <WorkflowListView
        workflows={workflows}
        loading={loading}
        openAddDialog={openAddDialog}
        newWorkflowName={newWorkflowName}
        newWorkflowDesc={newWorkflowDesc}
        deleteTargetId={deleteTargetId}
        onOpenAddDialog={() => setOpenAddDialog(true)}
        onCloseAddDialog={() => setOpenAddDialog(false)}
        onChangeWorkflowName={setNewWorkflowName}
        onChangeWorkflowDesc={setNewWorkflowDesc}
        onCreateWorkflow={handleCreateWorkflow}
        onEnterEditor={handleEnterEditor}
        onRunWorkflow={handleRunWorkflow}
        onOpenLogs={handleOpenLogs}
        onRequestDeleteWorkflow={handleDeleteWorkflow}
        onCancelDelete={() => setDeleteTargetId(null)}
        onConfirmDelete={handleConfirmDelete}
        logsDialog={
          <WorkflowLogsDialog
            logWorkflow={logWorkflow}
            logsList={logsList}
            logsLoading={logsLoading}
            selectedLog={selectedLog}
            onSelectLog={setSelectedLog}
            onClose={() => setLogWorkflow(null)}
          />
        }
      />
    );
  }

  return (
    <Box
      sx={{
        ...(isFullscreen
          ? {
              position: 'fixed',
              top: 0,
              left: 0,
              width: '100vw',
              height: '100vh',
              zIndex: 9999,
              bgcolor: 'background.default',
            }
          : {
              width: '100%',
              height: 'calc(100vh - 120px)',
              position: 'relative',
              borderRadius: 1,
              overflow: 'hidden',
              border: '1px solid #ddd',
            }),
        display: 'flex',
      }}
    >
      <FlowEditorCanvas
        nodes={nodes}
        edges={edges}
        editingWorkflow={editingWorkflow}
        isFullscreen={isFullscreen}
        past={past}
        future={future}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={onNodeClick}
        onNodeDragStop={onNodeDragStop}
        onNodesDelete={onNodesDelete}
        onEdgesDelete={onEdgesDelete}
        onAddNode={handleAddNodeToFlow}
        onSaveFlow={handleSaveFlow}
        onUndo={undo}
        onRedo={redo}
        onToggleFullscreen={() => setIsFullscreen(!isFullscreen)}
        onExitEditor={handleExitEditor}
      />

      <WorkflowNodeConfigPanel
        selectedNode={selectedNode}
        onUpdateNodeData={handleUpdateNodeData}
        onTakeSnapshot={takeSnapshot}
        onDeleteSelectedNode={handleDeleteSelectedNode}
      />
    </Box>
  );
}
