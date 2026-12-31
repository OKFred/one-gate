import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecycleBinResourceAdapter } from '@hodor/core/db/recycle-bin.js';

async function emptyPurge() {
  return { deletedCount: 0, remainingExpired: 0, oldestExpiredTimeUtc: null };
}

const mocks = vi.hoisted(() => ({
  cloudflareUsage: vi.fn(async () => undefined),
  createApp: vi.fn(() => ({ fetch: vi.fn() })),
  schedule: vi.fn(),
  postgresql: false,
  databaseActive: false,
  databaseRun: vi.fn(),
  cron: vi.fn(async () => undefined),
  departmentCleanup: vi.fn(emptyPurge),
  roleCleanup: vi.fn(emptyPurge),
  archiveCleanup: vi.fn(emptyPurge),
  environment: {} as Record<string, string>,
  createPostgres: vi.fn(),
  databaseClose: vi.fn(),
  serve: vi.fn(),
  schedulerStop: vi.fn(),
  mqttStop: vi.fn(),
  mqttConsumer: vi.fn(),
  mqttManager: vi.fn(),
  legacyMqttStart: vi.fn(),
  legacyMqttStop: vi.fn(),
  owned: vi.fn(),
  serverOn: vi.fn(),
  serverClose: vi.fn(),
  opsAttach: vi.fn(),
  opsClose: vi.fn(async () => undefined),
  pgTotp: vi.fn(),
  closed: undefined as (() => void) | undefined,
  signals: new Map<string, () => void>(),
  closeOrder: [] as string[],
  center: vi.fn(),
  deviceTimeout: vi.fn(async () => undefined),
  deploymentTimeout: vi.fn(async () => undefined),
  deviceOffline: vi.fn(async () => undefined),
  eventCleanup: vi.fn(async () => undefined),
  opsExpiry: vi.fn(async () => undefined),
  opsCleanup: vi.fn(async () => undefined),
}));
vi.mock('../../apps/api/src/index.js', () => ({ default: mocks.createApp }));
vi.mock('../../apps/api/src/mobile-ops-node.js', () => ({
  attachLocalMobileOps: mocks.opsAttach,
}));
vi.mock('@hodor/core/utils/env.js', () => ({
  setEnv: (environment: Record<string, string>) => {
    Object.assign(mocks.environment, environment);
  },
  getEnv: (key: string) => {
    if (key === 'PORT') return mocks.environment.PORT ?? '8787';
    if (key === 'DATABASE_URL' && mocks.postgresql) return 'postgresql://example.invalid';
    return mocks.environment[key];
  },
}));
vi.mock('@hodor/core/db/postgresql/runtime.js', () => ({
  isPostgresBackend: () => mocks.postgresql,
  validatePostgresSchema: (v: string) => v,
}));
vi.mock('@hodor/core/db/postgresql/drivers.js', () => ({
  createNodePostgresRuntime: mocks.createPostgres,
}));
vi.mock('@hono/node-server', () => ({
  serve: mocks.serve,
}));
vi.mock('../../apps/api/src/background-ownership.js', () => ({
  runOwnedMaintenance: mocks.owned,
}));
vi.mock('../../apps/api/src/mqtt-ownership.js', () => ({
  startOwnedMqttListener: mocks.mqttManager,
}));
vi.mock('node-cron', () => ({ default: { schedule: mocks.schedule } }));
vi.mock('@hodor/admin/maintenance/cron/scheduler.js', () => ({
  runPendingJobs: mocks.cron,
}));
vi.mock('@hodor/admin/maintenance/cloudflare-usage/index.js', () => ({
  runCloudflareUsageMaintenance: mocks.cloudflareUsage,
}));
vi.mock('@hodor/admin/mqtt/listener.js', () => ({
  startMqttEventListener: mocks.legacyMqttStart,
  stopMqttEventListener: mocks.legacyMqttStop,
}));
vi.mock('@hodor/admin/system/auth/totp-gate/index.js', () => ({
  PostgresTotpAttemptCoordinator: class {
    constructor() {
      mocks.pgTotp();
    }
  },
  InMemoryTotpAttemptCoordinator: class {},
  HttpTotpAttemptCoordinator: class {},
  createTotpGateCenter: mocks.center,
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
  timeoutExpiredDeviceTasks: mocks.deviceTimeout,
}));
vi.mock('@hodor/admin/mobile/client-deployment/facade.js', () => ({
  timeoutExpiredClientDeployments: mocks.deploymentTimeout,
}));
vi.mock('@hodor/admin/mobile/device/facade.js', () => ({
  cleanupExpiredDeviceEvents: mocks.eventCleanup,
  markTimedOutDevicesOffline: mocks.deviceOffline,
}));
vi.mock('@hodor/admin/mobile/device-ops/facade.js', () => ({
  cleanupDeviceOpsAudits: mocks.opsCleanup,
  expireDeviceOpsSessions: mocks.opsExpiry,
}));

describe('Node scheduled bootstrap', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.postgresql = false;
    mocks.databaseActive = false;
    mocks.environment = {
      BACKPLANE_ORIGIN: 'https://backplane.example.com',
      BACKPLANE_TOKEN: 'synthetic-control-token-32-characters',
    };
    mocks.closed = undefined;
    mocks.signals.clear();
    mocks.closeOrder = [];
    mocks.createPostgres.mockReturnValue({
      run: mocks.databaseRun,
      close: mocks.databaseClose,
    });
    mocks.serve.mockImplementation((opts, cb) => {
      queueMicrotask(() => cb({ address: opts.hostname, port: opts.port }));
      return { on: mocks.serverOn, once: vi.fn(), off: vi.fn(), close: mocks.serverClose };
    });
    mocks.serverOn.mockImplementation((event: string, callback: () => void) => {
      if (event === 'close') mocks.closed = callback;
    });
    mocks.serverClose.mockImplementation(() => mocks.closed?.());
    mocks.schedulerStop.mockImplementation(async () => {
      mocks.closeOrder.push('scheduler');
    });
    mocks.schedule.mockReturnValue({ stop: mocks.schedulerStop });
    mocks.mqttStop.mockImplementation(async () => {
      mocks.closeOrder.push('mqtt');
    });
    mocks.databaseClose.mockImplementation(async () => {
      mocks.closeOrder.push('database');
    });
    mocks.mqttManager.mockImplementation(async () => {
      if (
        mocks.environment.BACKGROUND_EXECUTOR === 'node' &&
        mocks.environment.ONE_GATE_MAINTENANCE !== '1'
      )
        mocks.mqttConsumer();
      return { stop: mocks.mqttStop };
    });
    mocks.owned.mockImplementation(async (runtime: string, operation: () => Promise<unknown>) => {
      if ((mocks.environment.BACKGROUND_EXECUTOR || 'worker') !== runtime) return false;
      await operation();
      return true;
    });
    const originalOnce = process.once.bind(process);
    vi.spyOn(process, 'once').mockImplementation((event, listener) => {
      if (event === 'SIGINT' || event === 'SIGTERM') {
        mocks.signals.set(event, () => {
          listener();
        });
        return process;
      }
      return originalOnce(event, listener);
    });
    mocks.databaseRun.mockImplementation(async (operation: () => Promise<void>) => {
      mocks.databaseActive = true;
      try {
        return await operation();
      } finally {
        mocks.databaseActive = false;
      }
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('initializes the app and invokes retention on the existing minute driver', async () => {
    await import('../../apps/api/src/node.js');
    expect(mocks.legacyMqttStart).toHaveBeenCalledExactlyOnceWith({ maintenance: 'scheduler' });
    expect(mocks.schedule).toHaveBeenCalledExactlyOnceWith('* * * * *', expect.any(Function));
    await mocks.schedule.mock.calls[0][1]();
    expect(mocks.cron).toHaveBeenCalledTimes(1);
    expect(mocks.cloudflareUsage).toHaveBeenCalledExactlyOnceWith({
      runId: expect.any(String),
    });
    for (const cleanup of [mocks.departmentCleanup, mocks.roleCleanup, mocks.archiveCleanup]) {
      expect(cleanup).toHaveBeenCalledExactlyOnceWith({ now: expect.any(Number), batchSize: 100 });
    }
    expect(mocks.createApp.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.departmentCleanup.mock.invocationCallOrder[0],
    );
  });

  it('runs retention and usage inside the PostgreSQL context', async () => {
    mocks.postgresql = true;
    mocks.environment.BACKGROUND_EXECUTOR = 'node';
    mocks.cloudflareUsage.mockImplementationOnce(async () => {
      expect(mocks.databaseActive).toBe(true);
    });
    mocks.departmentCleanup.mockImplementationOnce(async () => {
      expect(mocks.databaseActive).toBe(true);
      return emptyPurge();
    });
    await import('../../apps/api/src/node.js');
    await mocks.schedule.mock.calls[0][1]();
    expect(mocks.databaseRun).toHaveBeenCalledTimes(1);
    expect(mocks.cloudflareUsage).toHaveBeenCalledTimes(1);
    expect(mocks.departmentCleanup).toHaveBeenCalledTimes(1);
    expect(mocks.roleCleanup).toHaveBeenCalledTimes(1);
    expect(mocks.archiveCleanup).toHaveBeenCalledTimes(1);
    expect(mocks.cron).toHaveBeenCalledTimes(1);
    for (const task of [
      mocks.deviceTimeout,
      mocks.deploymentTimeout,
      mocks.deviceOffline,
      mocks.eventCleanup,
      mocks.opsExpiry,
      mocks.opsCleanup,
    ])
      expect(task).toHaveBeenCalledTimes(1);
    expect(mocks.mqttConsumer).toHaveBeenCalledTimes(1);
    expect(mocks.databaseActive).toBe(false);
  });

  it('reports PostgreSQL retention failures without raw database details', async () => {
    mocks.postgresql = true;
    mocks.environment.BACKGROUND_EXECUTOR = 'node';
    mocks.departmentCleanup.mockRejectedValueOnce(new Error('private database failure'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await import('../../apps/api/src/node.js');
      await mocks.schedule.mock.calls[0][1]();
      expect(mocks.archiveCleanup).toHaveBeenCalledTimes(1);
      expect(errors).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'scheduled_task_failed',
          task: 'retention',
        }),
      );
      expect(JSON.stringify(errors.mock.calls)).not.toContain('private database failure');
      expect(mocks.databaseActive).toBe(false);
    } finally {
      errors.mockRestore();
    }
  });
  it('keeps default PG Node HTTP active without starting Node consumers', async () => {
    mocks.postgresql = true;
    await import('../../apps/api/src/node.js');
    await mocks.schedule.mock.calls[0][1]();
    expect(mocks.createApp).toHaveBeenCalledTimes(1);
    expect(mocks.cron).not.toHaveBeenCalled();
    expect(mocks.cloudflareUsage).not.toHaveBeenCalled();
    expect(mocks.mqttConsumer).not.toHaveBeenCalled();
    expect(mocks.legacyMqttStart).not.toHaveBeenCalled();
  });
  it('requires the shared TOTP backplane for PG startup', async () => {
    mocks.postgresql = true;
    delete mocks.environment.BACKPLANE_ORIGIN;
    delete mocks.environment.BACKPLANE_TOKEN;
    await expect(import('../../apps/api/src/node.js')).rejects.toThrow(
      'Shared authentication coordinator is required',
    );
    expect(mocks.createApp).not.toHaveBeenCalled();
    expect(mocks.schedule).not.toHaveBeenCalled();
  });
  it('keeps the media candidate out of MQTT ownership and global maintenance', async () => {
    mocks.postgresql = true;
    mocks.environment = {
      ...personalEnvironment(),
      HOST: '127.0.0.1',
      PORT: '0',
      ONE_GATE_DEVICE_IDS: 'fixture-handset',
      ONE_GATE_PERSONAL_API_ONLY: '1',
    };
    await import('../../apps/api/src/node.js');
    expect(mocks.opsAttach).toHaveBeenCalledTimes(1);
    await mocks.schedule.mock.calls[0][1]();
    expect(mocks.mqttManager).not.toHaveBeenCalled();
    expect(mocks.legacyMqttStart).not.toHaveBeenCalled();
    expect(mocks.owned).not.toHaveBeenCalled();
    expect(mocks.cron).not.toHaveBeenCalled();
  });

  function personalEnvironment(): Record<string, string> {
    return {
      ONE_GATE_PROFILE: 'personal',
      BASE_API_PATH: '/api/v1',
      JWT_SECRET: 'x'.repeat(32),
      HODOR_AUTH_MASTER_KEY: Buffer.alloc(32, 1).toString('base64'),
      MOBILE_SENSITIVE_DATA_KEY: Buffer.alloc(32, 2).toString('base64'),
      HODOR_TOTP_GATE_SECRET: 'A'.repeat(32),
      PG_SCHEMA: 'one_gate_personal',
      APP_PUBLIC_ORIGIN: 'https://gate.example.test',
      HODOR_ALLOWED_WEB_ORIGINS: 'https://gate.example.test',
      BACKGROUND_EXECUTOR: 'node',
    };
  }
  function expectNoStartupSideEffects() {
    expect(mocks.createPostgres).not.toHaveBeenCalled();
    expect(mocks.pgTotp).not.toHaveBeenCalled();
    expect(mocks.createApp).not.toHaveBeenCalled();
    expect(mocks.serve).not.toHaveBeenCalled();
    expectNoBackgroundWork();
  }
  function expectNoBackgroundWork() {
    expect(mocks.opsAttach).not.toHaveBeenCalled();
    expect(mocks.schedule).not.toHaveBeenCalled();
    expect(mocks.mqttManager).not.toHaveBeenCalled();
    expect(mocks.legacyMqttStart).not.toHaveBeenCalled();
    expect(mocks.signals.size).toBe(0);
  }
  it('rejects automatic ports without an explicit loopback host before opening the pool', async () => {
    mocks.postgresql = true;
    mocks.environment = { ...personalEnvironment(), PORT: '0' };
    await expect(import('../../apps/api/src/node.js')).rejects.toThrow(/Env:PORT=0/);
    expectNoStartupSideEffects();
  });
  it('releases the database without starting ops, timers or MQTT on bind failure', async () => {
    mocks.postgresql = true;
    mocks.environment = { ...personalEnvironment(), ONE_GATE_DEVICE_IDS: 'fixture' };
    const previous = process.exitCode;
    const logs = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const once = vi.fn();
    mocks.serve.mockReturnValueOnce({ once });
    try {
      await import('../../apps/api/src/node.js');
      expect(once).toHaveBeenCalledWith('error', expect.any(Function));
      once.mock.calls[0][1](Object.assign(new Error('private details'), { code: 'EADDRINUSE' }));
      await vi.waitFor(() => expect(mocks.databaseClose).toHaveBeenCalledOnce());
      expect(process.exitCode).toBe(1);
      expect(logs).not.toHaveBeenCalled();
      expect(errors).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify({
          event: 'server.listen_failed',
          runtime: 'node',
          code: 'EADDRINUSE',
          level: 'error',
        }),
      );
      expectNoBackgroundWork();
    } finally {
      process.exitCode = previous;
    }
  });
  it.each([
    ['BASE_API_PATH', '/other'],
    ['JWT_SECRET', ''],
    ['JWT_SECRET', ' '.repeat(32)],
    ['HODOR_AUTH_MASTER_KEY', 'abc'],
    ['MOBILE_SENSITIVE_DATA_KEY', Buffer.alloc(31).toString('base64')],
    ['MOBILE_SENSITIVE_DATA_KEY', Buffer.alloc(33, 2).toString('base64')],
    ['MOBILE_SENSITIVE_DATA_KEY', Buffer.alloc(32, 1).toString('base64')],
    ['HODOR_TOTP_GATE_SECRET', '0'.repeat(32)],
  ])('rejects invalid personal %s before starting a server', async (key, value) => {
    mocks.postgresql = true;
    mocks.environment = { ...personalEnvironment(), [key]: value };
    await expect(import('../../apps/api/src/node.js')).rejects.toThrow(
      'Invalid personal API or authentication configuration',
    );
    expectNoStartupSideEffects();
  });
  it('rejects identical 32-byte personal keys across base64 and base64url', async () => {
    mocks.postgresql = true;
    mocks.environment = {
      ...personalEnvironment(),
      HODOR_AUTH_MASTER_KEY: Buffer.alloc(32, 0xfb).toString('base64'),
      MOBILE_SENSITIVE_DATA_KEY: Buffer.alloc(32, 0xfb).toString('base64url'),
    };
    await expect(import('../../apps/api/src/node.js')).rejects.toThrow(
      'Invalid personal API or authentication configuration',
    );
    expectNoStartupSideEffects();
  });
  it('accepts distinct 32-byte base64url and base64 keys in personal mode', async () => {
    mocks.postgresql = true;
    mocks.environment = {
      ...personalEnvironment(),
      HODOR_AUTH_MASTER_KEY: Buffer.alloc(32, 0xfb).toString('base64url'),
      MOBILE_SENSITIVE_DATA_KEY: Buffer.alloc(32, 0xfe).toString('base64'),
    };
    await import('../../apps/api/src/node.js');
    expect(mocks.createPostgres).toHaveBeenCalledOnce();
    expect(mocks.serve).toHaveBeenCalledOnce();
    expect(mocks.mqttManager).not.toHaveBeenCalled();
  });
  it.each([undefined, '', '   ', ',', ' , , \t , '])(
    'keeps personal MQTT disabled for empty or comma-only device list (%j)',
    async (deviceList) => {
      mocks.postgresql = true;
      mocks.environment = personalEnvironment();
      if (deviceList !== undefined) mocks.environment.ONE_GATE_DEVICE_IDS = deviceList;
      await import('../../apps/api/src/node.js');
      expect(mocks.createPostgres).toHaveBeenCalledOnce();
      expect(mocks.serve).toHaveBeenCalledOnce();
      expect(mocks.schedule).toHaveBeenCalledOnce();
      expect(mocks.mqttManager).not.toHaveBeenCalled();
      expect(mocks.legacyMqttStart).not.toHaveBeenCalled();
    },
  );
  it('starts owned MQTT in personal mode when valid device IDs are configured', async () => {
    mocks.postgresql = true;
    mocks.environment = {
      ...personalEnvironment(),
      ONE_GATE_DEVICE_IDS: ' , dev-alpha_1 , dev.beta:2 , ',
    };
    await import('../../apps/api/src/node.js');
    expect(mocks.createPostgres).toHaveBeenCalledOnce();
    expect(mocks.serve).toHaveBeenCalledOnce();
    expect(mocks.mqttManager).toHaveBeenCalledOnce();
  });
  it.each(['bad/device', 'dev space', 'dev-1, bad$device', 'x'.repeat(101)])(
    'rejects invalid personal device IDs before side effects without echoing (%s)',
    async (deviceList) => {
      mocks.postgresql = true;
      mocks.environment = { ...personalEnvironment(), ONE_GATE_DEVICE_IDS: deviceList };
      await expect(import('../../apps/api/src/node.js')).rejects.toThrow(
        /^Invalid One Gate device scope$/,
      );
      expectNoStartupSideEffects();
    },
  );
  it('uses local TOTP, operations and retention without cloud or shared jobs', async () => {
    mocks.postgresql = true;
    mocks.environment = personalEnvironment();
    mocks.opsAttach.mockReturnValue({ close: mocks.opsClose });
    await import('../../apps/api/src/node.js');
    expect(mocks.pgTotp).toHaveBeenCalledOnce();
    expect(mocks.opsAttach).toHaveBeenCalledOnce();
    await mocks.schedule.mock.calls[0][1]();
    expect(mocks.mqttManager).not.toHaveBeenCalled();
    expect(mocks.cron).not.toHaveBeenCalled();
    expect(mocks.cloudflareUsage).not.toHaveBeenCalled();
    expect(mocks.opsCleanup).toHaveBeenCalledOnce();
    mocks.signals.get('SIGTERM')!();
    await vi.waitFor(() => expect(mocks.databaseClose).toHaveBeenCalledOnce());
    expect(mocks.opsClose.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.serverClose.mock.invocationCallOrder[0],
    );
  });
  it('does not run maintenance or MQTT consumers while frozen', async () => {
    mocks.postgresql = true;
    mocks.environment.BACKGROUND_EXECUTOR = 'node';
    mocks.environment.ONE_GATE_MAINTENANCE = '1';
    await import('../../apps/api/src/node.js');
    await mocks.schedule.mock.calls[0][1]();
    expect(mocks.databaseRun).not.toHaveBeenCalled();
    expect(mocks.cron).not.toHaveBeenCalled();
    expect(mocks.mqttConsumer).not.toHaveBeenCalled();
  });
  it('does not reenter a minute tick and drains it before stopping MQTT and DB', async () => {
    mocks.postgresql = true;
    mocks.environment.BACKGROUND_EXECUTOR = 'node';
    const { promise, resolve: finish } = Promise.withResolvers<void>();
    mocks.cloudflareUsage.mockImplementationOnce(() => promise);
    await import('../../apps/api/src/node.js');
    const tick: () => Promise<void> = mocks.schedule.mock.calls[0][1];
    const pending = tick();
    await tick();
    expect(mocks.databaseRun).toHaveBeenCalledTimes(1);
    expect(mocks.cloudflareUsage).toHaveBeenCalledTimes(1);
    mocks.closed!();
    mocks.closed!();
    await Promise.resolve();
    expect(mocks.databaseClose).not.toHaveBeenCalled();
    finish();
    await pending;
    await vi.waitFor(() => expect(mocks.databaseClose).toHaveBeenCalledTimes(1));
    expect(mocks.closeOrder).toEqual(['scheduler', 'mqtt', 'database']);
  });
  it('freezes new work and stops MQTT immediately on SIGTERM while HTTP drains', async () => {
    mocks.postgresql = true;
    mocks.environment.BACKGROUND_EXECUTOR = 'node';
    mocks.serverClose.mockImplementationOnce(() => {});
    await import('../../apps/api/src/node.js');
    mocks.signals.get('SIGTERM')!();
    await vi.waitFor(() => expect(mocks.mqttStop).toHaveBeenCalledTimes(1));
    expect(mocks.environment.ONE_GATE_MAINTENANCE).toBe('1');
    expect(mocks.serverClose).toHaveBeenCalledTimes(1);
    expect(mocks.databaseClose).not.toHaveBeenCalled();
    await mocks.schedule.mock.calls[0][1]();
    expect(mocks.cron).not.toHaveBeenCalled();
    mocks.closed!();
    await vi.waitFor(() => expect(mocks.databaseClose).toHaveBeenCalledTimes(1));
    expect(mocks.mqttStop).toHaveBeenCalledTimes(1);
  });
});
