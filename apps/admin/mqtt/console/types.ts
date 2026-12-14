export interface MqttLogRow {
  id: number;
  namespace?: string;
  logValue?: {
    traceId?: string;
    topic?: string;
    payload?: unknown;
    qos?: number;
    retain?: boolean;
    direction?: 'IN' | 'OUT';
  };
  createTimeUtc?: number;
  remark?: string;
}

export interface LiveReceivedMessage {
  id: string;
  topic: string;
  payload: string;
  qos: number;
  receivedAt: number;
}
