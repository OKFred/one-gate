import mqttModule from 'mqtt';
import type { IClientOptions, MqttClient } from 'mqtt';

export type MqttConnectFn = (brokerUrl: string, opts?: IClientOptions) => MqttClient;
export type MqttConnectAsyncFn = (
  brokerUrl: string,
  opts?: IClientOptions,
  allowRetries?: boolean,
) => Promise<MqttClient>;

function safeGetProperty(target: unknown, key: string): unknown {
  if ((typeof target !== 'object' && typeof target !== 'function') || target === null) {
    return undefined;
  }
  try {
    return (target as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function inspectCandidates(moduleValue: unknown): unknown[] {
  const candidates: unknown[] = [];
  let current: unknown = moduleValue;
  for (let depth = 0; depth < 5; depth += 1) {
    if ((typeof current !== 'object' && typeof current !== 'function') || current === null) {
      break;
    }
    candidates.push(current);
    const nextDefault = safeGetProperty(current, 'default');
    if (nextDefault === undefined || nextDefault === current) {
      break;
    }
    current = nextDefault;
  }
  return candidates;
}

/**
 * 跨运行时（Node CJS `./build/index.js`、Worker/Browser ESM `./dist/mqtt.esm.js` 及单测替身）
 * 统一提取 `mqtt.connect` 函数。
 */
export function resolveMqttConnect(moduleValue: unknown = mqttModule): MqttConnectFn {
  for (const candidate of inspectCandidates(moduleValue)) {
    const connectProp = safeGetProperty(candidate, 'connect');
    if (typeof connectProp === 'function') {
      return connectProp as MqttConnectFn;
    }
  }
  for (const candidate of inspectCandidates(moduleValue)) {
    if (typeof candidate === 'function') {
      return candidate as MqttConnectFn;
    }
  }
  throw new TypeError('Unable to resolve mqtt.connect from module exports');
}

/**
 * 跨运行时统一提取 `mqtt.connectAsync` 函数；
 * 若在 `dist/mqtt.esm.js` 或 CJS 嵌套导出中存在具名 `connectAsync` 则优先调用，
 * 若单测仅注入了 `connect` 替身则回退封装一次性 Promise。
 */
export function resolveMqttConnectAsync(moduleValue: unknown = mqttModule): MqttConnectAsyncFn {
  for (const candidate of inspectCandidates(moduleValue)) {
    const connectAsyncProp = safeGetProperty(candidate, 'connectAsync');
    if (typeof connectAsyncProp === 'function') {
      const rawConnectAsync = connectAsyncProp as MqttConnectAsyncFn;
      return (brokerUrl: string, opts?: IClientOptions, allowRetries?: boolean) => {
        if (allowRetries !== undefined) {
          return rawConnectAsync(brokerUrl, opts, allowRetries);
        }
        if (opts?.reconnectPeriod === 0 && isEdgeWebSocketOnlyRuntime()) {
          return rawConnectAsync(brokerUrl, opts, false);
        }
        return rawConnectAsync(brokerUrl, opts);
      };
    }
  }
  const connectFn = resolveMqttConnect(moduleValue);
  return (
    brokerUrl: string,
    opts?: IClientOptions,
    allowRetries?: boolean,
  ): Promise<MqttClient> => {
    const effectiveAllowRetries =
      allowRetries ?? !(opts?.reconnectPeriod === 0 && isEdgeWebSocketOnlyRuntime());
    return new Promise<MqttClient>((resolve, reject) => {
      const client = connectFn(brokerUrl, opts);
      const cleanup = () => {
        client.off('connect', onConnect);
        client.off('error', onError);
        client.off('close', onClose);
      };
      const onConnect = () => {
        cleanup();
        resolve(client);
      };
      const onError = (err: Error) => {
        cleanup();
        client.end(true);
        reject(err);
      };
      const onClose = () => {
        if (!effectiveAllowRetries) {
          onError(new Error("Couldn't connect to server"));
        }
      };
      client.on('connect', onConnect);
      client.on('error', onError);
      if (!effectiveAllowRetries) {
        client.on('close', onClose);
      }
    });
  };
}

/** 判断当前是否为 Cloudflare Workers 等仅支持原生 WebSocket 而不支持裸 TCP MQTT 的边缘运行时。 */
export function isEdgeWebSocketOnlyRuntime(): boolean {
  if (typeof navigator === 'object' && navigator !== null) {
    if (navigator.userAgent === 'Cloudflare-Workers') {
      return true;
    }
  }
  if (
    typeof globalThis === 'object' &&
    globalThis !== null &&
    typeof (globalThis as { WebSocketPair?: unknown }).WebSocketPair === 'function'
  ) {
    return true;
  }
  return false;
}
