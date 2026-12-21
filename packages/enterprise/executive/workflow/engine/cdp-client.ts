import {
  CDPClient as InfraCDPClient,
  verifyCdpEndpoint,
  type CdpSocketLike as InfraCdpSocketLike,
} from '@this-time-tech/rpa-browser-engine';
import { getRuntimeKey } from 'hono/adapter';
import type { CdpCloseEvent, CdpMessageEvent, CdpSocketLike, CdpUpgradeResponse } from './types';

type InfraSocketEvent = 'open' | 'error' | 'close' | 'message';
type InfraSocketListener = (event: {
  readonly data?: unknown;
  readonly code?: number;
  readonly wasClean?: boolean;
}) => void;

interface EventTargetSocketLike extends CdpSocketLike {
  addEventListener?: (
    type: InfraSocketEvent,
    listener: InfraSocketListener,
    options?: { readonly once?: boolean },
  ) => void;
}

function adaptToInfraSocket(
  raw: EventTargetSocketLike | InstanceType<typeof import('undici').WebSocket>,
): InfraCdpSocketLike {
  const candidate = raw as EventTargetSocketLike;
  if (typeof candidate.addEventListener === 'function') {
    return {
      addEventListener: candidate.addEventListener.bind(candidate),
      send: (payload: string) => candidate.send(payload),
      close: () => candidate.close(),
      ...(typeof candidate.accept === 'function' ? { accept: () => candidate.accept?.() } : {}),
    };
  }

  const buckets: Record<InfraSocketEvent, Set<InfraSocketListener>> = {
    open: new Set(),
    error: new Set(),
    close: new Set(),
    message: new Set(),
  };

  const prevOpen = candidate.onopen;
  candidate.onopen = () => {
    prevOpen?.();
    for (const fn of [...buckets.open]) fn({});
  };

  const prevError = candidate.onerror;
  candidate.onerror = (err: unknown) => {
    prevError?.(err);
    for (const fn of [...buckets.error]) fn({});
  };

  const prevClose = candidate.onclose;
  candidate.onclose = (event: CdpCloseEvent) => {
    prevClose?.(event);
    for (const fn of [...buckets.close]) {
      fn({ code: event?.code, wasClean: event?.wasClean });
    }
  };

  const prevMessage = candidate.onmessage;
  candidate.onmessage = (event: CdpMessageEvent) => {
    prevMessage?.(event);
    for (const fn of [...buckets.message]) {
      fn({ data: event?.data });
    }
  };

  return {
    addEventListener(type, listener, options) {
      if (options?.once) {
        const wrapped: InfraSocketListener = (ev) => {
          buckets[type].delete(wrapped);
          listener(ev);
        };
        buckets[type].add(wrapped);
        return;
      }
      buckets[type].add(listener);
    },
    send(payload: string) {
      candidate.send(payload);
    },
    close() {
      candidate.close();
    },
    ...(typeof candidate.accept === 'function' ? { accept: () => candidate.accept?.() } : {}),
  };
}

function openTransportSocket(
  wsUrl: string,
  authToken?: string | null,
): Promise<InfraCdpSocketLike> {
  return new Promise<InfraCdpSocketLike>((resolve, reject) => {
    try {
      console.log('[Workflow Engine] Connecting to CDP WebSocket');
      if (authToken && getRuntimeKey() === 'node') {
        void import('undici')
          .then(({ WebSocket }) => {
            const ws = new WebSocket(wsUrl, {
              headers: { Authorization: `Bearer ${authToken}` },
            });
            const adapted = adaptToInfraSocket(ws);
            adapted.addEventListener(
              'open',
              () => {
                console.log('[Workflow Engine] WebSocket connected successfully.');
                resolve(adapted);
              },
              { once: true },
            );
            adapted.addEventListener(
              'error',
              () => {
                console.error('[Workflow Engine] CDP WebSocket connection failed');
                reject(new Error('CDP_WEBSOCKET_UNAVAILABLE'));
              },
              { once: true },
            );
          })
          .catch(() => reject(new Error('CDP_WEBSOCKET_UNAVAILABLE')));
        return;
      }

      if (authToken) {
        let fetchUrl = wsUrl;
        if (fetchUrl.startsWith('wss://')) {
          fetchUrl = fetchUrl.replace(/^wss:\/\//, 'https://');
        } else if (fetchUrl.startsWith('ws://')) {
          fetchUrl = fetchUrl.replace(/^ws:\/\//, 'http://');
        }
        globalThis
          .fetch(fetchUrl, {
            headers: {
              Upgrade: 'websocket',
              Connection: 'Upgrade',
              Authorization: `Bearer ${authToken}`,
            },
          })
          .then((res) => {
            const ws = (res as unknown as CdpUpgradeResponse).webSocket;
            if (!ws) {
              reject(new Error('服务器未响应 101 Switching Protocols，WebSocket 升级失败。'));
              return;
            }
            ws.accept?.();
            const adapted = adaptToInfraSocket(ws);
            console.log('[Workflow Engine] WebSocket connected successfully (via Fetch Upgrade).');
            resolve(adapted);
          })
          .catch(() => {
            reject(new Error('CDP_WEBSOCKET_UNAVAILABLE'));
          });
        return;
      }

      const ws = new globalThis.WebSocket(wsUrl) as unknown as EventTargetSocketLike;
      const adapted = adaptToInfraSocket(ws);
      adapted.addEventListener(
        'open',
        () => {
          console.log('[Workflow Engine] WebSocket connected successfully.');
          resolve(adapted);
        },
        { once: true },
      );
      adapted.addEventListener(
        'error',
        () => {
          console.error('[Workflow Engine] CDP WebSocket connection failed');
          reject(new Error('CDP_WEBSOCKET_UNAVAILABLE'));
        },
        { once: true },
      );
    } catch {
      reject(new Error('CDP_WEBSOCKET_UNAVAILABLE'));
    }
  });
}

/**
 * 委托 `@this-time-tech/rpa-browser-engine` `CDPClient` 的双运行时（Workers Fetch Upgrade + Node `undici`）桥接器。
 */
export class CDPClient {
  private readonly inner: InfraCDPClient;

  constructor(wsUrl: string, authToken?: string | null) {
    this.inner = new InfraCDPClient({
      cdpUrl: wsUrl,
      authToken,
      createWebSocket: (url, token) => openTransportSocket(url, token),
    });
  }

  connect(): Promise<void> {
    return this.inner.connect();
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<T> {
    return this.inner.send<T>(method, params, sessionId);
  }

  close(): void {
    this.inner.close();
  }
}

export interface ActiveCdpConfig {
  cdpUrl: string;
  authToken?: string | null;
}

export interface CdpSessionHandle {
  client: CDPClient;
  targetId: string;
  sessionId: string;
}

async function resolveDebuggerWsUrl(config: ActiveCdpConfig): Promise<string> {
  const wsUrl = config.cdpUrl;
  const isDirectDevtoolsWs =
    !config.authToken &&
    (wsUrl.startsWith('ws://') || wsUrl.startsWith('wss://')) &&
    wsUrl.includes('/devtools/');

  if (isDirectDevtoolsWs) {
    return wsUrl;
  }

  const probe = await verifyCdpEndpoint({
    cdpUrl: wsUrl,
    authToken: config.authToken,
    timeoutMs: config.authToken ? 30_000 : 15_000,
  });

  if (!probe.ok || !probe.wsDebuggerUrl) {
    throw new Error('CDP_DISCOVERY_UNAVAILABLE');
  }

  return probe.wsDebuggerUrl;
}

export async function openCdpSession(config: ActiveCdpConfig): Promise<CdpSessionHandle> {
  const wsUrl = await resolveDebuggerWsUrl(config);
  const client = new CDPClient(wsUrl, config.authToken);
  await client.connect();

  const targetRes = await client.send<{ targetId: string }>('Target.createTarget', {
    url: 'about:blank',
  });
  const targetId = targetRes.targetId;

  const sessionRes = await client.send<{ sessionId: string }>('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  const sessionId = sessionRes.sessionId;

  await client.send('Page.enable', {}, sessionId);

  return { client, targetId, sessionId };
}
