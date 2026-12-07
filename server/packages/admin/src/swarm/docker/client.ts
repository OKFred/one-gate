import { getAllEnv } from "@hodor/core/utils/env";
import { getRuntimeKey } from "hono/adapter";
import type { Agent } from "undici";
import {
  getActiveDockerConfig,
  type ActiveDockerConfig,
} from "../docker_config/active-config.js";
import {
  BusinessError,
  BusinessErrorCode,
} from "@hodor/core/middleware/errorHandler/businessError";

export type DockerServiceRecord = Record<string, unknown>;
export type DockerServiceSpec = Record<string, unknown>;

export interface DockerTask {
  ID?: string;
  NodeID?: string;
  Status?: {
    State?: string;
    ContainerStatus?: {
      ContainerID?: string;
    };
  };
  Spec?: {
    Resources?: {
      Reservations?: {
        NanoCPUs?: number;
        MemoryBytes?: number;
      };
      Limits?: {
        NanoCPUs?: number;
        MemoryBytes?: number;
      };
    };
  };
}

export interface DockerNode {
  ID?: string;
  Spec?: {
    Name?: string;
    Role?: string;
    Availability?: string;
  };
  Description?: {
    Hostname?: string;
    Resources?: {
      NanoCPUs?: number;
      MemoryBytes?: number;
    };
    Engine?: {
      EngineVersion?: string;
    };
  };
  Status?: {
    State?: string;
    Addr?: string;
  };
}

export interface DockerServiceStatItem {
  taskId: string;
  containerId: string;
  nodeId: string;
  cpuPercent: number;
  memoryUsage: number;
  memoryLimit: number;
  memoryPercent: number;
  networkRx: number;
  networkTx: number;
  blkRead: number;
  blkWrite: number;
}

interface DockerContainerStats {
  cpu_stats?: {
    cpu_usage?: {
      total_usage?: number;
      percpu_usage?: unknown[];
    };
    system_cpu_usage?: number;
    online_cpus?: number;
  };
  precpu_stats?: {
    cpu_usage?: {
      total_usage?: number;
    };
    system_cpu_usage?: number;
  };
  memory_stats?: {
    usage?: number;
    limit?: number;
    stats?: {
      cache?: number;
      inactive_file?: number;
    };
  };
  networks?: Record<string, { rx_bytes?: number; tx_bytes?: number }>;
  blkio_stats?: {
    io_service_bytes_recursive?: Array<{ op?: string; value?: number }>;
  };
}

interface CfMtlsFetcher {
  fetch(input: string | Request, init?: RequestInit): Promise<Response>;
}

function resolveMtlsFetcher(bindingName?: string): CfMtlsFetcher | undefined {
  if (!bindingName) return undefined;
  const envMap = getAllEnv() as Record<string, unknown>;
  const candidate = envMap[bindingName];
  if (
    candidate &&
    typeof candidate === "object" &&
    "fetch" in candidate &&
    typeof (candidate as { fetch?: unknown }).fetch === "function"
  ) {
    return candidate as CfMtlsFetcher;
  }
  return undefined;
}

interface DockerConnection {
  readonly baseUrl: string;
  readonly apiVersion: string;
  readonly dispatcher?: Agent;
  readonly nodeFetch?: typeof import("undici").fetch;
  readonly mtls?: CfMtlsFetcher;
}

interface DockerRequest {
  method: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

type DockerResponse = Pick<
  Response,
  "ok" | "status" | "statusText" | "text" | "json" | "arrayBuffer"
> & {
  readonly headers: { get(name: string): string | null };
  readonly body: { cancel(): Promise<void> } | null;
};

export class DockerClient {
  /** Configuration and TLS agents belong to an operation, so nothing remains cached. */
  public reset(): void {}

  private async withConnection<T>(
    operation: (connection: DockerConnection) => Promise<T>,
    supplied?: ActiveDockerConfig
  ): Promise<T> {
    const config = supplied ?? (await getActiveDockerConfig());
    let dispatcher: Agent | undefined;
    let nodeFetch: DockerConnection["nodeFetch"];
    try {
      const host = config.host.replace(
        /^tcp:\/\//,
        config.tlsVerify ? "https://" : "http://"
      );
      const url = new URL(host);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        (config.tlsVerify && url.protocol !== "https:")
      )
        throw new Error();
      const node = getRuntimeKey() === "node";
      const mtls =
        config.tlsVerify && !node
          ? resolveMtlsFetcher(config.cfMtlsBinding)
          : undefined;
      if (config.tlsVerify) {
        if (node) {
          if (
            Boolean(config.clientCert) !== Boolean(config.clientKey) ||
            (config.cfMtlsBinding && !config.clientCert)
          )
            throw new Error();
          const { Agent, fetch } = await import("undici");
          nodeFetch = fetch;
          dispatcher = new Agent({
            connect: {
              rejectUnauthorized: true,
              ca: config.caCert,
              cert: config.clientCert,
              key: config.clientKey,
            },
            connectTimeout: 10000,
            headersTimeout: 30000,
            bodyTimeout: 30000,
          });
        } else if (!mtls) throw new Error();
      }
      return await operation({
        baseUrl: url.href.replace(/\/$/, ""),
        apiVersion: config.apiVersion,
        dispatcher,
        nodeFetch,
        mtls,
      });
    } catch (error) {
      if (error instanceof BusinessError) throw error;
      throw new BusinessError(BusinessErrorCode.DOCKER_API_ERROR, {
        detail: "Docker connection is unavailable",
      });
    } finally {
      if (dispatcher)
        await dispatcher
          .close()
          .catch(() => dispatcher!.destroy().catch(() => undefined));
    }
  }

  private async performFetch(
    connection: DockerConnection,
    url: string,
    init: DockerRequest
  ): Promise<DockerResponse> {
    const options = {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(30000),
      redirect: "manual" as const,
    };
    try {
      if (connection.mtls) return await connection.mtls.fetch(url, options);
      if (connection.dispatcher && connection.nodeFetch)
        return await connection.nodeFetch(url, {
          ...options,
          dispatcher: connection.dispatcher,
        });
      return await fetch(url, options);
    } catch {
      throw new BusinessError(BusinessErrorCode.DOCKER_API_ERROR, {
        detail: "Docker connection is unavailable",
      });
    }
  }

  /** A temporary validation connection always releases its own agent. */
  async testRawConnection(options: ActiveDockerConfig): Promise<boolean> {
    return this.withConnection(async (connection) => {
      const response = await this.performFetch(
        connection,
        this.getUrl(connection, "/_ping"),
        {
          method: "GET",
          signal: AbortSignal.timeout(5000),
        }
      );
      const body = await response.text();
      return response.ok && body.trim() === "OK";
    }, options);
  }

  private getUrl(
    connection: DockerConnection,
    path: string,
    queryParams?: Record<string, string>
  ): string {
    const versionSegment = connection.apiVersion
      ? `/${connection.apiVersion}`
      : "";
    const url = `${connection.baseUrl}${versionSegment}${path}`;
    if (queryParams) {
      const q = new URLSearchParams(queryParams).toString();
      return q ? `${url}?${q}` : url;
    }
    return url;
  }

  private async request<T = unknown>(
    method: string,
    path: string,
    options?: {
      body?: unknown;
      queryParams?: Record<string, string>;
    },
    connection?: DockerConnection
  ): Promise<T> {
    if (!connection)
      return this.withConnection((current) =>
        this.request<T>(method, path, options, current)
      );
    const url = this.getUrl(connection, path, options?.queryParams);
    const headers: Record<string, string> = {};
    let requestBody: string | undefined = undefined;

    if (options?.body !== undefined) {
      headers["Content-Type"] = "application/json";
      requestBody = JSON.stringify(options.body);
    }

    const response = await this.performFetch(connection, url, {
      method,
      headers,
      body: requestBody,
    });

    if (!response.ok) {
      const text = await response.text();
      let detail = text;
      try {
        const json = JSON.parse(text) as { message?: unknown };
        if (typeof json.message === "string") detail = json.message;
      } catch {
        // text 不是 JSON，直接使用原始文本
      }
      throw new BusinessError(BusinessErrorCode.DOCKER_API_ERROR, {
        detail,
        status: response.status,
        statusText: response.statusText,
      });
    }

    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      return (await response.json()) as T;
    }

    return (await response.text()) as unknown as T;
  }

  /**
   * 列出所有服务
   */
  async listServices(
    filters?: Record<string, string[]>
  ): Promise<DockerServiceRecord[]> {
    const queryParams: Record<string, string> = {};
    if (filters) {
      queryParams.filters = JSON.stringify(filters);
    }
    return this.request<DockerServiceRecord[]>("GET", "/services", {
      queryParams,
    });
  }

  /**
   * 获取单个服务详情
   */
  async inspectService(idOrName: string): Promise<DockerServiceRecord> {
    return this.request<DockerServiceRecord>(
      "GET",
      `/services/${encodeURIComponent(idOrName)}`
    );
  }

  /**
   * 创建服务
   */
  async createService(spec: DockerServiceSpec): Promise<{ ID: string }> {
    return this.request<{ ID: string }>("POST", "/services/create", {
      body: spec,
    });
  }

  /**
   * 更新服务
   */
  async updateService(
    idOrName: string,
    spec: DockerServiceSpec,
    version: number
  ): Promise<void> {
    await this.request(
      "POST",
      `/services/${encodeURIComponent(idOrName)}/update`,
      {
        body: spec,
        queryParams: { version: String(version) },
      }
    );
  }

  /**
   * 删除服务
   */
  async removeService(idOrName: string): Promise<void> {
    await this.request("DELETE", `/services/${encodeURIComponent(idOrName)}`);
  }

  /**
   * 列出所有任务 (用于查找到活跃容器运行状态)
   */
  async listTasks(filters?: Record<string, string[]>): Promise<DockerTask[]> {
    const queryParams: Record<string, string> = {};
    if (filters) {
      queryParams.filters = JSON.stringify(filters);
    }
    return this.request<DockerTask[]>("GET", "/tasks", { queryParams });
  }

  /**
   * 获取 Swarm 服务日志并解包二进制多路复用帧
   */
  async getServiceLogs(idOrName: string, tail: number = 100): Promise<string> {
    return this.withConnection(async (connection) => {
      const queryParams = {
        stdout: "true",
        stderr: "true",
        timestamps: "true",
        tail: String(tail),
      };
      const url = this.getUrl(
        connection,
        `/services/${encodeURIComponent(idOrName)}/logs`,
        queryParams
      );
      const response = await this.performFetch(connection, url, {
        method: "GET",
      });

      if (!response.ok) {
        const text = await response.text();
        let detail = text;
        try {
          const json = JSON.parse(text);
          if (json.message) detail = json.message;
        } catch {
          // text 不是 JSON，直接使用原始文本
        }
        throw new BusinessError(BusinessErrorCode.DOCKER_API_ERROR, {
          detail,
          status: response.status,
          statusText: response.statusText,
        });
      }

      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      // 解析 Multiplexed Stream 头部字节帧 (8 字节 header)
      let offset = 0;
      const result: string[] = [];
      while (offset < buffer.length) {
        if (offset + 8 > buffer.length) {
          break;
        }
        const size = buffer.readUInt32BE(offset + 4);
        offset += 8;
        if (offset + size > buffer.length) {
          const payload = buffer.toString("utf8", offset);
          result.push(payload);
          break;
        }
        const payload = buffer.toString("utf8", offset, offset + size);
        result.push(payload);
        offset += size;
      }

      if (result.length === 0 && buffer.length > 0) {
        return buffer.toString("utf8");
      }
      return result.join("");
    });
  }

  /**
   * 获取 Swarm 服务下所有运行容器的负载实时监控数据
   */
  async getServiceStats(idOrName: string): Promise<DockerServiceStatItem[]> {
    return this.withConnection(async (connection) => {
      const tasks = await this.request<DockerTask[]>(
        "GET",
        "/tasks",
        {
          queryParams: {
            filters: JSON.stringify({
              service: [idOrName],
              "desired-state": ["running"],
            }),
          },
        },
        connection
      );

      const statsResults: DockerServiceStatItem[] = [];

      await Promise.all(
        tasks.map(async (task) => {
          const containerId = task.Status?.ContainerStatus?.ContainerID;
          if (!containerId) return;

          try {
            const url = this.getUrl(
              connection,
              `/containers/${encodeURIComponent(containerId)}/stats`,
              { stream: "false" }
            );
            const response = await this.performFetch(connection, url, {
              method: "GET",
            });
            if (!response.ok) {
              await response.body?.cancel();
              return;
            }

            const stats = (await response.json()) as DockerContainerStats;

            // 1. CPU 使用率公式折算
            let cpuPercent = 0;
            if (stats.cpu_stats && stats.precpu_stats) {
              const cpuDelta =
                (stats.cpu_stats.cpu_usage?.total_usage || 0) -
                (stats.precpu_stats.cpu_usage?.total_usage || 0);
              const systemDelta =
                (stats.cpu_stats.system_cpu_usage || 0) -
                (stats.precpu_stats.system_cpu_usage || 0);
              const onlineCpus =
                stats.cpu_stats.online_cpus ||
                stats.cpu_stats.cpu_usage?.percpu_usage?.length ||
                1;
              if (systemDelta > 0 && cpuDelta > 0) {
                cpuPercent = (cpuDelta / systemDelta) * onlineCpus * 100;
              }
            }

            // 2. 内存使用率公式折算 (减去操作系统 Cache 缓存以配合 Docker stats 算法)
            let memoryUsage = 0;
            let memoryLimit = 0;
            let memoryPercent = 0;
            if (stats.memory_stats) {
              const cache =
                stats.memory_stats.stats?.cache ||
                stats.memory_stats.stats?.inactive_file ||
                0;
              memoryUsage = (stats.memory_stats.usage || 0) - cache;
              memoryLimit = stats.memory_stats.limit || 0;
              if (memoryLimit > 0) {
                memoryPercent = (memoryUsage / memoryLimit) * 100;
              }
            }

            // 3. 网络流量吞吐 (Rx / Tx)
            let networkRx = 0;
            let networkTx = 0;
            if (stats.networks) {
              for (const key of Object.keys(stats.networks)) {
                const iface = stats.networks[key];
                networkRx += iface.rx_bytes || 0;
                networkTx += iface.tx_bytes || 0;
              }
            }

            // 4. 磁盘块 I/O (Read / Write)
            let blkRead = 0;
            let blkWrite = 0;
            if (stats.blkio_stats?.io_service_bytes_recursive) {
              for (const io of stats.blkio_stats.io_service_bytes_recursive) {
                const op = (io.op || "").toLowerCase();
                if (op === "read" || op === "r") {
                  blkRead += io.value || 0;
                } else if (op === "write" || op === "w") {
                  blkWrite += io.value || 0;
                }
              }
            }

            statsResults.push({
              taskId: task.ID || "",
              containerId,
              nodeId: task.NodeID || "",
              cpuPercent: Math.round(cpuPercent * 100) / 100,
              memoryUsage,
              memoryLimit,
              memoryPercent: Math.round(memoryPercent * 100) / 100,
              networkRx,
              networkTx,
              blkRead,
              blkWrite,
            });
          } catch {
            // 容器 stats 报错静默处理
          }
        })
      );

      return statsResults;
    });
  }

  /**
   * 列出所有 Swarm 节点
   */
  async listNodes(filters?: Record<string, string[]>): Promise<DockerNode[]> {
    const queryParams: Record<string, string> = {};
    if (filters) {
      queryParams.filters = JSON.stringify(filters);
    }
    return this.request<DockerNode[]>("GET", "/nodes", { queryParams });
  }
}

export const dockerClient = new DockerClient();
