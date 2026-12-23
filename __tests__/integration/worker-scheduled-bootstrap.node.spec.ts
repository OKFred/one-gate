import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecycleBinResourceAdapter } from '@hodor/core/db/recycle-bin.js';

const mocks = vi.hoisted(() => ({
  registerEnterprise: vi.fn(),
  mailRead: vi.fn(async () => undefined),
  cloudflareUsage: vi.fn(async () => undefined),
  cleanupDeviceOpsAudits: vi.fn(async () => undefined),
  cleanupExpiredDeviceEvents: vi.fn(async () => undefined),
  createApp: vi.fn(),
  fetch: vi.fn<
    (request: Request, bindings: unknown, context: ExecutionContext) => Promise<Response>
  >(async () => new Response('http-ready')),
  ensureAdminRegistry: vi.fn(),
  postgresActive: false,
  postgresClosed: vi.fn(),
  postgresRun: vi.fn(),
  owned: vi.fn(),
  environment: {} as Record<string, unknown>,
  expireDeviceOpsSessions: vi.fn(async () => undefined),
  getEnv: vi.fn<(_key: string) => string | undefined>(),
  markTimedOutDevicesOffline: vi.fn(async () => undefined),
  runPendingJobs: vi.fn(async () => undefined),
  departmentCleanup: vi.fn(async () => ({
    deletedCount: 0,
    remainingExpired: 0,
    oldestExpiredTimeUtc: null,
  })),
  roleCleanup: vi.fn(async () => ({
    deletedCount: 0,
    remainingExpired: 0,
    oldestExpiredTimeUtc: null,
  })),
  archiveCleanup: vi.fn(async () => ({
    deletedCount: 0,
    remainingExpired: 0,
    oldestExpiredTimeUtc: null,
  })),
  setD1Binding: vi.fn(),
  setEnv: vi.fn(),
  setKVBinding: vi.fn(),
  timeoutExpiredDeviceTasks: vi.fn(async () => undefined),
  timeoutExpiredClientDeployments: vi.fn(async () => undefined),
  verifyDeviceReportToken: vi.fn(async () => undefined),
}));

vi.mock('../../apps/api/src/index.js', () => ({ default: mocks.createApp }));
vi.mock('@hodor/enterprise/register.js', () => ({
  initEnterpriseRegistry: mocks.registerEnterprise,
}));
vi.mock('@hodor/admin/mail/inbox/application.js', () => ({ runScheduledMailRead: mocks.mailRead }));
vi.mock('@hodor/admin/register.js', () => ({
  ensureAdminRegistry: mocks.ensureAdminRegistry,
}));
vi.mock('@hodor/core/db/postgresql/drivers.js', () => ({
  withWorkerPostgres: mocks.postgresRun,
}));
vi.mock('../../apps/api/src/background-ownership.js', () => ({
  runOwnedMaintenance: mocks.owned,
}));
vi.mock('../../apps/api/src/mobile-ops-session.js', () => ({ MobileOpsSession: class {} }));
vi.mock('../../apps/api/src/totp-gate-coordinator.js', () => ({
  CloudflareTotpAttemptCoordinator: class {},
  TotpGateCoordinator: class {},
}));
vi.mock('@hodor/admin/system/auth/totp-gate/index.js', () => ({
  createTotpGateCenter: vi.fn(),
}));
vi.mock('@hodor/core/db/index.js', () => ({
  setD1Binding: mocks.setD1Binding,
}));
vi.mock('@hodor/core/middleware/cache/index.js', () => ({
  setKVBinding: mocks.setKVBinding,
}));
vi.mock('@hodor/core/utils/env.js', () => ({
  getEnv: mocks.getEnv,
  setEnv: mocks.setEnv,
}));
vi.mock('@hodor/admin/maintenance/cron/scheduler.js', () => ({
  runPendingJobs: mocks.runPendingJobs,
}));
vi.mock('@hodor/admin/maintenance/cloudflare-usage/index.js', () => ({
  runCloudflareUsageMaintenance: mocks.cloudflareUsage,
}));
vi.mock('@hodor/admin/system/department/facade.js', () => ({
  departmentRecycleBinAdapter: {
    resourceType: 'department',
    labelKey: 'business.department',
    can: async () => true,
    list: async () => ({ total: 0, list: [] }),
    restore: async ({ id }) => id,
    purge: async ({ id }) => id,
    purgeExpired: mocks.departmentCleanup,
  } satisfies RecycleBinResourceAdapter,
}));
vi.mock('@hodor/admin/system/role/facade.js', () => ({
  roleRecycleBinAdapter: {
    resourceType: 'role',
    labelKey: 'businessType.admin.system.role',
    can: async () => true,
    list: async () => ({ total: 0, list: [] }),
    restore: async ({ id }) => id,
    purge: async ({ id }) => id,
    purgeExpired: mocks.roleCleanup,
  } satisfies RecycleBinResourceAdapter,
}));
vi.mock('@hodor/admin/maintenance/compliance/department-cleanup.js', () => ({
  purgeExpiredDepartmentArchives: mocks.archiveCleanup,
}));
vi.mock('@hodor/admin/mobile/async-task/facade.js', () => ({
  timeoutExpiredDeviceTasks: mocks.timeoutExpiredDeviceTasks,
}));
vi.mock('@hodor/admin/mobile/client-deployment/facade.js', () => ({
  timeoutExpiredClientDeployments: mocks.timeoutExpiredClientDeployments,
}));
vi.mock('@hodor/admin/mobile/device/facade.js', () => ({
  cleanupExpiredDeviceEvents: mocks.cleanupExpiredDeviceEvents,
  markTimedOutDevicesOffline: mocks.markTimedOutDevicesOffline,
  verifyDeviceReportToken: mocks.verifyDeviceReportToken,
}));
vi.mock('@hodor/admin/mobile/device-ops/facade.js', () => ({
  cleanupDeviceOpsAudits: mocks.cleanupDeviceOpsAudits,
  expireDeviceOpsSessions: mocks.expireDeviceOpsSessions,
}));

describe('Worker scheduled bootstrap', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.postgresActive = false;
    mocks.environment = {};
    mocks.setEnv.mockImplementation((env: object) => {
      Object.assign(mocks.environment, env);
    });
    mocks.getEnv.mockImplementation((key: string) =>
      typeof mocks.environment[key] === 'string' ? String(mocks.environment[key]) : undefined,
    );
    mocks.owned.mockImplementation(async (runtime: string, operation: () => Promise<unknown>) => {
      if ((mocks.environment.BACKGROUND_EXECUTOR || 'worker') !== runtime) return false;
      await operation();
      return true;
    });
    mocks.postgresRun.mockImplementation(
      async (_configuration: unknown, operation: () => Promise<unknown>) => {
        mocks.postgresActive = true;
        try {
          return await operation();
        } finally {
          mocks.postgresActive = false;
          mocks.postgresClosed();
        }
      },
    );
    mocks.createApp.mockImplementation(() => {
      mocks.ensureAdminRegistry();
      return { fetch: mocks.fetch };
    });
  });

  async function harness(postgresql = false, overrides: Record<string, unknown> = {}) {
    const { default: worker } = await import('../../apps/api/src/worker.js');
    const env = {
      DB: {},
      KV: {},
      ...(postgresql
        ? {
            DATABASE_BACKEND: 'postgresql',
            HYPERDRIVE: { connectionString: 'postgresql://example.invalid' },
          }
        : {}),
      ...overrides,
    } as Parameters<typeof worker.scheduled>[1];
    const queued: Promise<unknown>[] = [];
    const waitUntil = vi.fn((promise: Promise<unknown>) => queued.push(promise));
    const ctx = {
      waitUntil,
      passThroughOnException: vi.fn(),
      props: {},
      exports: {},
    } as unknown as ExecutionContext;
    const tick = async () => {
      await worker.scheduled(
        { scheduledTime: Date.now(), cron: '* * * * *', noRetry: () => {} },
        env,
        ctx,
      );
      await Promise.all(queued.splice(0));
    };
    return { worker, env, ctx, waitUntil, tick };
  }

  it('registers services before cold scheduled work without constructing HTTP routes', async () => {
    const { env, waitUntil, tick } = await harness();
    await tick();
    expect(mocks.setD1Binding).toHaveBeenCalledWith(env.DB);
    expect(mocks.setKVBinding).toHaveBeenCalledWith(env.KV);
    expect(mocks.setEnv).toHaveBeenCalledWith(env);
    expect(mocks.createApp).not.toHaveBeenCalled();
    expect(mocks.ensureAdminRegistry).toHaveBeenCalledTimes(1);
    expect(mocks.runPendingJobs).toHaveBeenCalledTimes(1);
    expect(mocks.mailRead).not.toHaveBeenCalled();
    expect(mocks.departmentCleanup).toHaveBeenCalledExactlyOnceWith({
      now: expect.any(Number),
      batchSize: 100,
    });
    expect(mocks.roleCleanup).toHaveBeenCalledExactlyOnceWith({
      now: expect.any(Number),
      batchSize: 100,
    });
    expect(mocks.archiveCleanup).toHaveBeenCalledExactlyOnceWith({
      now: expect.any(Number),
      batchSize: 100,
    });
    expect(mocks.setEnv.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.ensureAdminRegistry.mock.invocationCallOrder[0],
    );
    expect(mocks.ensureAdminRegistry.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.departmentCleanup.mock.invocationCallOrder[0],
    );
    expect(mocks.ensureAdminRegistry.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.runPendingJobs.mock.invocationCallOrder[0],
    );
    for (const maintenance of [
      mocks.timeoutExpiredDeviceTasks,
      mocks.timeoutExpiredClientDeployments,
      mocks.markTimedOutDevicesOffline,
      mocks.cleanupExpiredDeviceEvents,
      mocks.expireDeviceOpsSessions,
      mocks.cleanupDeviceOpsAudits,
      mocks.cloudflareUsage,
    ])
      expect(maintenance).toHaveBeenCalledTimes(1);
    expect(waitUntil).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'registers tenant access before a configured cold mail tick (PG %s)',
    async (postgres) => {
      const { tick } = await harness(postgres, { MAIL_READ_ACCOUNTS: '[]' });
      await tick();
      expect(mocks.mailRead).toHaveBeenCalledTimes(1);
      expect(mocks.registerEnterprise.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.mailRead.mock.invocationCallOrder[0],
      );
      expect(mocks.createApp).not.toHaveBeenCalled();
    },
  );

  it('keeps repeated scheduled events lightweight and builds HTTP once on later fetch', async () => {
    const { worker, env, ctx, tick } = await harness();
    await tick();
    await tick();
    expect(mocks.createApp).not.toHaveBeenCalled();
    await worker.fetch(new Request('https://example.invalid/healthCheck'), env, ctx);
    await worker.fetch(new Request('https://example.invalid/healthCheck'), env, ctx);
    await tick();
    expect(mocks.createApp).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.runPendingJobs).toHaveBeenCalledTimes(3);
  });

  it('does not rebuild HTTP when fetch arrives before scheduled', async () => {
    const { worker, env, ctx, tick } = await harness();
    await worker.fetch(new Request('https://example.invalid/healthCheck'), env, ctx);
    await tick();
    expect(mocks.createApp).toHaveBeenCalledTimes(1);
    expect(mocks.runPendingJobs).toHaveBeenCalledTimes(1);
  });

  it('forwards context fields and method receivers while draining nested database work', async () => {
    const { worker, env, ctx, waitUntil } = await harness(true);
    const tracing = {};
    const futureField = {};
    const fetcher = {} as Fetcher;
    const mapVirtualHost = vi.fn(function (this: ExecutionContext) {
      expect(this).toBe(ctx);
      return 'fixture-host';
    });
    const abort = vi.fn(function (this: ExecutionContext) {
      expect(this).toBe(ctx);
    });
    Object.assign(ctx, { mapVirtualHost, abort });
    Object.defineProperties(ctx, {
      tracing: {
        get() {
          expect(this).toBe(ctx);
          return tracing;
        },
      },
      futureField: {
        get() {
          expect(this).toBe(ctx);
          return futureField;
        },
      },
    });
    let finishFirst = () => {};
    let finishNested = () => {};
    const first = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    const nested = new Promise<void>((resolve) => {
      finishNested = resolve;
    });
    mocks.fetch.mockImplementationOnce(async (_request, _bindings, context) => {
      expect(context.props).toBe(ctx.props);
      expect(context.exports).toBe(ctx.exports);
      expect(context.tracing).toBe(tracing);
      expect(Reflect.get(context, 'futureField')).toBe(futureField);
      expect(context.mapVirtualHost(fetcher, 8787)).toBe('fixture-host');
      context.abort('fixture-abort');
      context.waitUntil(
        first.then(() => {
          expect(mocks.postgresActive).toBe(true);
          context.waitUntil(
            nested.then(() => {
              expect(mocks.postgresActive).toBe(true);
            }),
          );
        }),
      );
      return new Response('fixture-drained');
    });
    const pendingResponse = worker.fetch(
      new Request('https://example.com/api/v1/fixture'),
      env,
      ctx,
    );
    await vi.waitFor(() => expect(waitUntil).toHaveBeenCalledTimes(1));
    expect(mocks.postgresClosed).not.toHaveBeenCalled();
    finishFirst();
    await vi.waitFor(() => expect(waitUntil).toHaveBeenCalledTimes(2));
    expect(mocks.postgresClosed).not.toHaveBeenCalled();
    finishNested();
    expect(await (await pendingResponse).text()).toBe('fixture-drained');
    expect(mocks.postgresClosed).toHaveBeenCalledTimes(1);
    expect(mocks.postgresActive).toBe(false);
    expect(mapVirtualHost).toHaveBeenCalledExactlyOnceWith(fetcher, 8787);
    expect(abort).toHaveBeenCalledExactlyOnceWith('fixture-abort');
  });

  it('runs all shared maintenance in a live PostgreSQL scope without creating HTTP routes', async () => {
    const { tick } = await harness(true);
    mocks.cloudflareUsage.mockImplementationOnce(async () => {
      expect(mocks.postgresActive).toBe(true);
    });
    mocks.departmentCleanup.mockImplementationOnce(async () => {
      expect(mocks.postgresActive).toBe(true);
      return {
        deletedCount: 0,
        remainingExpired: 0,
        oldestExpiredTimeUtc: null,
      };
    });
    await tick();
    expect(mocks.createApp).not.toHaveBeenCalled();
    expect(mocks.setD1Binding).not.toHaveBeenCalled();
    expect(mocks.ensureAdminRegistry).toHaveBeenCalledTimes(1);
    expect(mocks.departmentCleanup).toHaveBeenCalledTimes(1);
    expect(mocks.roleCleanup).toHaveBeenCalledTimes(1);
    expect(mocks.archiveCleanup).toHaveBeenCalledTimes(1);
    expect(mocks.cloudflareUsage).toHaveBeenCalledExactlyOnceWith({
      runId: expect.any(String),
    });
    for (const maintenance of [
      mocks.runPendingJobs,
      mocks.timeoutExpiredDeviceTasks,
      mocks.timeoutExpiredClientDeployments,
      mocks.markTimedOutDevicesOffline,
      mocks.cleanupExpiredDeviceEvents,
      mocks.expireDeviceOpsSessions,
      mocks.cleanupDeviceOpsAudits,
    ])
      expect(maintenance).toHaveBeenCalledTimes(1);
    expect(mocks.postgresClosed).toHaveBeenCalledTimes(1);
  });

  it('closes the PostgreSQL scope and reports a failed retention tick', async () => {
    const { tick } = await harness(true);
    mocks.departmentCleanup.mockRejectedValueOnce(new Error('private failure'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(tick()).rejects.toThrow('Scheduled maintenance failed');
      expect(mocks.postgresClosed).toHaveBeenCalledTimes(1);
      expect(mocks.roleCleanup).toHaveBeenCalledTimes(1);
      expect(errors).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'scheduled_task_failed',
          task: 'retention',
        }),
      );
      expect(JSON.stringify(errors.mock.calls)).not.toContain('private failure');
    } finally {
      errors.mockRestore();
    }
  });
  it('keeps Worker HTTP active while Node owns background work', async () => {
    const { worker, env, ctx, tick } = await harness(true, {
      BACKGROUND_EXECUTOR: 'node',
    });
    await tick();
    expect(mocks.runPendingJobs).not.toHaveBeenCalled();
    expect(mocks.cloudflareUsage).not.toHaveBeenCalled();
    await worker.fetch(new Request('https://example.com/healthCheck'), env, ctx);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it('fails closed for API and scheduled work during maintenance', async () => {
    const { worker, env, ctx, tick, waitUntil } = await harness(true, {
      ONE_GATE_MAINTENANCE: '1',
    });
    await tick();
    const response = await worker.fetch(
      new Request('https://example.com/api/v1/admin/system/user/list', {
        method: 'POST',
      }),
      env,
      ctx,
    );
    expect(response.status).toBe(503);
    expect(waitUntil).not.toHaveBeenCalled();
    expect(mocks.postgresRun).not.toHaveBeenCalled();
    expect(mocks.createApp).not.toHaveBeenCalled();
  });

  it.each([
    { ONE_GATE_PROFILE: 'personal', PG_SCHEMA: 'one_gate_personal' },
    { ONE_GATE_PROFILE: 'business', PG_SCHEMA: 'one_gate_personal_other' },
    { ONE_GATE_DEVICE_IDS: 'phone' },
    { ONE_GATE_PROFILE: 'business', ONE_GATE_DEVICE_IDS: '+' },
  ])('rejects mixed cloud bindings before any access: %o', async (config) => {
    const forward = vi.fn();
    const { worker, env, ctx, tick, waitUntil } = await harness(true, {
      ...config,
      ASSETS: { fetch: forward },
      BACKPLANE: { fetch: forward },
    });
    for (const path of [
      '/readyz',
      '/index.html',
      '/api/v1/admin/system/auth/login',
      '/api/v1/admin/mobile/device-ops/ws/ops_fixture12345',
    ]) {
      const req = new Request('https://example.com' + path, { headers: { upgrade: 'websocket' } });
      expect((await worker.fetch(req, env, ctx)).status).toBe(503);
    }
    await expect(tick()).rejects.toThrow();
    for (const work of [
      forward,
      waitUntil,
      mocks.fetch,
      mocks.createApp,
      mocks.postgresRun,
      mocks.setKVBinding,
    ])
      expect(work).not.toHaveBeenCalled();
  });

  it('keeps business HTTP available with zero devices and never forwards legacy sessions', async () => {
    const forward = vi.fn();
    const { worker, env, ctx } = await harness(true, {
      ONE_GATE_PROFILE: 'business',
      ONE_GATE_DEVICE_IDS: '',
      BACKPLANE: { fetch: forward },
    });
    const req = new Request(
      'https://example.com/api/v1/admin/mobile/device-ops/ws/ops_fixture12345',
      {
        headers: { upgrade: 'websocket' },
      },
    );
    expect((await worker.fetch(req, env, ctx)).status).toBe(410);
    expect(forward).not.toHaveBeenCalled();
    expect(mocks.postgresRun).not.toHaveBeenCalled();
    expect(
      (await worker.fetch(new Request('https://example.com/healthCheck'), env, ctx)).status,
    ).toBe(200);
  });

  it('checks D1 operator ownership before passing a socket to the durable object', async () => {
    const getByName = vi.fn();
    const row = {
      clientId: 'private',
      activeClientId: 'private',
      expiresAtUtc: Date.now() + 30_000,
    };
    const { worker, env, ctx } = await harness(false, {
      ONE_GATE_PROFILE: 'business',
      ONE_GATE_DEVICE_IDS: 'business-phone',
      DB: { prepare: () => ({ bind: () => ({ first: async () => row }) }) },
      MOBILE_OPS: { getByName },
      MOBILE_OPS_ALLOWED_ORIGINS: 'https://example.com',
    });
    const req = new Request(
      'https://example.com/api/v1/admin/mobile/device-ops/ws/ops_fixture12345',
      {
        headers: {
          upgrade: 'websocket',
          origin: 'https://example.com',
          'sec-websocket-protocol': 'autojs6-ops-v1,ticket.fixture',
        },
      },
    );
    expect((await worker.fetch(req, env, ctx)).status).toBe(410);
    expect(getByName).not.toHaveBeenCalled();
  });
  it('serves non-API assets before opening a PostgreSQL connection', async () => {
    const assets = vi.fn(async () => new Response('fixture-asset'));
    const { worker, env, ctx } = await harness(true, {
      ASSETS: { fetch: assets },
      HYPERDRIVE: undefined,
    });
    const request = new Request('https://example.com/enterprise/assets/fixture.js');
    expect(await (await worker.fetch(request, env, ctx)).text()).toBe('fixture-asset');
    expect(assets).toHaveBeenCalledExactlyOnceWith(request);
    expect(mocks.postgresRun).not.toHaveBeenCalled();
    expect(mocks.createApp).not.toHaveBeenCalled();
  });
  it.each([
    ['/healthCheck', 'missing Hyperdrive'],
    ['/healthCheck', 'connection failure'],
    ['/version.json', 'missing Hyperdrive'],
    ['/version.json', 'connection failure'],
  ])(
    'keeps PostgreSQL liveness %s independent from %s while readiness fails closed',
    async (path, failure) => {
      const assets = vi.fn(async () => new Response('fixture-asset'));
      const { worker, env, ctx } = await harness(true, {
        ASSETS: { fetch: assets },
        VERSION: 'fixture-release',
        ...(failure === 'missing Hyperdrive' ? { HYPERDRIVE: undefined } : {}),
      });
      if (failure === 'connection failure')
        mocks.postgresRun.mockRejectedValueOnce(
          new Error('private connection string and driver detail'),
        );
      const request = new Request(`https://example.com${path}`);
      const response = await worker.fetch(request, env, ctx);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('http-ready');
      expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith(request, env, ctx);
      expect(mocks.createApp).toHaveBeenCalledTimes(1);
      expect(mocks.setEnv).toHaveBeenCalledWith(env);
      expect(mocks.setKVBinding).toHaveBeenCalledWith(env.KV);
      expect(mocks.setEnv.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.fetch.mock.invocationCallOrder[0],
      );
      expect(mocks.setKVBinding.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.fetch.mock.invocationCallOrder[0],
      );
      expect(mocks.postgresRun).not.toHaveBeenCalled();
      expect(mocks.setD1Binding).not.toHaveBeenCalled();
      expect(assets).not.toHaveBeenCalled();

      const readiness = await worker.fetch(new Request('https://example.com/readyz'), env, ctx);
      expect(readiness.status).toBe(503);
      expect(readiness.headers.get('cache-control')).toBe('no-store');
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
      expect(mocks.postgresRun).toHaveBeenCalledTimes(failure === 'connection failure' ? 1 : 0);
    },
  );
  it.each([
    ['/calendar-subscription.ics?token=fixture-token', 200],
    ['/calendar-subscription.ics/rejected?token=fixture-token', 404],
  ])('routes cold calendar protocol %s through the application', async (path, status) => {
    const assets = vi.fn(async () => new Response('fixture-asset'));
    const { worker, env, ctx } = await harness(true, {
      ASSETS: { fetch: assets },
    });
    const request = new Request(`https://example.com${path}`);
    mocks.fetch.mockImplementationOnce(async () => {
      expect(mocks.postgresActive).toBe(true);
      return new Response('fixture-calendar-protocol', { status });
    });
    const response = await worker.fetch(request, env, ctx);
    expect(response.status).toBe(status);
    expect(await response.text()).toBe('fixture-calendar-protocol');
    expect(assets).not.toHaveBeenCalled();
    expect(mocks.createApp).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).toHaveBeenCalledWith(
      request,
      env,
      expect.objectContaining({ waitUntil: expect.any(Function) }),
    );
    expect(mocks.postgresClosed).toHaveBeenCalledTimes(1);
    expect(mocks.setD1Binding).not.toHaveBeenCalled();
  });
  it.each(['/calendar-subscription.ics', '/calendar-subscription.ics/rejected'])(
    'freezes cold calendar protocol %s before assets or PostgreSQL',
    async (path) => {
      const assets = vi.fn(async () => new Response('fixture-asset'));
      const { worker, env, ctx } = await harness(true, {
        ASSETS: { fetch: assets },
        ONE_GATE_MAINTENANCE: '1',
        HYPERDRIVE: undefined,
      });
      const response = await worker.fetch(
        new Request(`https://example.com${path}?token=fixture-token`),
        env,
        ctx,
      );
      expect(response.status).toBe(503);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toMatchObject({
        ok: false,
        code: 'MAINTENANCE_MODE',
      });
      expect(assets).not.toHaveBeenCalled();
      expect(mocks.postgresRun).not.toHaveBeenCalled();
      expect(mocks.createApp).not.toHaveBeenCalled();
    },
  );
  it.each(['missing Hyperdrive', 'connection failure', 'invalid backend'])(
    'returns generic readiness 503 for %s before application construction',
    async (failure) => {
      const assets = vi.fn(async () => new Response('fixture-asset'));
      const { worker, env, ctx } = await harness(true, {
        ASSETS: { fetch: assets },
        VERSION: 'fixture-release',
        ...(failure === 'missing Hyperdrive' ? { HYPERDRIVE: undefined } : {}),
        ...(failure === 'invalid backend' ? { DATABASE_BACKEND: 'unsupported-fixture' } : {}),
      });
      if (failure === 'connection failure')
        mocks.postgresRun.mockRejectedValueOnce(
          new Error('private connection string and driver detail'),
        );
      const response = await worker.fetch(new Request('https://example.com/readyz'), env, ctx);
      expect(response.status).toBe(503);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({
        ok: false,
        runtime: 'worker',
        release: 'fixture-release',
      });
      expect(assets).not.toHaveBeenCalled();
      expect(mocks.createApp).not.toHaveBeenCalled();
      expect(mocks.setD1Binding).not.toHaveBeenCalled();
      expect(mocks.postgresRun).toHaveBeenCalledTimes(failure === 'connection failure' ? 1 : 0);
    },
  );
  it('forwards only the exact legacy operations WebSocket to BACKPLANE', async () => {
    const forward = vi.fn(async () => new Response('fixture-forwarded'));
    const { worker, env, ctx } = await harness(true, {
      BACKPLANE: { fetch: forward },
    });
    const request = new Request(
      'https://example.com/api/v1/admin/mobile/device-ops/ws/ops_fixture12345?fixture=1',
      {
        headers: {
          upgrade: 'websocket',
          'sec-websocket-protocol': 'autojs6-ops-v1,ticket.fixture',
        },
      },
    );
    expect(await (await worker.fetch(request, env, ctx)).text()).toBe('fixture-forwarded');
    expect(forward).toHaveBeenCalledExactlyOnceWith(request);
    expect(mocks.postgresRun).not.toHaveBeenCalled();
    expect(mocks.setD1Binding).not.toHaveBeenCalled();
    await worker.fetch(
      new Request('https://example.com/api/v1/admin/mobile/device-ops/ws/unrelated', {
        headers: { upgrade: 'websocket' },
      }),
      env,
      ctx,
    );
    expect(forward).toHaveBeenCalledTimes(1);
    expect(mocks.postgresRun).toHaveBeenCalledTimes(1);
  });
});
