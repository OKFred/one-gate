export interface CdpCloseEvent {
  code?: number;
  reason?: string;
  wasClean?: boolean;
}

export interface CdpMessageEvent {
  data?: unknown;
}

export interface CdpSocketLike {
  onopen: (() => void) | null;
  onerror: ((err: unknown) => void) | null;
  onclose: ((event: CdpCloseEvent) => void) | null;
  onmessage: ((event: CdpMessageEvent) => void) | null;
  send(data: string): void;
  close(): void;
  accept?: () => void;
}

export interface CdpUpgradeResponse {
  webSocket?: CdpSocketLike;
}

export interface CdpResponseMessage {
  id?: number;
  result?: unknown;
  error?: { message?: string; [key: string]: unknown };
}

export interface CdpRequestPayload {
  id: number;
  method: string;
  params: Record<string, unknown>;
  sessionId?: string;
}

export interface CdpEvaluateResult {
  result?: { value?: unknown };
  exceptionDetails?: {
    text?: string;
    exception?: { description?: string };
  };
}

export interface WorkflowNodeData {
  label?: string;
  action?: string;
  selector?: string;
  value?: string;
  code?: string;
  image?: string;
  command?: string;
}

export interface WorkflowNode {
  id: string;
  type?: string;
  data?: WorkflowNodeData;
}

export interface WorkflowEdge {
  source: string;
  target: string;
}

export interface WorkflowGraph {
  nodes?: WorkflowNode[];
  edges?: WorkflowEdge[];
}

export interface LogStep {
  nodeId: string;
  nodeName: string;
  type: string;
  status: "success" | "failed" | "skipped";
  message: string;
  screenshot?: string; // base64
  result?: unknown; // 执行返回值
  time: number;
}

export type AppendStepLog = (step: Omit<LogStep, "time">) => Promise<void>;

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (error && typeof error === "object") {
    if (
      "message" in error &&
      typeof (error as { message?: unknown }).message === "string"
    ) {
      return (error as { message: string }).message;
    }
    return JSON.stringify(error);
  }
  return String(error);
}
