import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { AppBindings } from '@hodor/core/types/app';
import { readyzHandler, READY_MIGRATION_ID } from '../../apps/api/src/runtime-readiness';

const fixture = vi.hoisted(() => ({
  env: {} as Record<string, string>,
  runtime: 'node',
  postgresql: true,
  schema: 'one_gate_fixture',
  authReady: vi.fn(),
  execute: vi.fn(),
}));
vi.mock('@hodor/admin/system/auth/totp-gate/index', () => ({
  assertPostgresTotpReady: fixture.authReady,
}));
vi.mock('@hodor/core/utils/env', () => ({
  getEnv: (key: string) => fixture.env[key],
}));
vi.mock('hono/adapter', () => ({ getRuntimeKey: () => fixture.runtime }));
vi.mock('@hodor/core/db/postgresql/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@hodor/core/db/postgresql/runtime')>();
  return {
    ...actual,
    isPostgresBackend: () => fixture.postgresql,
    getPostgresSchema: () => fixture.schema,
    withPostgresTransaction: async (
      operation: (database: { execute: typeof fixture.execute }) => Promise<unknown>,
    ) => operation({ execute: fixture.execute }),
  };
});

beforeEach(() => {
  fixture.runtime = 'node';
  fixture.postgresql = true;
  fixture.schema = 'one_gate_fixture';
  fixture.authReady.mockReset();
  fixture.env = {
    PG_SCHEMA: 'one_gate_fixture',
    JWT_SECRET: 'synthetic-signing-key',
    HODOR_AUTH_MASTER_KEY: Buffer.alloc(32, 1).toString('base64'),
    HODOR_TOTP_GATE_SECRET: 'A'.repeat(32),
    BACKPLANE_ORIGIN: 'https://backplane.example.com',
    BACKPLANE_TOKEN: 'synthetic-control-token-32-characters',
    VERSION: 'fixture-release',
  };
  fixture.execute.mockReset().mockResolvedValue({
    rows: [
      {
        connected: 1,
        guarded: true,
        checksum: 'a'.repeat(64),
        contract: 'b'.repeat(64),
        latest: READY_MIGRATION_ID,
      },
    ],
  });
});

function request() {
  return new Hono<AppBindings>()
    .get('/readyz', readyzHandler)
    .request('https://example.com/readyz');
}

describe('runtime readiness', () => {
  it('checks personal login state locally and refuses mixed ownership', async () => {
    fixture.schema = 'one_gate_personal';
    fixture.env.PG_SCHEMA = fixture.schema;
    expect((await request()).status).toBe(503);
    Object.assign(fixture.env, {
      ONE_GATE_PROFILE: 'personal',
      BASE_API_PATH: '/api/v1',
      JWT_SECRET: 'x'.repeat(32),
      MOBILE_SENSITIVE_DATA_KEY: Buffer.alloc(32, 2).toString('base64'),
      APP_PUBLIC_ORIGIN: 'https://gate.example.test',
      HODOR_ALLOWED_WEB_ORIGINS: 'https://gate.example.test',
      BACKGROUND_EXECUTOR: 'node',
    });
    expect((await request()).status).toBe(503);
    delete fixture.env.BACKPLANE_TOKEN;
    delete fixture.env.BACKPLANE_ORIGIN;
    expect((await request()).status).toBe(200);
    expect(fixture.authReady).toHaveBeenCalledOnce();
    fixture.authReady.mockRejectedValueOnce(new Error('private auth table absent'));
    expect((await request()).status).toBe(503);
    fixture.runtime = 'workerd';
    expect((await request()).status).toBe(503);
    fixture.runtime = 'node';
    fixture.env.BACKGROUND_EXECUTOR = 'worker';
    expect((await request()).status).toBe(503);
  });
  it('returns only public status after an actual database query', async () => {
    const response = await request();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      runtime: 'node',
      release: 'fixture-release',
    });
    expect(fixture.execute).toHaveBeenCalledTimes(1);
  });
  it('fails closed during migration maintenance', async () => {
    fixture.env.ONE_GATE_MAINTENANCE = '1';
    expect((await request()).status).toBe(503);
    expect(fixture.execute).not.toHaveBeenCalled();
  });
  it.each([
    'PG_SCHEMA',
    'JWT_SECRET',
    'HODOR_AUTH_MASTER_KEY',
    'HODOR_TOTP_GATE_SECRET',
    'BACKPLANE_ORIGIN',
    'BACKPLANE_TOKEN',
  ])('rejects missing %s', async (key) => {
    delete fixture.env[key];
    expect((await request()).status).toBe(503);
    expect(fixture.execute).not.toHaveBeenCalled();
  });
  it('rejects non-PG mode and wrong scoped schema', async () => {
    fixture.postgresql = false;
    expect((await request()).status).toBe(503);
    fixture.postgresql = true;
    fixture.env.PG_SCHEMA = 'one_gate_other';
    expect((await request()).status).toBe(503);
  });
  it.each([
    {
      guarded: false,
      checksum: 'a'.repeat(64),
      contract: 'b'.repeat(64),
      latest: READY_MIGRATION_ID,
    },
    {
      guarded: true,
      checksum: null,
      contract: null,
      latest: '0007_full_business',
    },
    {
      guarded: true,
      checksum: 'a'.repeat(64),
      contract: 'b'.repeat(64),
      latest: '9999_unknown',
    },
  ])('rejects missing guard or incompatible migration state', async (state) => {
    fixture.execute.mockResolvedValueOnce({
      rows: [{ connected: 1, ...state }],
    });
    expect((await request()).status).toBe(503);
  });
  it('rejects database failures without leaking errors or configuration', async () => {
    fixture.execute.mockRejectedValueOnce(new Error('fixture private database detail'));
    const response = await request();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      ok: false,
      runtime: 'node',
      release: 'fixture-release',
    });
  });
  it('can require an exact deployment contract checksum', async () => {
    fixture.env.PG_CONTRACT_CHECKSUM = 'c'.repeat(64);
    expect((await request()).status).toBe(503);
    fixture.env.PG_CONTRACT_CHECKSUM = 'b'.repeat(64);
    expect((await request()).status).toBe(200);
  });
  it("requires the Worker's control-plane token without a Node outbound origin", async () => {
    fixture.runtime = 'workerd';
    delete fixture.env.BACKPLANE_ORIGIN;
    expect((await request()).status).toBe(200);
    delete fixture.env.BACKPLANE_TOKEN;
    expect((await request()).status).toBe(503);
  });
  it('enforces distinct 32-byte personal keys and valid device scope', async () => {
    fixture.schema = 'one_gate_personal';
    fixture.env = {
      ONE_GATE_PROFILE: 'personal',
      PG_SCHEMA: fixture.schema,
      BASE_API_PATH: '/api/v1',
      JWT_SECRET: 'x'.repeat(32),
      HODOR_AUTH_MASTER_KEY: Buffer.alloc(32, 0xfb).toString('base64url'),
      MOBILE_SENSITIVE_DATA_KEY: Buffer.alloc(32, 0xfe).toString('base64'),
      HODOR_TOTP_GATE_SECRET: 'A'.repeat(32),
      APP_PUBLIC_ORIGIN: 'https://gate.example.test',
      HODOR_ALLOWED_WEB_ORIGINS: 'https://gate.example.test',
      BACKGROUND_EXECUTOR: 'node',
      ONE_GATE_DEVICE_IDS: ' , ',
      VERSION: 'fixture-release',
    };
    expect((await request()).status).toBe(200);

    fixture.execute.mockClear();
    fixture.env.MOBILE_SENSITIVE_DATA_KEY = Buffer.alloc(32, 0xfb).toString('base64');
    expect((await request()).status).toBe(503);
    expect(fixture.execute).not.toHaveBeenCalled();

    fixture.env.MOBILE_SENSITIVE_DATA_KEY = Buffer.alloc(32, 0xfe).toString('base64');
    fixture.env.ONE_GATE_DEVICE_IDS = 'bad/device';
    const invalidScope = await request();
    expect(invalidScope.status).toBe(503);
    expect(await invalidScope.json()).toEqual({
      ok: false,
      runtime: 'node',
      release: 'fixture-release',
    });
    expect(fixture.execute).not.toHaveBeenCalled();

    fixture.env.ONE_GATE_DEVICE_IDS = 'dev-1, dev_2.a:b';
    expect((await request()).status).toBe(200);
  });
});
