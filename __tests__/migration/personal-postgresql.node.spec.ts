import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNodePostgresRuntime } from '@hodor/core/db/postgresql/drivers';
import { personalAuthSchema } from '@hodor/core/db/postgresql/personal-auth';
import { verifyPassword } from '@hodor/core/utils/crypto';
import { getEnv, setEnv } from '@hodor/core/utils/env';
import {
  assertPostgresTotpReady,
  createTotpGateCenter,
  PostgresTotpAttemptCoordinator,
  type TotpAttemptInput,
} from '@hodor/admin/system/auth/totp-gate';
import { WebCryptoTotpGateCryptography } from '@hodor/admin/system/auth/totp-gate/infrastructure/web-crypto';
import { migratePostgres } from '../../tooling/backend/postgresql/migrate';
import {
  assertBootstrapCredentials,
  postgresMenuSeeds,
  postgresPermissionSeeds,
  seedPostgres,
} from '../../tooling/backend/postgresql/seed';

const mediaPermissions = [
  'admin.mobile.async_task:watch',
  'admin.mobile.async_task:replay',
  'admin.mobile.async_task:erase',
];

describe('personal PostgreSQL seed selection', () => {
  it('accepts only bootstrap credentials that fit the password login payload', () => {
    const username = 'a'.repeat(100);
    const password = 'x'.repeat(75);
    expect(() => assertBootstrapCredentials({ username, password })).not.toThrow();
    expect(() => assertBootstrapCredentials({ username, password: 'x'.repeat(12) })).not.toThrow();
    for (const invalid of [
      'x'.repeat(11),
      password + 'x',
      ' '.repeat(12),
      'a'.repeat(12) + '\n',
      'é'.repeat(12),
      '密'.repeat(12),
    ]) {
      expect(() => assertBootstrapCredentials({ username, password: invalid })).toThrow(/password/);
    }
    for (const invalid of ['', '  ', 'a\nb', 'a\0b', username + 'x']) {
      expect(() => assertBootstrapCredentials({ username: invalid, password })).toThrow(/username/);
    }
  });

  it('includes resource management, device operations and parent menus only in the personal profile', () => {
    const personal = postgresMenuSeeds('personal');
    const paths = personal.map((menu) => menu.path);
    const permissions = postgresPermissionSeeds('personal').map((row) => row.code);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/admin/swarm/docker_config',
        '/admin/swarm/docker',
        '/admin/swarm/nodes',
        '/admin/oss/config',
        '/admin/oss/file',
        '/admin/mqtt/config',
        '/admin/mqtt/console',
        '/admin/rpa/config',
        '/admin/mobile/device',
        '/admin/mobile/async-task',
      ]),
    );
    expect(paths).not.toContain('/enterprise/tenant');
    expect(permissions).toEqual(
      expect.arrayContaining([
        'admin.mobile.device:write',
        'admin.mobile.device:view',
        'admin.mobile.async_task:dispatch',
        ...mediaPermissions,
        'admin.mobile.client_deployment:dispatch',
        'admin.mqtt:write',
        'admin.oss.file:add',
        'admin.swarm.docker:edit',
        'admin.swarm.nodes:read',
      ]),
    );
    for (const menu of personal) {
      if (menu.parentId) expect(personal.some((item) => item.id === menu.parentId)).toBe(true);
      expect(permissions).toContain(`${menu.business}:read`);
    }
    expect(postgresMenuSeeds('business')).toEqual(postgresMenuSeeds());
    expect(postgresPermissionSeeds('business')).toEqual(postgresPermissionSeeds());
    expect(
      postgresPermissionSeeds('business').some((row) => mediaPermissions.includes(row.code)),
    ).toBe(false);
    expect(postgresMenuSeeds().map((menu) => menu.path)).not.toContain('/admin/mobile/device');
  });

  it('rejects shared, nested, unsafe and overlong authentication names', () => {
    expect(personalAuthSchema('one_gate_personal')).toBe('one_gate_personal_auth');
    for (const name of [
      'one_gate',
      'one_gate_personal_auth',
      'one_gate_personal_";',
      'one_gate_personal_' + 'x'.repeat(42),
    ]) {
      expect(() => personalAuthSchema(name)).toThrow();
    }
  });
});

const connectionString = process.env.ONE_GATE_TEST_POSTGRES_URL;
describe.skipIf(!connectionString)('personal PostgreSQL cold start', () => {
  const schema = `one_gate_personal_test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const authSchema = personalAuthSchema(schema);
  const options = { schema, profile: 'personal' } as const;
  let client: Client;
  let runtime: ReturnType<typeof createNodePostgresRuntime>;
  const attempt: TotpAttemptInput = {
    gateId: 'fixture',
    clientKey: 'fixture-client',
    nowMs: 59_000,
    windowMs: 60_000,
    clientLimit: 5,
    globalLimit: 50,
    submittedCode: '287082',
    candidates: [{ step: 1, code: '287082' }],
  };

  beforeAll(async () => {
    if (
      !connectionString ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(connectionString).hostname)
    )
      throw new Error('Personal migration tests require a loopback database');
    client = new Client({ connectionString });
    await client.connect();
    await migratePostgres(client, { schema, apply: true });
    runtime = createNodePostgresRuntime({ schema, connectionString });
    await expect(runtime.run(assertPostgresTotpReady)).rejects.toThrow();
    await expect(seedPostgres(client, options)).resolves.toMatchObject({
      status: 'pending',
      missing: { personalAuth: 1 },
    });
    await expect(runtime.run(assertPostgresTotpReady)).rejects.toThrow();
    await expect(seedPostgres(client, { ...options, apply: true })).resolves.toMatchObject({
      status: 'pending_admin',
      createdAdmin: false,
    });
    await runtime.run(assertPostgresTotpReady);
  });

  afterAll(async () => {
    await runtime?.close();
    if (!client) return;
    try {
      if (!/^one_gate_personal_test_[a-f0-9]{12}$/.test(schema))
        throw new Error('Invalid fixture schema');
      await client.query(`DROP SCHEMA IF EXISTS "${authSchema}", "${schema}" CASCADE`);
    } finally {
      await client.end();
    }
  });

  async function checkFirstLogin(admin: { username: string; password: string }) {
    const { default: createApp } = await import('../../apps/api/src');
    const environment = {
      NODE_ENV: 'production',
      BASE_API_PATH: '/api/v1',
      ONE_GATE_PROFILE: 'personal',
      ONE_GATE_MAINTENANCE: '',
      BACKPLANE_ORIGIN: '',
      BACKPLANE_TOKEN: '',
      BACKGROUND_EXECUTOR: 'node',
      DATABASE_BACKEND: 'postgresql',
      PG_SCHEMA: schema,
      PG_CONTRACT_CHECKSUM: '',
      JWT_SECRET: randomBytes(32).toString('hex'),
      HODOR_AUTH_MASTER_KEY: randomBytes(32).toString('base64'),
      MOBILE_SENSITIVE_DATA_KEY: randomBytes(32).toString('base64'),
      HODOR_TOTP_GATE_SECRET: 'A'.repeat(32),
      HODOR_ALLOWED_WEB_ORIGINS: 'https://personal.example.test',
      APP_PUBLIC_ORIGIN: 'https://personal.example.test',
    };
    const previous = Object.fromEntries(Object.keys(environment).map((key) => [key, getEnv(key)]));
    setEnv(environment);
    try {
      const app = createApp({
        resolveTotpGateCenter: () => createTotpGateCenter(new PostgresTotpAttemptCoordinator()),
      });
      const ready = await runtime.run(async () => app.request('/readyz'));
      expect(ready.status).toBe(200);
      const headers = new Headers({ 'content-type': 'application/json' });
      function post(path: string, body: object) {
        return runtime.run(async () =>
          app.request(`/api/v1/admin/system/${path}`, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
          }),
        );
      }
      const login = await post('auth/login', {
        username: admin.username,
        password: Buffer.from(admin.password).toString('base64'),
      });
      const primary = (await login.json()) as { ok: boolean; data: { userObj: { token: string } } };
      expect(primary.ok).toBe(true);
      headers.set('authorization', `Bearer ${primary.data.userObj.token}`);
      const [current] = await new WebCryptoTotpGateCryptography().createCandidates(
        environment.HODOR_TOTP_GATE_SECRET,
        Date.now(),
      );
      const gate = await post('auth/gate/verify', { code: current.code });
      const cookie = gate.headers.get('set-cookie');
      expect(cookie?.includes('HttpOnly')).toBe(true);
      headers.set('cookie', cookie!.split(';')[0]);
      const menu = await post('menu/tree', {});
      const result = (await menu.json()) as { ok: boolean; data: unknown };
      expect(result.ok).toBe(true);
      const tree = JSON.stringify(result.data);
      for (const path of [
        '/admin/mobile/device',
        '/admin/swarm/docker',
        '/admin/oss/config',
        '/admin/mqtt/console',
      ]) {
        expect(tree).toContain(path);
      }
    } finally {
      setEnv(previous);
    }
  }

  it('only provisions an explicit account and serves the personal menu after password and TOTP', async () => {
    const admin = { username: 'local-fixture', password: randomBytes(56).toString('base64url') };
    expect(admin.password).toHaveLength(75);
    const users = `SELECT username, password FROM "${schema}".system_user`;
    expect((await client.query(users)).rows).toHaveLength(0);
    await expect(seedPostgres(client, { ...options, apply: true, admin })).resolves.toMatchObject({
      createdAdmin: true,
      status: 'applied',
    });
    const { rows } = await client.query<{ username: string; password: string }>(users);
    expect(rows).toHaveLength(1);
    expect(rows[0].username).toBe(admin.username);
    expect(await verifyPassword(admin.password, rows[0].password)).toBe(true);
    const bindings = await client.query<{ code: string }>(
      `SELECT p.code FROM "${schema}".system_role_permission rp
       JOIN "${schema}".system_permission p ON rp.permission_id=p.id WHERE rp.role_id=1`,
    );
    expect(bindings.rows.map((row) => row.code).sort()).toEqual(
      postgresPermissionSeeds('personal')
        .map((row) => row.code)
        .sort(),
    );
    await expect(seedPostgres(client, { ...options, apply: true })).resolves.toMatchObject({
      createdAdmin: false,
      status: 'current',
      missing: { personalAuth: 0 },
    });
    await expect(seedPostgres(client, { schema })).rejects.toThrow(/personal profile/);
    await checkFirstLogin(admin);
  });

  it('detects missing media actions on upgrade and restores only platform role bindings', async () => {
    const codes = [mediaPermissions];
    await client.query(
      `INSERT INTO "${schema}".system_role
       (id,name,is_enabled,permission_count,data_scope,creator_id,is_deleted)
       VALUES (2,'fixture-viewer',true,0,'self',1,false)`,
    );
    const bindings = `SELECT role_id::text AS role, code FROM "${schema}".system_role_permission rp
      JOIN "${schema}".system_permission p ON rp.permission_id=p.id WHERE p.code=ANY($1::text[]) ORDER BY code`;
    await client.query(
      `DELETE FROM "${schema}".system_role_permission WHERE permission_id IN
       (SELECT id FROM "${schema}".system_permission WHERE code=ANY($1::text[]))`,
      codes,
    );
    await client.query(
      `DELETE FROM "${schema}".system_permission WHERE code=ANY($1::text[])`,
      codes,
    );
    await expect(seedPostgres(client, options)).resolves.toMatchObject({
      status: 'pending',
      missing: { permissions: 3, rolePermissions: 3 },
    });
    expect((await client.query(bindings, codes)).rows).toEqual([]);
    await seedPostgres(client, { ...options, apply: true });
    expect((await client.query(bindings, codes)).rows).toEqual(
      [...mediaPermissions].sort().map((code) => ({ role: '1', code })),
    );
    await expect(seedPostgres(client, options)).resolves.toMatchObject({
      missing: { permissions: 0, rolePermissions: 0 },
    });
  });

  function verify(input: TotpAttemptInput) {
    return runtime.run(() => new PostgresTotpAttemptCoordinator().verifyAttempt(input));
  }

  it('consumes a time step once under concurrent requests and preserves it through a pool restart', async () => {
    const results = await Promise.all([verify(attempt), verify(attempt), verify(attempt)]);
    expect(results.map((result) => result.outcome).sort()).toEqual([
      'accepted',
      'replayed',
      'replayed',
    ]);
    await runtime.close();
    runtime = createNodePostgresRuntime({ schema, connectionString: connectionString! });
    await expect(verify(attempt)).resolves.toEqual({ outcome: 'replayed' });
    await expect(verify({ ...attempt, gateId: 'different' })).resolves.toMatchObject({
      outcome: 'accepted',
    });
  });

  it('enforces per-client and global limits across requests and removes expired counters', async () => {
    const input = {
      ...attempt,
      gateId: 'limited',
      submittedCode: '',
      clientLimit: 2,
      globalLimit: 3,
    };
    await expect(verify(input)).resolves.toMatchObject({ outcome: 'invalid' });
    await expect(verify(input)).resolves.toMatchObject({ outcome: 'invalid' });
    await expect(verify(input)).resolves.toMatchObject({ outcome: 'client_rate_limited' });
    await expect(verify({ ...input, clientKey: 'another' })).resolves.toMatchObject({
      outcome: 'invalid',
    });
    await expect(verify({ ...input, clientKey: 'third' })).resolves.toMatchObject({
      outcome: 'global_rate_limited',
    });
    await expect(verify({ ...input, nowMs: 60_000 })).resolves.toMatchObject({
      outcome: 'invalid',
    });
    await verify({ ...input, nowMs: 240_000 });
    const retained = await client.query<{ scope: string }>(
      `SELECT scope FROM "${authSchema}".totp_attempt_v1 WHERE gate_id='limited' ORDER BY scope`,
    );
    expect(retained.rows).toEqual([{ scope: 'client:fixture-client' }, { scope: 'global' }]);
  });
});
