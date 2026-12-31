import type { AddressInfo } from 'node:net';
import { serve, type ServerType } from '@hono/node-server';

export interface NodeListenInput {
  port: string | undefined;
  host?: string | undefined;
}

export interface NodeListenConfig {
  port: number;
  hostname: string;
}

const DECIMAL_PORT_PATTERN = /^(?:0|[1-9]\d*)$/;
const LOOPBACK_DYNAMIC_HOSTS = new Set(['127.0.0.1', '::1']);
const MAX_TCP_PORT = 65535;

/** 解析并校验 Node 监听地址与端口。仅显式回环地址允许 PORT=0 动态分配。 */
export function resolveNodeListenConfig(input: NodeListenInput): NodeListenConfig {
  const rawPort = input.port;
  if (rawPort === undefined || rawPort.trim() === '') {
    throw new Error('Env:PORT is missing');
  }
  if (!DECIMAL_PORT_PATTERN.test(rawPort)) {
    throw new Error('Env:PORT must be a decimal integer between 0 and 65535');
  }
  const port = Number(rawPort);
  if (!Number.isSafeInteger(port) || port < 0 || port > MAX_TCP_PORT) {
    throw new Error('Env:PORT must be between 0 and 65535');
  }
  const hostname = input.host || '0.0.0.0';
  if (port === 0 && !LOOPBACK_DYNAMIC_HOSTS.has(hostname)) {
    throw new Error('Env:PORT=0 requires HOST=127.0.0.1 or HOST=::1');
  }
  return { port, hostname };
}

/** 按实际监听地址生成启动日志 URL，避免 PORT=0 或通配地址误报端口。 */
export function formatListenUrl(info: AddressInfo): string {
  const address = info.address;
  if (address === '0.0.0.0' || address === '::') {
    return `http://localhost:${info.port}`;
  }
  const host = address.includes(':') ? `[${address}]` : address;
  return `http://${host}:${info.port}`;
}

/** 只有监听成功后才交给调用方启动后台任务。 */
export function bindNodeServer(
  listen: NodeListenConfig,
  fetch: Parameters<typeof serve>[0]['fetch'],
): Promise<{ server: ServerType; url: string }> {
  return new Promise((resolve, reject) => {
    const server = serve({ ...listen, fetch }, (info) => {
      server.off('error', reject);
      resolve({ server, url: formatListenUrl(info) });
    });
    server.once('error', reject);
  });
}
