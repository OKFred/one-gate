import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { Edge, Node } from 'reactflow';
import type { FlowHistorySnapshot } from '../types';

interface UseWorkflowHistoryParams {
  nodes: Node[];
  edges: Edge[];
  setNodes: Dispatch<SetStateAction<Node[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  isEditorActive: boolean;
}

/** 管理工作流画布撤销/重做历史栈，并绑定 Ctrl/Cmd+Z 与 Ctrl/Cmd+Y 快捷键。 */
export function useWorkflowHistory({
  nodes,
  edges,
  setNodes,
  setEdges,
  isEditorActive,
}: UseWorkflowHistoryParams) {
  const [past, setPast] = useState<FlowHistorySnapshot[]>([]);
  const [future, setFuture] = useState<FlowHistorySnapshot[]>([]);

  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  useEffect(() => {
    nodesRef.current = nodes;
    edgesRef.current = edges;
  }, [nodes, edges]);

  const takeSnapshot = useCallback(() => {
    const nodesCopy = JSON.parse(JSON.stringify(nodesRef.current)) as Node[];
    const edgesCopy = JSON.parse(JSON.stringify(edgesRef.current)) as Edge[];
    setPast((prev) => {
      const next = [...prev, { nodes: nodesCopy, edges: edgesCopy }];
      if (next.length > 30) {
        next.shift();
      }
      return next;
    });
    setFuture([]);
  }, []);

  const undo = useCallback(() => {
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    const newPast = past.slice(0, past.length - 1);

    setFuture((prev) => [
      ...prev,
      {
        nodes: JSON.parse(JSON.stringify(nodesRef.current)) as Node[],
        edges: JSON.parse(JSON.stringify(edgesRef.current)) as Edge[],
      },
    ]);

    setPast(newPast);
    setNodes(previous.nodes);
    setEdges(previous.edges);
  }, [past, setNodes, setEdges]);

  const redo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[future.length - 1];
    const newFuture = future.slice(0, future.length - 1);

    setPast((prev) => [
      ...prev,
      {
        nodes: JSON.parse(JSON.stringify(nodesRef.current)) as Node[],
        edges: JSON.parse(JSON.stringify(edgesRef.current)) as Edge[],
      },
    ]);

    setFuture(newFuture);
    setNodes(next.nodes);
    setEdges(next.edges);
  }, [future, setNodes, setEdges]);

  const resetHistory = useCallback(() => {
    setPast([]);
    setFuture([]);
  }, []);

  const undoRef = useRef(undo);
  const redoRef = useRef(redo);
  useEffect(() => {
    undoRef.current = undo;
    redoRef.current = redo;
  }, [undo, redo]);

  useEffect(() => {
    if (!isEditorActive) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) {
        if (e.key === 'z' || e.key === 'Z') {
          e.preventDefault();
          undoRef.current();
        } else if (e.key === 'y' || e.key === 'Y') {
          e.preventDefault();
          redoRef.current();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isEditorActive]);

  return {
    past,
    future,
    takeSnapshot,
    undo,
    redo,
    resetHistory,
  };
}
