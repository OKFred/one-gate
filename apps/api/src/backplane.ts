import { bindWorkerEnvironment } from './worker-profile.js';
import { authenticateBackplaneRequest, readBackplaneJson } from '@hodor/core/runtime/backplane.js';
import { isTotpAttemptInput } from '@hodor/admin/system/auth/totp-gate/infrastructure/http-coordinator.js';
import { verifyDeviceReportToken } from '@hodor/admin/mobile/device/facade.js';
import { isDeviceOwned } from '@hodor/admin/mobile/common/device-scope.js';
import { CloudflareTotpAttemptCoordinator, TotpGateCoordinator } from './totp-gate-coordinator.js';
import { withMobileOpsPersistence, type MobileOpsEnvironment } from './mobile-ops-persistence.js';

type BackplaneBindings = Pick<
  BackplaneEnv,
  'BACKPLANE_TOKEN' | 'MOBILE_OPS_ALLOWED_ORIGINS' | 'MOBILE_OPS' | 'TOTP_GATE_COORDINATOR'
> &
  MobileOpsEnvironment;

export { MobileOpsSession } from './mobile-ops-session.js';
export { TotpGateCoordinator };

function failure(status: number, code: string): Response {
  return Response.json({ ok: false, code }, { status, headers: { 'cache-control': 'no-store' } });
}

function mobileControlBody(
  value: unknown,
  sessionId: string,
  action: string,
): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const body = value as Record<string, unknown>;
  if (action === 'close') return Object.keys(body).length === 0 ? {} : undefined;
  if (typeof body.ticketHash !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.ticketHash))
    return undefined;
  if (action === 'ticket') return { ticketHash: body.ticketHash };
  if (
    body.sessionId !== sessionId ||
    typeof body.clientId !== 'string' ||
    !body.clientId ||
    body.clientId.length > 128 ||
    /\p{Cc}/u.test(body.clientId) ||
    !Number.isSafeInteger(body.actorId) ||
    Number(body.actorId) < 1 ||
    !Number.isSafeInteger(body.expiresAt) ||
    Number(body.expiresAt) <= Date.now() ||
    Number(body.expiresAt) > Date.now() + 30 * 60_000
  )
    return undefined;
  return {
    sessionId,
    clientId: body.clientId,
    actorId: body.actorId,
    expiresAt: body.expiresAt,
    ticketHash: body.ticketHash,
  };
}

async function internalControl(request: Request, env: BackplaneBindings): Promise<Response> {
  if (!authenticateBackplaneRequest(request, env.BACKPLANE_TOKEN))
    return failure(401, 'BACKPLANE_UNAUTHORIZED');
  if (request.method !== 'POST') return failure(405, 'BACKPLANE_METHOD_NOT_ALLOWED');
  const path = new URL(request.url).pathname;
  const mobile = /^\/internal\/mobile\/(ops_[A-Za-z0-9_-]{8,96})\/(init|ticket|close)$/.exec(path);
  if (path !== '/internal/totp/verify' && !mobile) return failure(404, 'BACKPLANE_NOT_FOUND');
  let body: unknown;
  try {
    body = await readBackplaneJson(request);
  } catch {
    return failure(400, 'BACKPLANE_INVALID_BODY');
  }
  if (path === '/internal/totp/verify') {
    if (!isTotpAttemptInput(body)) return failure(400, 'BACKPLANE_INVALID_BODY');
    const coordinator = new CloudflareTotpAttemptCoordinator(
      env.TOTP_GATE_COORDINATOR as DurableObjectNamespace<TotpGateCoordinator>,
    );
    return Response.json(await coordinator.verifyAttempt(body), {
      headers: { 'cache-control': 'no-store' },
    });
  }
  if (!mobile) return failure(404, 'BACKPLANE_NOT_FOUND');
  const [, sessionId, action] = mobile;
  const payload = mobileControlBody(body, sessionId, action);
  if (!payload) return failure(400, 'BACKPLANE_INVALID_BODY');
  if (typeof payload.clientId === 'string' && !isDeviceOwned(payload.clientId))
    return failure(403, 'BACKPLANE_CONTROL_REJECTED');
  const response = await env.MOBILE_OPS.getByName(sessionId).fetch(
    `https://mobile-ops.internal/${action}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ops-internal': '1' },
      body: JSON.stringify(payload),
    },
  );
  await response.body?.cancel();
  return response.status === 200
    ? Response.json({ ok: true }, { headers: { 'cache-control': 'no-store' } })
    : failure(response.status, 'BACKPLANE_CONTROL_REJECTED');
}

/** Public sockets retain the existing device token / origin + one-time ticket protocol. */
async function websocketUpgrade(request: Request, env: BackplaneBindings): Promise<Response> {
  const match = /^\/api\/v1\/admin\/mobile\/device-ops\/ws\/(ops_[A-Za-z0-9_-]{8,96})$/.exec(
    new URL(request.url).pathname,
  );
  if (!match) return failure(404, 'BACKPLANE_NOT_FOUND');
  if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket')
    return new Response('Expected WebSocket upgrade', { status: 426 });
  return withMobileOpsPersistence(env, async (persistence) => {
    const sessionId = match[1];
    const row = await persistence.findSession(sessionId);
    if (
      !row ||
      row.activeClientId !== row.clientId ||
      !isDeviceOwned(row.clientId) ||
      row.expiresAtUtc <= Date.now()
    )
      return new Response('Operations session is unavailable', { status: 410 });
    const headers = new Headers(request.headers);
    for (const name of ['x-ops-internal', 'x-ops-role', 'x-ops-client-id', 'x-ops-ticket'])
      headers.delete(name);
    const authorization = headers.get('authorization') || '';
    const deviceToken = authorization.startsWith('Device ') ? authorization.slice(7) : '';
    if (deviceToken) {
      try {
        await verifyDeviceReportToken(row.clientId, deviceToken);
      } catch {
        return new Response('Invalid device credentials', { status: 401 });
      }
      headers.set('x-ops-role', 'device');
      headers.set('x-ops-client-id', row.clientId);
    } else {
      const allowed = env.MOBILE_OPS_ALLOWED_ORIGINS.split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      if (!allowed.includes(headers.get('origin') || ''))
        return new Response('Origin is not allowed', { status: 403 });
      const protocols = (headers.get('sec-websocket-protocol') || '')
        .split(',')
        .map((value) => value.trim());
      const ticket = protocols.find((value) => value.startsWith('ticket.'));
      if (!protocols.includes('autojs6-ops-v1') || !ticket)
        return new Response('Missing operations ticket', { status: 401 });
      headers.set('x-ops-role', 'operator');
      headers.set('x-ops-ticket', ticket.slice(7));
    }
    headers.delete('authorization');
    return env.MOBILE_OPS.getByName(sessionId).fetch(new Request(request, { headers }));
  });
}

export default {
  async fetch(request: Request, env: BackplaneBindings): Promise<Response> {
    if (env.ONE_GATE_MAINTENANCE === '1') return failure(503, 'SERVICE_MAINTENANCE');
    try {
      const devices = bindWorkerEnvironment(env);
      const path = new URL(request.url).pathname;
      if (devices?.length === 0 && path !== '/internal/totp/verify')
        return failure(403, 'BACKPLANE_CONTROL_REJECTED');
      return await (path.startsWith('/internal/')
        ? internalControl(request, env)
        : websocketUpgrade(request, env));
    } catch {
      return failure(503, 'BACKPLANE_UNAVAILABLE');
    }
  },
} satisfies ExportedHandler<BackplaneEnv>;
