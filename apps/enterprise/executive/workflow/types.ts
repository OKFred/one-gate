import type { Edge, Node } from 'reactflow';

export interface WorkflowObj {
  id: number;
  name: string;
  description?: string | null;
  flowData: string;
  isEnabled: boolean;
  createTimeUtc: number;
}

export interface LogObj {
  id: number;
  status: string;
  triggerType: string;
  startTimeUtc: number;
  endTimeUtc?: number | null;
  logs?: string | null;
}

export interface WorkflowLogStep {
  nodeName?: string;
  type?: string;
  status?: string;
  message?: string;
  screenshot?: string;
  result?: unknown;
}

export interface FlowHistorySnapshot {
  nodes: Node[];
  edges: Edge[];
}

export type WorkflowNodeKind = 'cdp' | 'docker';
