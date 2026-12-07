/**
 * API Task HTTP 执行器与定时任务解耦执行器
 * 基于 fetch() 标准 API，兼容 Node.js 18+ 和 Cloudflare Workers
 */

import { type AppDatabase } from "@hodor/core/db/index";
import {
  isPostgresBackend,
  withPostgresTransaction,
  type PostgresDatabase,
} from "@hodor/core/db/postgresql/runtime";
import { jobsRegistry } from "./registry";
import { findEnabledByKey } from "../api-task/repository";
import { registry } from "../../common/registry";
import { formatCronNotification, parseCronParameters } from "./notification";

export interface ApiTaskDef {
  baseUrl: string;
  path: string;
  method: string;
  headers?: string | null; // JSON 字符串
  timeoutMs?: number | null;
}

export interface ApiTaskResult {
  statusCode: number;
  responseBody: string;
  success: boolean;
  headers?: Record<string, string>;
  statusText?: string;
  url?: string;
  redirected?: boolean;
}

/**
 * 执行一个 API Task HTTP 请求
 * @param task   任务定义（来自数据库）
 * @param params 请求参数（GET → query string，其他 → JSON body）
 */
export async function executeApiTask(
  task: ApiTaskDef,
  params: Record<string, unknown>
): Promise<ApiTaskResult> {
  // 支持 path 参数替换，兼容根层级属性和独立的 "path" 对象参数结构 (例如 {"path": {"petId": 123}})
  let tempPath = task.path;
  const paramsCopy = { ...params };

  const hasDedicatedPathParams =
    paramsCopy.path &&
    typeof paramsCopy.path === "object" &&
    !Array.isArray(paramsCopy.path);

  const pathParams = hasDedicatedPathParams
    ? { ...(paramsCopy.path as Record<string, unknown>) }
    : {};

  const pathParamRegex = /{([^}]+)}/g;
  let match;
  while ((match = pathParamRegex.exec(task.path)) !== null) {
    const key = match[1];
    if (hasDedicatedPathParams && key in pathParams) {
      tempPath = tempPath.replace(`{${key}}`, String(pathParams[key]));
      delete pathParams[key];
    } else if (key in paramsCopy) {
      tempPath = tempPath.replace(`{${key}}`, String(paramsCopy[key]));
      delete paramsCopy[key];
    }
  }

  if (hasDedicatedPathParams) {
    if (Object.keys(pathParams).length === 0) {
      delete paramsCopy.path;
    } else {
      paramsCopy.path = pathParams;
    }
  }

  // 拼接 baseUrl 和 path，保留 baseUrl 中的路径后缀（例如 /v2）
  let fullUrlStr = task.baseUrl;
  if (fullUrlStr.endsWith("/") && tempPath.startsWith("/")) {
    fullUrlStr += tempPath.slice(1);
  } else if (!fullUrlStr.endsWith("/") && !tempPath.startsWith("/")) {
    fullUrlStr += "/" + tempPath;
  } else {
    fullUrlStr += tempPath;
  }
  const url = new URL(fullUrlStr);
  const method = task.method.toUpperCase();

  // 合并默认请求头
  const headersInit: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (task.headers) {
    try {
      const extra = JSON.parse(task.headers) as Record<string, string>;
      Object.assign(headersInit, extra);
    } catch {
      // 忽略无效 headers JSON，继续执行
    }
  }

  // 检查是否存在独立的 "query" 对象参数结构 (例如 {"query": {"foo": "bar"}})
  const hasDedicatedQueryParams =
    paramsCopy.query &&
    typeof paramsCopy.query === "object" &&
    !Array.isArray(paramsCopy.query);

  if (hasDedicatedQueryParams) {
    const queryParams = paramsCopy.query as Record<string, unknown>;
    for (const [k, v] of Object.entries(queryParams)) {
      if (v !== undefined && v !== null) {
        url.searchParams.set(k, String(v));
      }
    }
    delete paramsCopy.query;
  }

  // 检查是否存在独立的 "body" 对象参数结构 (例如 {"body": {"age": 10}})
  const hasDedicatedBodyParams =
    paramsCopy.body &&
    typeof paramsCopy.body === "object" &&
    !Array.isArray(paramsCopy.body);

  let finalBodyObj: Record<string, unknown> | undefined;
  if (hasDedicatedBodyParams) {
    finalBodyObj = { ...(paramsCopy.body as Record<string, unknown>) };
    delete paramsCopy.body;
  }

  // 处理未被消费的普通/平铺参数 (向后兼容)
  let body: string | undefined;
  if (method === "GET" || method === "DELETE") {
    // 根级平铺的普通参数追加到 query string
    for (const [k, v] of Object.entries(paramsCopy)) {
      if (v !== undefined && v !== null) {
        url.searchParams.set(k, String(v));
      }
    }
  } else {
    // 非 GET/DELETE：合并 body 参数与剩余平铺参数作为请求体
    if (finalBodyObj !== undefined) {
      Object.assign(finalBodyObj, paramsCopy);
    } else if (Object.keys(paramsCopy).length > 0) {
      finalBodyObj = paramsCopy;
    }
    if (finalBodyObj !== undefined) {
      body = JSON.stringify(finalBodyObj);
    }
  }

  const controller = new AbortController();
  const timeoutMs = task.timeoutMs ?? 30_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await registry.base.httpFetch.fetch(url.toString(), {
      method,
      headers: headersInit,
      body,
      signal: controller.signal,
      timeoutMs,
      namespace: "cron.executor",
      remark: `Cron Job Executor Task: ${task.method} ${task.path}`,
    });

    const responseBody = await res.text();
    const resHeaders: Record<string, string> = {};
    res.headers.forEach((value, key) => {
      resHeaders[key] = value;
    });

    return {
      statusCode: res.status,
      responseBody,
      success: res.ok,
      headers: resHeaders,
      statusText: res.statusText,
      url: res.url,
      redirected: res.redirected,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const isTimeout = message.includes("abort") || message.includes("timeout");
    return {
      statusCode: isTimeout ? 408 : 0,
      responseBody: message,
      success: false,
      headers: {},
      statusText: isTimeout ? "Request Timeout" : "Network Error",
      url: url.toString(),
      redirected: false,
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface JobExecutorResult {
  status: boolean; // true: 成功, false: 失败
  errorMessage?: string | null;
  responseBody?: string | null;
  outcomeUnknown?: boolean;
  retrySafe?: boolean;
}

export interface JobExecutor {
  /**
   * 判断当前执行器是否支持处理该任务
   */
  supports(jobKey: string): Promise<boolean> | boolean;

  /**
   * 执行具体的任务逻辑
   */
  execute(
    job: { jobKey: string; parameters?: string | null; name: string },
    db: AppDatabase | PostgresDatabase
  ): Promise<JobExecutorResult>;
}

/**
 * 内置静态任务执行器
 */
export class StaticJobExecutor implements JobExecutor {
  supports(jobKey: string): boolean {
    return !!jobsRegistry[jobKey];
  }

  async execute(
    job: { jobKey: string; parameters?: string | null; name: string },
    db: AppDatabase | PostgresDatabase
  ): Promise<JobExecutorResult> {
    const handler = jobsRegistry[job.jobKey];
    if (!handler) {
      return {
        status: false,
        errorMessage: `Static handler not found for key: ${job.jobKey}`,
      };
    }
    try {
      const params = job.parameters ? JSON.parse(job.parameters) : {};
      if (isPostgresBackend()) {
        await withPostgresTransaction(
          (database) => handler({ params, db: database }),
          { write: true }
        );
      } else {
        await handler({ params, db });
      }
      return { status: true };
    } catch (err: unknown) {
      return {
        status: false,
        outcomeUnknown: handler.retrySafe !== true,
        retrySafe: handler.retrySafe === true,
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

/**
 * HTTP 动态 API 任务执行器
 */
export class HttpJobExecutor implements JobExecutor {
  supports(_jobKey: string): boolean {
    // 作为兜底执行器
    return true;
  }

  async execute(
    job: { jobKey: string; parameters?: string | null; name: string },
    _db: AppDatabase
  ): Promise<JobExecutorResult> {
    const apiTask = await findEnabledByKey(job.jobKey);
    if (!apiTask) {
      return {
        status: false,
        errorMessage: `Job key "${job.jobKey}" 未在静态注册表中找到，也未找到匹配的 API Task 定义。`,
      };
    }

    try {
      const { request, notification } = parseCronParameters(job.parameters);
      const result = await executeApiTask(apiTask, request);
      if (result.success) {
        if (notification) {
          let text: string;
          try {
            text = formatCronNotification(
              job.name,
              result.responseBody,
              notification
            );
          } catch (error: unknown) {
            const message =
              error instanceof Error ? error.message : String(error);
            await registry.base.webhook.send({
              source: notification.webhookSource,
              text: `【${notification.title?.trim() || job.name}】\n采集成功，但响应解析失败：${message.slice(0, 500)}`,
            });
            throw error;
          }
          await registry.base.webhook.send({
            source: notification.webhookSource,
            text,
          });
          return {
            status: true,
            responseBody: text,
          };
        }
        return {
          status: true,
          responseBody: result.responseBody,
        };
      } else {
        if (notification) {
          await registry.base.webhook.send({
            source: notification.webhookSource,
            text: `【${notification.title?.trim() || job.name}】\n采集失败：HTTP ${result.statusCode} ${result.statusText ?? ""}`.trim(),
          });
        }
        return {
          status: false,
          outcomeUnknown: result.statusCode === 0 || result.statusCode === 408,
          errorMessage: `HTTP ${result.statusCode}: ${result.responseBody.slice(0, 500)}`,
          responseBody: notification
            ? result.responseBody.slice(0, 20_000)
            : result.responseBody,
        };
      }
    } catch (err: unknown) {
      return {
        status: false,
        outcomeUnknown: true,
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export const jobExecutors: JobExecutor[] = [
  new StaticJobExecutor(),
  new HttpJobExecutor(),
];
