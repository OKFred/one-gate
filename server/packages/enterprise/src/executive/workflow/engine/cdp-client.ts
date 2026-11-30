import {
  getErrorMessage,
  type CdpCloseEvent,
  type CdpMessageEvent,
  type CdpRequestPayload,
  type CdpResponseMessage,
  type CdpSocketLike,
  type CdpUpgradeResponse,
} from "./types";

// 轻量级原生 CDP 客户端封装，基于全局 WebSocket
export class CDPClient {
  private ws: CdpSocketLike | null = null;
  private id = 0;
  private pending = new Map<number, (res: CdpResponseMessage) => void>();

  constructor(
    private wsUrl: string,
    private authToken?: string | null
  ) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        console.log(
          `[Workflow Engine] Connecting to CDP WebSocket: ${this.wsUrl}`
        );
        if (this.authToken) {
          // 将 wsUrl 转换为 https/http，以绕过本地 Fetch 校验不支持 wss/ws 协议的报错
          let fetchUrl = this.wsUrl;
          if (fetchUrl.startsWith("wss://")) {
            fetchUrl = fetchUrl.replace(/^wss:\/\//, "https://");
          } else if (fetchUrl.startsWith("ws://")) {
            fetchUrl = fetchUrl.replace(/^ws:\/\//, "http://");
          }
          console.log(
            `[Workflow Engine] Fetching upgrade for WebSocket: ${fetchUrl}`
          );
          globalThis
            .fetch(fetchUrl, {
              headers: {
                Upgrade: "websocket",
                Connection: "Upgrade",
                Authorization: `Bearer ${this.authToken}`,
              },
            })
            .then((res) => {
              const ws = (res as unknown as CdpUpgradeResponse).webSocket;
              if (!ws) {
                return reject(
                  new Error(
                    "服务器未响应 101 Switching Protocols，WebSocket 升级失败。"
                  )
                );
              }
              ws.accept?.();
              this.ws = ws;
              this.setupHandlers(resolve, reject, true);
            })
            .catch((err: unknown) => {
              reject(err);
            });
        } else {
          // 自托管模式，使用普通的 globalThis.WebSocket
          this.ws = new globalThis.WebSocket(
            this.wsUrl
          ) as unknown as CdpSocketLike;
          this.setupHandlers(resolve, reject, false);
        }
      } catch (e: unknown) {
        return reject(new Error(`WebSocket 初始化失败: ${getErrorMessage(e)}`));
      }
    });
  }

  private setupHandlers(
    resolve: () => void,
    reject: (err: unknown) => void,
    isAlreadyOpen: boolean
  ) {
    const ws = this.ws;
    if (!ws) return;

    if (isAlreadyOpen) {
      console.log(
        `[Workflow Engine] WebSocket connected successfully (via Fetch Upgrade).`
      );
      resolve();
    } else {
      ws.onopen = () => {
        console.log(`[Workflow Engine] WebSocket connected successfully.`);
        resolve();
      };
    }
    ws.onerror = (err: unknown) => {
      console.error("[Workflow Engine] WebSocket error detail:", err);
      const errDetail = getErrorMessage(err);
      reject(
        new Error(
          `WebSocket 连接失败: ${errDetail || "未知错误"}。请检查 CDP 调试地址是否已启动并正确配置。`
        )
      );
    };
    ws.onclose = (event: CdpCloseEvent) => {
      console.warn(
        `[Workflow Engine] WebSocket closed. code: ${event?.code}, reason: ${event?.reason}, wasClean: ${event?.wasClean}`
      );
    };
    ws.onmessage = (event: CdpMessageEvent) => {
      try {
        const rawData =
          typeof event.data === "string"
            ? event.data
            : String(event.data ?? "");
        const msg = JSON.parse(rawData) as CdpResponseMessage;
        if (typeof msg.id === "number" && this.pending.has(msg.id)) {
          const resolvePending = this.pending.get(msg.id);
          if (resolvePending) {
            resolvePending(msg);
            this.pending.delete(msg.id);
          }
        }
      } catch (e) {
        console.error("CDP Message parse error:", e);
      }
    };
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.ws) {
        reject(new Error("CDP WebSocket 未连接"));
        return;
      }
      const msgId = ++this.id;
      this.pending.set(msgId, (res) => {
        if (res.error) {
          reject(new Error(res.error.message || JSON.stringify(res.error)));
        } else {
          resolve(res.result as T);
        }
      });
      try {
        const payload: CdpRequestPayload = { id: msgId, method, params };
        if (sessionId) {
          payload.sessionId = sessionId;
        }
        this.ws.send(JSON.stringify(payload));
      } catch (err) {
        this.pending.delete(msgId);
        reject(err);
      }
    });
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
    }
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
  let wsUrl = config.cdpUrl;
  // 如果填写的不是带有 /devtools/ 的完整 ws 调试地址，或者是以 http 开头，或者是 Cloudflare 模式，我们就需要获取真正的 webSocketDebuggerUrl
  const needFetchVersion =
    config.authToken ||
    wsUrl.startsWith("http://") ||
    wsUrl.startsWith("https://") ||
    (!wsUrl.startsWith("ws://") && !wsUrl.startsWith("wss://")) ||
    (wsUrl.startsWith("ws://") && !wsUrl.includes("/devtools/")) ||
    (wsUrl.startsWith("wss://") && !wsUrl.includes("/devtools/"));

  if (!needFetchVersion) {
    return wsUrl;
  }

  if (config.authToken) {
    // ── Cloudflare Browser Run 模式 ──
    let baseUrl = wsUrl.trim().replace(/\/$/, "");
    if (baseUrl.startsWith("wss://")) {
      baseUrl = baseUrl.replace(/^wss:\/\//, "https://");
    } else if (baseUrl.startsWith("ws://")) {
      baseUrl = baseUrl.replace(/^ws:\/\//, "http://");
    } else if (!baseUrl.startsWith("http")) {
      baseUrl = `https://${baseUrl}`;
    }

    try {
      const res = await fetch(`${baseUrl}/devtools/browser`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.authToken}`,
        },
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) {
        throw new Error(`CF API returned ${res.status}: ${await res.text()}`);
      }
      const versionData = (await res.json()) as {
        webSocketDebuggerUrl?: string;
      };
      if (versionData.webSocketDebuggerUrl) {
        wsUrl = versionData.webSocketDebuggerUrl;
      } else {
        throw new Error("无法从 HTTP 接口解析出 webSocketDebuggerUrl");
      }
    } catch (e: unknown) {
      throw new Error(
        `连接 CDP 调试地址 ${baseUrl} 失败: ${getErrorMessage(e)}`
      );
    }
    return wsUrl;
  }

  // ── 自托管 CDP 模式 ──
  let hostUrl = wsUrl;
  if (hostUrl.startsWith("ws://")) {
    hostUrl = "http://" + hostUrl.slice(5);
  } else if (hostUrl.startsWith("wss://")) {
    hostUrl = "https://" + hostUrl.slice(6);
  } else if (!hostUrl.startsWith("http")) {
    hostUrl = `http://${hostUrl}`;
  }

  try {
    const res = await fetch(`${hostUrl}/json/version`, {
      signal: AbortSignal.timeout(15000),
    });
    const versionData = (await res.json()) as {
      webSocketDebuggerUrl?: string;
    };
    if (versionData.webSocketDebuggerUrl) {
      wsUrl = versionData.webSocketDebuggerUrl;
    } else {
      throw new Error("无法从 HTTP 接口解析出 webSocketDebuggerUrl");
    }
  } catch (e: unknown) {
    throw new Error(`连接 CDP 调试地址 ${hostUrl} 失败: ${getErrorMessage(e)}`);
  }

  return wsUrl;
}

export async function openCdpSession(
  config: ActiveCdpConfig
): Promise<CdpSessionHandle> {
  const wsUrl = await resolveDebuggerWsUrl(config);
  const client = new CDPClient(wsUrl, config.authToken);
  await client.connect();

  // 创建新 Page 页面
  const targetRes = await client.send<{ targetId: string }>(
    "Target.createTarget",
    {
      url: "about:blank",
    }
  );
  const targetId = targetRes.targetId;

  // 关联会话
  const sessionRes = await client.send<{ sessionId: string }>(
    "Target.attachToTarget",
    {
      targetId,
      flatten: true,
    }
  );
  const sessionId = sessionRes.sessionId;

  // 激活 Page 域
  await client.send("Page.enable", {}, sessionId);

  return { client, targetId, sessionId };
}
