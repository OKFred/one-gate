import createApp from './index.js';
import { ensureAdminRegistry } from '@hodor/admin/register.js';
import { setD1Binding } from '@hodor/core/db/index.js';
import { setKVBinding } from '@hodor/core/middleware/cache/index.js';
import { bindWorkerEnvironment, type WorkerProfileBindings } from './worker-profile.js';
import { withWorkerPostgres } from '@hodor/core/db/postgresql/drivers.js';
import { verifyDeviceReportToken } from '@hodor/admin/mobile/device/facade.js';
import { isDeviceOwned } from '@hodor/admin/mobile/common/device-scope.js';
import { runMaintenance } from './maintenance.js';
import { runOwnedMaintenance } from './background-ownership.js';
import { readinessPayload } from './runtime-readiness.js';
import { createTotpGateCenter } from '@hodor/admin/system/auth/totp-gate/index.js';
import { CloudflareTotpAttemptCoordinator } from './totp-gate-coordinator.js';
export { MobileOpsSession } from './mobile-ops-session.js';
export { TotpGateCoordinator } from './totp-gate-coordinator.js';

let app: ReturnType<typeof createApp> | null = null;

type DatabaseBindings = Env &
  WorkerProfileBindings & {
    readonly HYPERDRIVE?: Hyperdrive;
    readonly BACKPLANE?: Fetcher;
    readonly ASSETS?: Fetcher;
    readonly ONE_GATE_MAINTENANCE?: string;
  };

function validateDatabaseBackend(env: DatabaseBindings): void {
  const selected = env.DATABASE_BACKEND;
  if (selected && !['sqlite', 'd1', 'postgresql'].includes(selected))
    throw new Error('Unsupported DATABASE_BACKEND configuration');
}

function postgresConfiguration(env: DatabaseBindings) {
  if (!env.HYPERDRIVE?.connectionString)
    throw new Error('PostgreSQL requires a Hyperdrive binding');
  return {
    connectionString: env.HYPERDRIVE.connectionString,
    schema: env.PG_SCHEMA || 'one_gate',
  };
}

/** Construct HTTP routes only on the first fetch in this Worker isolate. */
function getApp(): ReturnType<typeof createApp> {
  if (!app) {
    app = createApp({
      resolveTotpGateCenter: (context) =>
        createTotpGateCenter(
          new CloudflareTotpAttemptCoordinator(context.env.TOTP_GATE_COORDINATOR),
        ),
    });
  }
  return app;
}

/** Handle the dedicated device-operations WebSocket upgrade route. */
async function handleMobileOpsUpgrade(request: Request, env: Env): Promise<Response | null> {
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return null;
  const url = new URL(request.url);
  const matched = /^\/api\/v1\/admin\/mobile\/device-ops\/ws\/(ops_[A-Za-z0-9_-]{8,96})$/.exec(
    url.pathname,
  );
  if (!matched) return null;
  const sessionId = matched[1];
  const row = await env.DB.prepare(
    `SELECT client_id AS clientId, active_client_id AS activeClientId, expires_at_utc AS expiresAtUtc
     FROM admin_mobile_device_ops_session WHERE session_id = ?`,
  )
    .bind(sessionId)
    .first<{
      clientId: string;
      activeClientId: string | null;
      expiresAtUtc: number;
    }>();
  if (
    !row ||
    row.activeClientId !== row.clientId ||
    !isDeviceOwned(row.clientId) ||
    row.expiresAtUtc <= Date.now()
  ) {
    return new Response('Operations session is unavailable', { status: 410 });
  }

  const headers = new Headers(request.headers);
  headers.delete('x-ops-internal');
  headers.delete('x-ops-role');
  headers.delete('x-ops-client-id');
  headers.delete('x-ops-ticket');
  const authorization = headers.get('authorization') || '';
  const deviceToken = authorization.startsWith('Device ')
    ? authorization.slice('Device '.length)
    : '';
  let role: 'device' | 'operator';
  if (deviceToken) {
    try {
      await verifyDeviceReportToken(row.clientId, deviceToken);
    } catch {
      return new Response('Invalid device credentials', { status: 401 });
    }
    role = 'device';
    headers.set('x-ops-client-id', row.clientId);
  } else {
    const allowedOrigins = (env.MOBILE_OPS_ALLOWED_ORIGINS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    const origin = headers.get('origin') || '';
    if (!allowedOrigins.includes(origin)) {
      return new Response('Origin is not allowed', { status: 403 });
    }
    const protocols = (headers.get('sec-websocket-protocol') || '')
      .split(',')
      .map((value) => value.trim());
    const ticketProtocol = protocols.find((value) => value.startsWith('ticket.'));
    if (!protocols.includes('autojs6-ops-v1') || !ticketProtocol) {
      return new Response('Missing operations ticket', { status: 401 });
    }
    role = 'operator';
    headers.set('x-ops-ticket', ticketProtocol.slice('ticket.'.length));
  }
  headers.delete('authorization');
  headers.set('x-ops-role', role);
  const stub = env.MOBILE_OPS.getByName(sessionId);
  return stub.fetch(new Request(request, { headers }));
}

export default {
  /**
   * Cloudflare Workers fetch handler.
   */
  async fetch(request: Request, env: DatabaseBindings, ctx: ExecutionContext) {
    const path = new URL(request.url).pathname;
    let devices: readonly string[] | undefined;
    try {
      devices = bindWorkerEnvironment(env);
      validateDatabaseBackend(env);
    } catch {
      return Response.json(
        path === '/readyz'
          ? readinessPayload(false, 'worker')
          : { ok: false, code: 'SERVICE_UNAVAILABLE' },
        {
          status: 503,
          headers: { 'cache-control': 'no-store' },
        },
      );
    }
    const calendarSubscription =
      path === '/calendar-subscription.ics' || path.startsWith('/calendar-subscription.ics/');
    if (
      env.ASSETS &&
      !calendarSubscription &&
      path !== '/api' &&
      !path.startsWith('/api/') &&
      !['/healthCheck', '/readyz', '/version.json'].includes(path)
    )
      return env.ASSETS.fetch(request);
    if (
      env.ONE_GATE_MAINTENANCE === '1' &&
      !['/healthCheck', '/readyz', '/version.json'].includes(new URL(request.url).pathname)
    )
      return Response.json(
        {
          ok: false,
          code: 'MAINTENANCE_MODE',
          message: 'Service is under maintenance. Please try again later.',
          data: {},
        },
        {
          status: 503,
          headers: { 'retry-after': '60', 'cache-control': 'no-store' },
        },
      );
    if (
      request.headers.get('upgrade')?.toLowerCase() === 'websocket' &&
      /^\/api\/v1\/admin\/mobile\/device-ops\/ws\/ops_[A-Za-z0-9_-]{8,96}$/.test(
        new URL(request.url).pathname,
      )
    ) {
      if (devices?.length === 0)
        return new Response('Operations session is unavailable', { status: 410 });
      if (env.BACKPLANE) return env.BACKPLANE.fetch(request);
    }
    if (env.DATABASE_BACKEND === 'postgresql') {
      if (env.KV) setKVBinding(env.KV);
      if (path === '/healthCheck' || path === '/version.json')
        return getApp().fetch(request, env, ctx);
      try {
        return await withWorkerPostgres(postgresConfiguration(env), async () => {
          const pending: Promise<unknown>[] = [];
          const context = new Proxy(ctx, {
            get(target, property) {
              if (property === 'waitUntil')
                return (promise: Promise<unknown>) => {
                  pending.push(promise);
                  target.waitUntil(promise);
                };
              const value: unknown = Reflect.get(target, property, target);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          try {
            return await getApp().fetch(request, env, context);
          } finally {
            // A deferred authentication/log task must finish before its request client closes.
            let completed = 0;
            while (completed < pending.length) {
              const batch = pending.slice(completed);
              completed = pending.length;
              await Promise.allSettled(batch);
            }
          }
        });
      } catch (error) {
        if (path === '/readyz')
          return Response.json(readinessPayload(false, 'worker'), {
            status: 503,
            headers: { 'cache-control': 'no-store' },
          });
        throw error;
      }
    }
    // 1. 将绑定注入数据库和缓存层
    if (env.DB) {
      setD1Binding(env.DB);
    }
    if (env.KV) {
      setKVBinding(env.KV);
    }

    const opsResponse = await handleMobileOpsUpgrade(request, env);
    if (opsResponse) return opsResponse;

    // 初始化应用及跨领域服务注册中心，并通过 Hono 处理请求
    return getApp().fetch(request, env, ctx);
  },

  /**
   * Cloudflare Workers scheduled event handler.
   */
  async scheduled(_event: ScheduledController, env: DatabaseBindings, ctx: ExecutionContext) {
    bindWorkerEnvironment(env);
    validateDatabaseBackend(env);
    if (env.ONE_GATE_MAINTENANCE === '1') return;
    if (env.DATABASE_BACKEND === 'postgresql') {
      if (env.KV) setKVBinding(env.KV);
      ctx.waitUntil(
        withWorkerPostgres(postgresConfiguration(env), async () => {
          ensureAdminRegistry();
          await runOwnedMaintenance('worker', runMaintenance);
        }),
      );
      return;
    }
    // 1. 将绑定注入数据库和缓存层
    if (env.DB) {
      setD1Binding(env.DB);
    }
    if (env.KV) {
      setKVBinding(env.KV);
    }

    // A scheduled event may arrive first. Register services without building HTTP routes.
    ensureAdminRegistry();

    // 执行待处理的定时任务
    ctx.waitUntil(runMaintenance());
  },
};
