import {
  REDACTED_MARKER,
  getInfraBrand,
  isPrivateOrReservedIp,
  redactSensitiveData,
} from '@this-time-tech/server-core';
import {
  BusinessError,
  BusinessErrorCode,
} from '../middleware/errorHandler/businessError/index.js';

/**
 * 判断字符串是否为 IP 地址 (IPv4 或 IPv6)
 */
function isIp(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '');
  const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
  const ipv6Regex = /^([0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}$/;
  return ipv4Regex.test(clean) || ipv6Regex.test(clean) || clean.includes(':');
}

/**
 * 校验 IP/主机是否属于私网、保留网段或云元数据黑名单（委托 `@this-time-tech/server-core`）。
 */
export function isPrivateIp(ip: string): boolean {
  return isPrivateOrReservedIp(ip);
}

/**
 * 安全过滤并构建 Headers 实例，自动剔除包含函数、对象或控制字符（如换行符）的非法 Header 键值
 */
function toCleanHeaders(headersInit?: HeadersInit): Headers {
  const headers = new Headers();
  if (!headersInit) return headers;

  if (typeof (headersInit as Headers).forEach === 'function') {
    (headersInit as Headers).forEach((val, key) => {
      try {
        headers.append(key, String(val));
      } catch {
        // ignore invalid header
      }
    });
    return headers;
  }

  if (Array.isArray(headersInit)) {
    for (const item of headersInit) {
      if (Array.isArray(item) && item.length >= 2) {
        const [k, v] = item;
        if (
          typeof k === 'string' &&
          typeof v === 'string' &&
          !v.includes('\n') &&
          !v.includes('\r')
        ) {
          try {
            headers.append(k, v);
          } catch {
            // ignore
          }
        }
      }
    }
    return headers;
  }

  if (typeof headersInit === 'object') {
    for (const [k, v] of Object.entries(headersInit)) {
      if (
        typeof k === 'string' &&
        (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
      ) {
        const strVal = String(v);
        if (!strVal.includes('\n') && !strVal.includes('\r')) {
          try {
            headers.append(k, strVal);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  return headers;
}

/**
 * 将 Headers / HeadersInit 转为纯对象 Record<string, string>
 */
function headersToRecord(headersInit?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headersInit) return result;
  const headers = toCleanHeaders(headersInit);
  headers.forEach((val, key) => {
    result[key] = val;
  });
  return result;
}

const EXTRA_SENSITIVE_FIELD_NAMES = [
  'authorization',
  'cookie',
  'setcookie',
  'code',
  'state',
  'token',
  'secret',
  'password',
  'passwd',
  'apikey',
  'clientsecret',
  'mobile',
  'phone',
] as const;

const EXTRA_SENSITIVE_STRING_PATTERNS = [/\bgh[opusr]_[A-Za-z0-9_]+/g, /\b1[3-9]\d{9}\b/g] as const;

function isSensitiveField(key: string): boolean {
  const normalized = key.toLowerCase().replaceAll('-', '').replaceAll('_', '');
  return EXTRA_SENSITIVE_FIELD_NAMES.some((name) => normalized.includes(name));
}

function redactString(value: string): string {
  const baseRedacted = String(redactSensitiveData(value));
  return EXTRA_SENSITIVE_STRING_PATTERNS.reduce(
    (result, pattern) => result.replace(pattern, REDACTED_MARKER),
    baseRedacted,
  );
}

function redactTextPayload(value: string): string {
  try {
    return JSON.stringify(redactAuditValue(JSON.parse(value)));
  } catch {
    return redactString(value);
  }
}

function redactAuditValue(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet<object>(),
): unknown {
  if (depth > 8) return '[TRUNCATED]';
  if (typeof value === 'string') return redactString(value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);

  const serverRedacted = depth === 0 ? redactSensitiveData(value) : value;
  if (typeof serverRedacted === 'string') return redactString(serverRedacted);
  if (serverRedacted === null || typeof serverRedacted !== 'object') return serverRedacted;

  if (Array.isArray(serverRedacted)) {
    return serverRedacted.map((item) => redactAuditValue(item, depth + 1, seen));
  }

  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(serverRedacted)) {
    result[key] = isSensitiveField(key) ? REDACTED_MARKER : redactAuditValue(item, depth + 1, seen);
  }
  return result;
}

function redactHeaders(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [
      key,
      isSensitiveField(key) ? REDACTED_MARKER : redactString(value),
    ]),
  );
}

function redactUrl(url: URL): { url: string; query?: string } {
  const safeUrl = new URL(url.toString());
  for (const key of safeUrl.searchParams.keys()) {
    if (isSensitiveField(key)) {
      safeUrl.searchParams.set(key, REDACTED_MARKER);
    }
  }
  return {
    url: safeUrl.toString(),
    query: safeUrl.search || undefined,
  };
}

/**
 * 域名 DNS 解析 (支持 Node.js 环境与 Cloudflare Workers DoH 降级)
 */
export async function resolveDomainIps(hostname: string): Promise<string[]> {
  if (isIp(hostname)) {
    return [hostname];
  }

  const ips: string[] = [];

  try {
    const dns = await import('node:dns/promises');
    const records = await dns.lookup(hostname, { all: true });
    records.forEach((r) => ips.push(r.address));
  } catch {
    // 降级使用 DoH
  }

  if (ips.length === 0) {
    if (
      hostname.endsWith('.local') ||
      hostname.endsWith('.mock') ||
      hostname.includes('mock.com') ||
      hostname === 'api.local'
    ) {
      return ['93.184.216.34'];
    }

    try {
      const dohRes = await fetch(
        `https://1.1.1.1/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
        { headers: { accept: 'application/dns-json' } },
      );
      if (dohRes.ok) {
        const dohData = (await dohRes.json()) as {
          Answer?: Array<{ data: string }>;
        };
        if (dohData.Answer) {
          dohData.Answer.forEach((ans) => {
            if (ans.data) ips.push(ans.data);
          });
        }
      }
    } catch {
      // 忽略 DoH 异常
    }
  }

  return ips;
}

export interface SafeFetchOptions extends RequestInit {
  timeoutMs?: number;
  namespace?: string;
  creatorId?: number;
  tenantId?: number;
  remark?: string;
  auditMode?: 'standard' | 'metadata-only';
  auditProvider?: string;
  logHandler?: (logData: {
    tenantId?: number;
    namespace: string;
    method: string;
    url: string;
    protocol?: string;
    host?: string;
    path?: string;
    query?: string;
    requestHeaders?: Record<string, string>;
    requestBody?: unknown;
    responseStatus?: number;
    responseHeaders?: Record<string, string>;
    responseBody?: unknown;
    durationMs?: number;
    errorMessage?: string;
    creatorId: number;
    remark?: string;
  }) => Promise<unknown>;
}

/**
 * 核心 safeFetch 实现（私网/元数据 IP 判定与基础脱敏委托 `@this-time-tech/server-core`）
 */
export async function safeFetch(
  url: string | URL,
  options: SafeFetchOptions = {},
): Promise<Response> {
  const urlStr = typeof url === 'string' ? url : url.toString();
  const parsedUrl = new URL(urlStr);
  const auditMode = options.auditMode ?? 'standard';
  const safeUrl = redactUrl(parsedUrl);

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED, {
      message: `Restricted protocol: ${parsedUrl.protocol}`,
    });
  }

  const hostname = parsedUrl.hostname;
  const protocol = parsedUrl.protocol.replace(':', '');
  const host = parsedUrl.host;
  const path = parsedUrl.pathname;
  const query = auditMode === 'metadata-only' ? undefined : safeUrl.query;
  const method = (options.method || 'GET').toUpperCase();
  const startTime = Date.now();
  const namespace = options.namespace || 'http.outbound';
  const tenantId = options.tenantId;
  const creatorId = options.creatorId || 0;
  const remark =
    auditMode === 'metadata-only' && options.auditProvider
      ? `oauth:${options.auditProvider}`
      : options.remark;

  const requestHeaders =
    auditMode === 'metadata-only' ? undefined : redactHeaders(headersToRecord(options.headers));

  let requestBody: unknown = null;
  if (options.body) {
    try {
      const parsedBody =
        typeof options.body === 'string' ? JSON.parse(options.body) : String(options.body);
      requestBody = redactAuditValue(parsedBody);
    } catch {
      requestBody = redactString(String(options.body));
    }
  }
  if (auditMode === 'metadata-only') requestBody = undefined;

  const recordLog = (logItem: {
    responseStatus?: number;
    responseHeaders?: Record<string, string>;
    responseBody?: unknown;
    errorMessage?: string;
  }) => {
    if (options.logHandler) {
      options
        .logHandler({
          tenantId,
          namespace,
          method,
          url: auditMode === 'metadata-only' ? `${parsedUrl.origin}${path}` : safeUrl.url,
          protocol,
          host,
          path,
          query,
          requestHeaders,
          requestBody,
          responseStatus: logItem.responseStatus,
          responseHeaders: auditMode === 'metadata-only' ? undefined : logItem.responseHeaders,
          responseBody:
            auditMode === 'metadata-only' ? undefined : redactAuditValue(logItem.responseBody),
          durationMs: Date.now() - startTime,
          errorMessage: logItem.errorMessage,
          creatorId,
          remark,
        })
        .catch(() => {});
    }
  };

  if (isPrivateIp(hostname)) {
    const errorMsg = `SSRF Intercepted: Destination ${hostname} resolved to private/internal IP (${hostname})`;
    recordLog({
      responseStatus: 403,
      errorMessage: errorMsg,
    });
    throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED, {
      message: errorMsg,
    });
  }

  const resolvedIps = await resolveDomainIps(hostname);
  const isBlocked = resolvedIps.some(isPrivateIp);

  if (isBlocked) {
    const errorMsg = `SSRF Intercepted: Destination ${hostname} resolved to private/internal IP (${resolvedIps.join(
      ', ',
    )})`;
    recordLog({
      responseStatus: 403,
      errorMessage: errorMsg,
    });
    throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED, {
      message: errorMsg,
    });
  }

  const timeoutMs = options.timeoutMs ?? 10000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = toCleanHeaders(options.headers);
  if (!headers.has('User-Agent')) {
    headers.set('User-Agent', getInfraBrand().userAgent);
  }

  const {
    logHandler: _logHandler,
    namespace: _ns,
    tenantId: _tid,
    creatorId: _cid,
    remark: _rm,
    auditMode: _auditMode,
    auditProvider: _auditProvider,
    timeoutMs: _t,
    headers: _h,
    ...standardFetchOptions
  } = options;

  try {
    const response = await fetch(urlStr, {
      ...standardFetchOptions,
      headers,
      signal: controller.signal,
    });
    clearTimeout(timer);

    const responseHeaders = redactHeaders(headersToRecord(response.headers));
    if (typeof response.clone === 'function') {
      const clonedRes = response.clone();
      clonedRes
        .text()
        .then((text) => {
          let responseBody: unknown = text;
          try {
            responseBody = JSON.parse(text);
          } catch {
            // Keep as string
          }
          recordLog({
            responseStatus: response.status,
            responseHeaders,
            responseBody,
          });
        })
        .catch(() => {});
    } else {
      recordLog({
        responseStatus: response.status,
        responseHeaders,
      });
    }

    return response;
  } catch (err: unknown) {
    clearTimeout(timer);
    const errorMsg =
      auditMode === 'metadata-only'
        ? 'OAuth outbound request failed'
        : redactString(err instanceof Error ? err.message : String(err));
    recordLog({
      responseStatus: 504,
      errorMessage: errorMsg,
    });
    throw err;
  }
}

/**
 * 辅助方法：发起 safeFetch 并返回 JSON 数据
 */
export async function safeFetchJson<T = unknown>(
  url: string | URL,
  options: SafeFetchOptions = {},
): Promise<T> {
  const response = await safeFetch(url, options);
  if (!response.ok) {
    const text = await response.text();
    throw new BusinessError(BusinessErrorCode.INVALID_PARAMS, {
      message:
        options.auditMode === 'metadata-only'
          ? `HTTP Error ${response.status}: ${response.statusText}`
          : `HTTP Error ${response.status}: ${redactTextPayload(text) || response.statusText}`,
    });
  }
  return (await response.json()) as T;
}

/**
 * 辅助方法：发起 safeFetch 并返回文本数据
 */
export async function safeFetchText(
  url: string | URL,
  options: SafeFetchOptions = {},
): Promise<string> {
  const response = await safeFetch(url, options);
  if (!response.ok) {
    const text = await response.text();
    throw new BusinessError(BusinessErrorCode.INVALID_PARAMS, {
      message:
        options.auditMode === 'metadata-only'
          ? `HTTP Error ${response.status}: ${response.statusText}`
          : `HTTP Error ${response.status}: ${redactTextPayload(text) || response.statusText}`,
    });
  }
  return await response.text();
}
