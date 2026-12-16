import { createHash, createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from '../support/postgresql';
import { getEnv, setEnv } from '@hodor/core/utils/env';
import { hashPassword } from '@hodor/core/utils/crypto';
import { withPostgresTransaction } from '@hodor/core/db/postgresql/runtime';
import { kv } from '@hodor/core/middleware/cache';
import { authMiddleware } from '@hodor/core/middleware/auth';
import { BusinessErrorCode } from '@hodor/core/middleware/errorHandler/businessError';
import type { AppBindings } from '@hodor/core/types/app';
import { InMemoryTotpAttemptCoordinator, TotpGateCenter } from '@hodor/admin/system/auth/totp-gate';
import { WebCryptoTotpGateCryptography } from '@hodor/admin/system/auth/totp-gate/infrastructure/web-crypto';
import { userRepository } from '@hodor/admin/system/user/repository';
import { permissionRepository } from '@hodor/admin/system/permission/repository';
import { apiTokenRepository } from '@hodor/admin/system/api-token/repository';
import { TenantError } from '@hodor/enterprise/tenant/errors';
import logs from '@hodor/admin/base/log/service';
import * as languages from '@hodor/admin/i18n/language/repository';
import * as regions from '@hodor/admin/i18n/region/repository';
import * as translations from '@hodor/admin/i18n/translation/repository';
import * as systemConfig from '@hodor/admin/base/sys_config/repository';
import * as userConfig from '@hodor/personal/base/user_config/repository';
import createApp from '../../apps/api/src';

interface Envelope<T> {
  ok: boolean;
  data: T;
  code?: string;
  message?: string;
}
interface Session {
  token: string;
  cookie?: string;
}
interface MenuNode {
  id: number;
  children: MenuNode[];
}
// Public RFC 6238 example material, exclusively for this isolated fixture.
const totpSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const password = 'Synthetic-local-test-password';

function totpCode(now = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const digest = createHmac('sha1', '12345678901234567890').update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

describe.skipIf(!postgresTestsConfigured)('real PostgreSQL admin and HTTP authentication', () => {
  let harness: PostgresTestHarness;
  let app: ReturnType<typeof createApp>;
  let passwordHash: string;
  let center: TotpGateCenter;
  let gateTime: number;
  const queries: string[] = [];
  const originalEnv = {
    BASE_API_PATH: getEnv('BASE_API_PATH'),
    NODE_ENV: getEnv('NODE_ENV'),
    JWT_SECRET: getEnv('JWT_SECRET'),
  };

  beforeAll(async () => {
    harness = await createPostgresTestHarness('admin_http_tests', (query) => queries.push(query));
    passwordHash = await hashPassword(password);
    setEnv({
      BASE_API_PATH: '/api/v1',
      NODE_ENV: 'production',
      JWT_SECRET: 'synthetic-postgresql-http-fixture-signing-key',
    });
    app = createApp({ resolveTotpGateCenter: () => center });
  });
  afterAll(async () => {
    setEnv(originalEnv);
    await harness?.close();
  });
  beforeEach(async () => {
    await harness.reset();
    await harness.seedEnterpriseIdentities();
    await harness.query(sql`UPDATE "system_user" SET password = ${passwordHash}`, true);
    await kv.put('system.auth:global_version', randomUUID());
    gateTime = Date.now();
    center = new TotpGateCenter({
      clock: { now: () => gateTime },
      secrets: { read: () => totpSecret },
      cryptography: new WebCryptoTotpGateCryptography(),
      coordinator: new InMemoryTotpAttemptCoordinator(),
      audit: { write: () => undefined },
    });
  });

  async function post<T = Record<string, unknown>>(
    path: string,
    body: object = {},
    session?: Session,
  ): Promise<{ status: number; body: Envelope<T>; response: Response }> {
    const response = await harness.run(async () =>
      app.request(`/api/v1${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '127.0.0.1',
          'user-agent': 'synthetic-postgresql-test',
          ...(session ? { authorization: `Bearer ${session.token}` } : {}),
          ...(session?.cookie ? { cookie: session.cookie } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
    return {
      status: response.status,
      body: (await response.json()) as Envelope<T>,
      response,
    };
  }
  async function login(id = 11, verify = true): Promise<Session> {
    const result = await post<{ userObj: { id: number; token: string } }>(
      '/admin/system/auth/login',
      {
        username: `synthetic-pg-user-${id}`,
        password: Buffer.from(password).toString('base64'),
      },
    );
    expect(result.body.ok).toBe(true);
    expect(result.body.data.userObj.id).toBe(id);
    const session: Session = { token: result.body.data.userObj.token };
    if (verify) {
      const gate = await post(
        '/admin/system/auth/gate/verify',
        { code: totpCode(gateTime) },
        session,
      );
      expect(gate.body.ok).toBe(true);
      const cookie = gate.response.headers.get('set-cookie');
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Secure');
      session.cookie = cookie!.split(';')[0];
      gateTime += 30_000;
    }
    return session;
  }
  async function seedMenus() {
    await harness.query(
      sql`INSERT INTO system_menu
      (id,name,icon,path,parent_id,sort,business,is_enabled,creator_id,create_time_utc) VALUES
      (201,'Synthetic root','folder',NULL,NULL,1,'',TRUE,1,1),
      (202,'Synthetic assets','disk','/enterprise/asset',201,2,'enterprise.asset',TRUE,1,1),
      (203,'Synthetic hidden','shield','/system/secret',201,3,'synthetic.secret',TRUE,1,1),
      (204,'Synthetic disabled','disk','/enterprise/disabled',201,4,'enterprise.asset',FALSE,1,1)`,
      true,
    );
  }

  function expectSingleReadTransaction(path: string) {
    const boundaries = queries.filter((query) => /^\s*(begin|commit|rollback)\b/i.test(query));
    expect(boundaries, path).toEqual([
      expect.stringMatching(/^begin\b.*\bread only\b/i),
      expect.stringMatching(/^commit\b/i),
    ]);
    expect(
      queries.filter((query) => /\bset_config\(/i.test(query)),
      path,
    ).toHaveLength(1);
  }

  it('logs in through HTTP, requires TOTP, returns profile and writes a PostgreSQL login audit', async () => {
    await harness.query(
      sql`INSERT INTO system_department (id, name, is_enabled, is_deleted, creator_id, create_time_utc)
          VALUES (21, 'Synthetic department', TRUE, FALSE, 1, 1);
          INSERT INTO i18n_region (id, alpha2_code, alpha3_code, numeric, iso_3166_independent, is_enabled, creator_id, create_time_utc)
          VALUES (31, 'ZZ', 'ZZZ', 999, FALSE, TRUE, 1, 1);
          UPDATE "system_user" SET department_id = 21, region_id = 31 WHERE id = 11`,
      true,
    );
    const session = await login(11, false);
    const blocked = await post('/admin/system/auth/profile', {}, session);
    expect(blocked.body).toMatchObject({
      ok: false,
      data: { code: BusinessErrorCode.TOTP_GATE_REQUIRED },
    });
    queries.length = 0;
    const blockedMenu = await post('/admin/system/menu/tree', {}, session);
    expect(blockedMenu.status).toBe(401);
    expect(blockedMenu.body).toMatchObject({
      ok: false,
      data: { code: BusinessErrorCode.TOTP_GATE_REQUIRED },
    });
    expect(queries.some((query) => /^rollback\b/i.test(query))).toBe(true);
    expect(queries.some((query) => /from "system_menu"/i.test(query))).toBe(false);
    const gate = await post(
      '/admin/system/auth/gate/verify',
      { code: totpCode(gateTime) },
      session,
    );
    expect(gate.body.ok).toBe(true);
    session.cookie = gate.response.headers.get('set-cookie')!.split(';')[0];
    const profile = await post<{
      userObj: { id: number; roleArr: { value: number }[] };
    }>('/admin/system/auth/profile', {}, session);
    expect(profile.body.ok).toBe(true);
    expect(profile.body.data.userObj).toMatchObject({
      id: 11,
      departmentObj: { value: 21, label: 'Synthetic department' },
      regionObj: { value: 31, label: 'ZZ' },
      updaterId: null,
      updateTimeUtc: null,
    });
    expect(profile.body.data.userObj.roleArr).toEqual([
      { value: 2, label: 'synthetic-enterprise-role' },
    ]);
    expect(profile.body.data.userObj).not.toHaveProperty('password');
    const audit = await harness.run(() =>
      logs.sys.list({
        namespace: 'login',
        filters: { userId: 11 },
        pageNo: 1,
        pageSize: 10,
      }),
    );
    expect(audit.total).toBe(1);
    expect(audit.list[0].logValue).toMatchObject({
      userId: 11,
      ip: '127.0.0.1',
    });
  });

  it('rejects wrong passwords, disabled identities and unsigned profile requests', async () => {
    const wrong = await post('/admin/system/auth/login', {
      username: 'synthetic-pg-user-11',
      password: Buffer.from('wrong').toString('base64'),
    });
    expect(wrong.body).toMatchObject({
      ok: false,
      data: { code: 'errorHandler.loginFailed' },
    });
    await harness.query(sql`UPDATE "system_user" SET is_enabled = FALSE WHERE id=11`, true);
    const disabled = await post('/admin/system/auth/login', {
      username: 'synthetic-pg-user-11',
      password: Buffer.from(password).toString('base64'),
    });
    expect(disabled.body).toMatchObject({
      ok: false,
      data: { code: 'errorHandler.loginFailed' },
    });
    const anonymous = await post('/admin/system/auth/profile');
    expect(anonymous.body.ok).toBe(false);
    expect(anonymous.body.data).not.toHaveProperty('userObj');
  });

  it('loads active role permissions and builds the HTTP menu tree for the current identity', async () => {
    await seedMenus();
    const session = await login();
    const permissions = await post<{ permissions: { code: string }[] }>(
      '/admin/system/auth/getButtonPermission',
      {},
      session,
    );
    expect(permissions.body.ok).toBe(true);
    expect(permissions.body.data.permissions.map((permission) => permission.code)).toContain(
      'enterprise.asset:read',
    );
    const tree = await post<MenuNode[]>('/admin/system/menu/tree', {}, session);
    expect(tree.body.ok).toBe(true);
    expect(tree.body.data.map((node) => node.id)).toEqual([201]);
    expect(tree.body.data[0].children.map((node) => node.id)).toEqual([202]);
    const adminTree = await post<MenuNode[]>('/admin/system/menu/tree', {}, await login(1));
    expect(adminTree.body.data[0].children.map((node) => node.id)).toEqual([202, 203]);
  });

  it('does not reuse cached authority after a PostgreSQL role is disabled', async () => {
    const session = await login();
    const before = await post<{ permissions: { code: string }[] }>(
      '/admin/system/auth/getButtonPermission',
      {},
      session,
    );
    expect(before.body.data.permissions.length).toBeGreaterThan(0);
    await harness.query(sql`UPDATE system_role SET is_enabled=FALSE WHERE id=2`, true);
    const after = await post<{ permissions: { code: string }[] }>(
      '/admin/system/auth/getButtonPermission',
      {},
      session,
    );
    expect(after.body.ok).toBe(true);
    expect(after.body.data.permissions).toEqual([]);
    const denied = await post('/enterprise/tenant/list', {}, session);
    expect(denied.body.ok).toBe(false);
  });

  it('reads the authenticated identity once per HTTP request and reuses loaded permissions', async () => {
    await seedMenus();
    const session = await login();
    const admin = await login(1);

    for (const [path, actor, tables] of [
      ['/auth/check', session, ['system_user']],
      ['/auth/profile', session, ['system_user']],
      ['/auth/getButtonPermission', session, ['system_user', 'system_permission']],
      ['/auth/getButtonPermission', admin, ['system_user', 'system_permission']],
      ['/menu/tree', session, ['system_user', 'system_menu', 'system_permission']],
    ] as const) {
      queries.length = 0;
      const response = await post(`/admin/system${path}`, {}, actor);
      expect(response.body.ok).toBe(true);
      if (path === '/auth/getButtonPermission' || path === '/menu/tree') {
        expectSingleReadTransaction(path);
      }
      const reads = queries.filter((query) => /^\s*(?:SELECT|WITH)\b/i.test(query));
      const businessReads = reads.filter((query) =>
        /"system_(?:user|role|role_permission|permission|menu)"/i.test(query),
      );
      expect(businessReads, path).toHaveLength(tables.length);
      for (const table of tables) {
        expect(
          businessReads.some((query) => query.includes(`"${table}"`)),
          path,
        ).toBe(true);
      }
    }
  });

  it('shares department reads with JWT authorization and rolls back on revoked access', async () => {
    const admin = await login(1);
    const session = await login();
    const created = await post<number>(
      '/admin/system/department/add',
      { name: 'Synthetic department', parentId: null, isEnabled: true, remark: null },
      admin,
    );
    expect(created.body.ok).toBe(true);
    const id = created.body.data;
    await harness.query(
      sql`WITH granted AS (
            INSERT INTO system_permission(code,name,category,is_enabled,creator_id,create_time_utc)
            VALUES ('admin.system.department:read','Department read','action',TRUE,1,1) RETURNING id
          )
          INSERT INTO system_role_permission(role_id,permission_id,creator_id,create_time_utc)
          SELECT 2,id,1,1 FROM granted`,
      true,
    );
    for (const [path, data] of [
      ['/admin/system/department/tree', [{ id }]],
      ['/admin/system/department/list', { total: 1, list: [{ id }] }],
    ] as const) {
      queries.length = 0;
      const result = await post(path, {}, session);
      expect(result.body).toMatchObject({ ok: true, data });
      expectSingleReadTransaction(path);
    }
    await harness.query(
      sql`UPDATE system_permission SET is_enabled=FALSE WHERE code='admin.system.department:read'`,
      true,
    );
    queries.length = 0;
    const denied = await post('/admin/system/department/tree', {}, session);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({
      ok: false,
      data: { code: BusinessErrorCode.PERMISSION_DENIED },
    });
    expect(queries.find((query) => /^(commit|rollback)\b/i.test(query))).toMatch(/^rollback\b/i);
    expect(queries.some((query) => /from "system_department"/i.test(query))).toBe(false);
  });

  it('installs the transaction search path and timeout and rejects write upgrades', async () => {
    await harness.run(() =>
      withPostgresTransaction(async (database) => {
        const { rows } = await database.execute<{
          search_path: string;
          statement_timeout: string;
        }>(sql`SELECT current_setting('search_path') AS search_path,
            current_setting('statement_timeout') AS statement_timeout`);
        expect(rows).toEqual([
          {
            search_path: `"${harness.schema}", pg_catalog`,
            statement_timeout: '30s',
          },
        ]);
        await expect(withPostgresTransaction(async () => {}, { write: true })).rejects.toThrow(
          'A read transaction cannot be upgraded to a write transaction',
        );
      }),
    );
  });

  it('reuses permissions during concurrent checks and reloads role scope and grants on the next request', async () => {
    await harness.query(
      sql`UPDATE system_role SET data_scope = 'custom', custom_dept_ids = '[21,22]' WHERE id = 2;
          INSERT INTO system_role(id, name, is_enabled, permission_count, data_scope, custom_dept_ids, creator_id, create_time_utc, is_deleted, deleted_time_utc, deleter_id) VALUES
          (3, 'synthetic-disabled', FALSE, 0, 'all', NULL, 1, 1, FALSE, NULL, NULL),
          (4, 'synthetic-deleted', TRUE, 0, 'all', NULL, 1, 1, TRUE, 1, 1),
          (5, 'synthetic-custom', TRUE, 0, 'custom', '[22,23]', 1, 1, FALSE, NULL, NULL);
          UPDATE "system_user" SET role_id_arr = '[3,4,5,2,999]'::jsonb WHERE id = 11`,
      true,
    );
    const session = await login();
    const scopeApp = new Hono<AppBindings>();
    scopeApp.post('/scope', async (context) => {
      await authMiddleware(context);
      const user = context.get('userObj')!;
      await Promise.all([user.ensureLoaded(), user.ensureLoaded()]);
      return context.json({
        roleIds: user.roleIds,
        displayRoleIds: user.roleArr?.map((role) => role.value).sort((a, b) => a - b),
        dataScope: user.dataScope,
        customDeptIds: [...user.customDeptIds].sort((a, b) => a - b),
        mayReadAssets: user.permissions.some(({ code }) => code === 'enterprise.asset:read'),
      });
    });
    const readScope = () =>
      harness.run(async () => {
        const result = await scopeApp.request('/scope', {
          method: 'POST',
          headers: { authorization: `Bearer ${session.token}` },
        });
        return result.json();
      });

    queries.length = 0;
    expect(await readScope()).toEqual({
      roleIds: [2, 5],
      displayRoleIds: [2, 3, 5],
      dataScope: 'custom',
      customDeptIds: [21, 22, 23],
      mayReadAssets: true,
    });
    expect(queries.filter((query) => query.includes('"system_permission"'))).toHaveLength(1);

    await harness.query(
      sql`UPDATE system_role SET is_enabled = FALSE WHERE id = 5;
          DELETE FROM system_role_permission WHERE role_id = 2
            AND permission_id = (SELECT id FROM system_permission WHERE code = 'enterprise.asset:read')`,
      true,
    );
    expect(await readScope()).toEqual({
      roleIds: [2],
      displayRoleIds: [2, 3, 5],
      dataScope: 'custom',
      customDeptIds: [21, 22],
      mayReadAssets: false,
    });
  });

  it('binds TOTP cookies to the authenticated identity and rejects disabled JWT owners', async () => {
    const user = await login();
    const admin = await login(1);
    const exchanged = await post(
      '/admin/system/auth/profile',
      {},
      {
        ...user,
        cookie: admin.cookie,
      },
    );
    expect(exchanged.body).toMatchObject({
      ok: false,
      data: { code: BusinessErrorCode.TOTP_GATE_REQUIRED },
    });
    expect((await post('/admin/system/auth/profile', {}, user)).body.ok).toBe(true);
    await harness.query(sql`UPDATE "system_user" SET is_enabled = FALSE WHERE id=11`, true);
    const disabled = await post('/admin/system/auth/profile', {}, user);
    expect(disabled.body).toMatchObject({
      ok: false,
      data: { code: BusinessErrorCode.NOT_EXIST_OR_DISABLED },
    });
  });

  it('fails closed before unknown services and nested domains', async () => {
    for (const path of [
      '/admin/mail/send',
      '/admin/system/auth/sso/unknown/url',
      '/admin/mobile/device/unknown/info',
      '/admin/maintenance/unknown/list',
    ]) {
      const response = await post(path);
      expect(response.status).toBe(501);
      expect(response.body).toMatchObject({
        ok: false,
        code: 'POSTGRESQL_CAPABILITY_UNAVAILABLE',
      });
    }
    const anonymousMapping = await post('/enterprise/asset/mapping/resolve', {});
    expect(anonymousMapping.status).not.toBe(501);
    expect(anonymousMapping.body.ok).toBe(false);
  });

  it('redacts API token hashes and prevents machine credentials from becoming user sessions', async () => {
    const token = 'hdr_synthetic_pg_machine_token';
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const id = await harness.run(() =>
      apiTokenRepository.onInsert({
        name: 'synthetic-machine',
        tokenPrefix: 'hdr_synthetic',
        tokenHash,
        permissions: JSON.stringify(['enterprise.asset.mapping:read']),
        status: 'active',
        creatorId: 1,
      }),
    );
    await harness.run(async () => {
      expect(await apiTokenRepository.findByTokenHash(tokenHash)).toMatchObject({ id, tokenHash });
      expect(await apiTokenRepository.findById(id)).not.toHaveProperty('tokenHash');
      const page = await apiTokenRepository.findPage({
        pageNo: 1,
        pageSize: 10,
      });
      expect(page.total).toBe(1);
      expect(page.list[0]).not.toHaveProperty('tokenHash');
    });
    for (const path of [
      '/admin/system/auth/profile',
      '/admin/system/menu/tree',
      '/enterprise/asset/list',
      '/admin/system/auth/gate/verify',
    ]) {
      const denied = await post(path, {}, { token });
      expect(denied.status).toBe(501);
      expect(denied.body.code).toBe('POSTGRESQL_CAPABILITY_UNAVAILABLE');
    }
    await harness.query(
      sql`INSERT INTO enterprise_tenant(id,key,name,is_enabled,creator_id,create_time_utc,update_time_utc)
        VALUES (1,'synthetic-a','Synthetic A',TRUE,1,1,1),(2,'synthetic-b','Synthetic B',TRUE,1,1,1)`,
      true,
    );
    await harness.query(
      sql`INSERT INTO enterprise_tenant_member(tenant_id,user_id,role,is_enabled,creator_id,create_time_utc,update_time_utc)
        VALUES (1,11,'owner',TRUE,1,1,1),(2,11,'owner',TRUE,1,1,1)`,
      true,
    );
    await harness.query(
      sql`INSERT INTO enterprise_tenant_api_token_grant(tenant_id,token_id,is_enabled,creator_id,create_time_utc,update_time_utc)
        VALUES (1,${id},TRUE,1,1,1)`,
      true,
    );
    const measurement = {
      tenantId: 1,
      sourceSystem: 'synthetic',
      collectorId: 'host-a',
      deviceId: 'disk-a',
      metric: 'temperature',
      channel: 'disk',
      observedTimeUtc: Date.now(),
    };
    const mapped = await post('/enterprise/asset/mapping/resolve', measurement, { token });
    expect(mapped.body).toMatchObject({
      ok: true,
      data: { status: 'unmapped', mapping: null },
    });
    const used = await harness.run(() => apiTokenRepository.findById(id));
    expect(used?.lastUsedTimeUtc).toEqual(expect.any(Number));
    const foreignTenant = await post(
      '/enterprise/asset/mapping/resolve',
      { ...measurement, tenantId: 2 },
      { token },
    );
    expect(foreignTenant.body).toMatchObject({
      ok: false,
      data: { code: TenantError.NOT_VISIBLE },
    });
    await harness.query(
      sql`UPDATE system_api_token SET expire_time_utc = ${Date.now() - 1_000} WHERE id=${id}`,
      true,
    );
    const expired = await post('/enterprise/asset/mapping/resolve', measurement, { token });
    expect(expired.body).toMatchObject({
      ok: false,
      data: { code: BusinessErrorCode.NOT_AUTHENTICATED },
    });
  });

  it('uses PostgreSQL user CRUD and preserves JSON role arrays and disabled filters', async () => {
    await harness.run(async () => {
      const id = await userRepository.onInsert({
        username: 'synthetic-created',
        password: passwordHash,
        langCode: 'en-US',
        roleIdArr: [2],
        isEnabled: false,
        creatorId: 1,
      });
      expect(Number.isSafeInteger(id)).toBe(true);
      expect(await userRepository.findByUsername('synthetic-created')).toMatchObject({
        id,
        roleIdArr: [2],
        isEnabled: false,
      });
      expect(
        (
          await userRepository.findPage({
            keyword: 'synthetic-created',
            isEnabled: false,
            pageNo: 1,
            pageSize: 10,
          })
        ).total,
      ).toBe(1);
      expect(
        (
          await userRepository.findPage({
            keyword: 'synthetic-created',
            isEnabled: true,
            pageNo: 1,
            pageSize: 10,
          })
        ).total,
      ).toBe(0);
      await userRepository.onUpdate(id, {
        remark: 'synthetic-updated',
        isEnabled: true,
      });
      expect(await userRepository.findById(id)).toMatchObject({
        remark: 'synthetic-updated',
        roleIdArr: [2],
        isEnabled: true,
      });
      await userRepository.onDelete(id);
      expect(await userRepository.findById(id)).toBeNull();
    });
  });

  it('filters and updates PostgreSQL permissions without SQLite fallback', async () => {
    await harness.run(async () => {
      const id = await permissionRepository.onInsert({
        code: 'synthetic.action:read',
        name: 'Synthetic',
        category: 'action',
        business: 'synthetic.action',
        isEnabled: false,
        creatorId: 1,
      });
      expect(await permissionRepository.findById(id)).toMatchObject({
        id,
        isEnabled: false,
      });
      expect(
        (
          await permissionRepository.findPage({
            keyword: 'synthetic.action',
            isEnabled: false,
            pageNo: 1,
            pageSize: 10,
          })
        ).total,
      ).toBe(1);
      await permissionRepository.onUpdate(id, { isEnabled: true });
      expect(await permissionRepository.findById(id)).toMatchObject({
        isEnabled: true,
      });
      await permissionRepository.onDelete(id);
      expect(await permissionRepository.findById(id)).toBeNull();
    });
  });

  it('round trips language, region JSON and translations through PostgreSQL dispatchers', async () => {
    await harness.run(async () => {
      const languageId = await languages.onInsert({
        langCode: 'en-US',
        nativeName: 'Synthetic English',
        sortOrder: 1,
        isEnabled: true,
        creatorId: 1,
      });
      expect((await languages.findPageAll({ isEnabled: true }))[0]).toMatchObject({
        id: languageId,
        langCode: 'en-US',
      });
      const regionId = await regions.onInsert({
        labels: { 'en-US': 'Synthetic region', 'zh-CN': '测试区域' },
        alpha2Code: 'ZZ',
        alpha3Code: 'ZZZ',
        numeric: 999,
        iso3166Independent: false,
        businessLanguages: ['en-US'],
        isEnabled: true,
        creatorId: 1,
      });
      expect(await regions.findByCodes({ alpha2Code: 'ZZ' })).toMatchObject({
        id: regionId,
        labels: { 'zh-CN': '测试区域' },
        businessLanguages: ['en-US'],
      });
      const translationId = await translations.onInsert({
        application: 'backend',
        business: 'synthetic',
        langCode: 'en-US',
        tKey: 'synthetic.message',
        tValue: 'Synthetic value',
        valueHash: 'synthetic-hash',
        isEnabled: true,
        creatorId: 1,
      });
      expect(
        await translations.findByKeyAndLang({
          tKey: 'synthetic.message',
          langCode: 'en-US',
        }),
      ).toMatchObject({ id: translationId, tValue: 'Synthetic value' });
      await translations.onUpdate(translationId!, {
        tValue: 'Updated value',
      });
      expect(
        (
          await translations.findPage({
            keyword: 'Updated',
            pageNo: 1,
            pageSize: 10,
          })
        ).total,
      ).toBe(1);
    });
  });

  it('round trips system JSON configuration and preserves namespace primary selection', async () => {
    await harness.run(async () => {
      const base = {
        namespace: 'synthetic',
        isEnabled: true,
        isPrimary: true,
        creatorId: 1,
      };
      const first = await systemConfig.onInsert({
        ...base,
        configKey: 'first',
        configValue: { enabled: true, nested: { values: [1, 'two'] } },
      });
      const second = await systemConfig.onInsert({
        ...base,
        configKey: 'second',
        configValue: { enabled: false },
      });
      expect(await systemConfig.findByNamespaceAndKey('synthetic', 'first')).toMatchObject({
        id: first,
        configValue: { enabled: true, nested: { values: [1, 'two'] } },
      });
      await systemConfig.resetPrimaryFlags('synthetic', second!);
      expect(await systemConfig.findPrimaryByNamespace('synthetic')).toMatchObject({ id: second });
      expect(
        (
          await systemConfig.findPage({
            namespace: 'synthetic',
            pageNo: 1,
            pageSize: 1,
          })
        ).total,
      ).toBe(2);
    });
  });

  it('isolates personal JSON configuration reads, updates and deletes by owner', async () => {
    await harness.run(async () => {
      const id = await userConfig.onInsert({
        userId: 11,
        namespace: 'synthetic',
        configKey: 'private',
        configValue: { secret: 'synthetic-only' },
        isEnabled: true,
        isPrimary: true,
        creatorId: 11,
      });
      expect(await userConfig.findById(11, id!)).toMatchObject({
        userId: 11,
      });
      expect(await userConfig.findById(12, id!)).toBeUndefined();
      expect(
        await userConfig.onUpdate(12, id!, {
          configValue: { tampered: true },
        }),
      ).toBeNull();
      expect(await userConfig.onDelete(12, id!)).toBeNull();
      expect(await userConfig.findByNamespaceAndKey(11, 'synthetic', 'private')).toMatchObject({
        configValue: { secret: 'synthetic-only' },
      });
      expect(await userConfig.findByNamespace(12, 'synthetic')).toEqual([]);
    });
  });

  it('keeps audit and HTTP log records separate and propagates write errors', async () => {
    await harness.run(async () => {
      const common = { namespace: 'synthetic-logs', creatorId: 1 };
      const page = { namespace: common.namespace, pageNo: 1, pageSize: 10 };
      const audit = {
        ...common,
        action: 'update',
        payloadType: 'json',
        afterData: { enabled: false },
      };
      const auditId = await logs.audit.add(audit);
      const httpId = await logs.http.add({
        ...common,
        method: 'POST',
        url: 'https://example.invalid/resource',
        responseStatus: 201,
      });

      expect(await logs.audit.list(page)).toMatchObject({
        total: 1,
        list: [{ ...audit, id: auditId }],
      });
      expect(await logs.audit.detail(auditId)).toMatchObject(audit);
      expect(await logs.audit.detail(-1)).toBeNull();
      await expect(logs.audit.add({ ...audit, id: auditId })).rejects.toThrow();
      expect(await logs.http.list({ ...page, method: 'post' })).toMatchObject({
        total: 1,
        list: [{ id: httpId, method: 'POST', responseStatus: 201 }],
      });
    });
  });

  it('filters PostgreSQL system-log JSON by typed values and binds hostile values safely', async () => {
    await harness.run(async () => {
      for (const [index, value] of [
        { key: 1, enabled: true },
        { key: '1', enabled: true },
        { key: 1, enabled: false },
        { key: "' OR 1=1 --", enabled: false },
      ].entries()) {
        await logs.sys.add({
          namespace: 'synthetic-json',
          logLevel: 'info',
          payloadType: 'json',
          logValue: value,
          creatorId: index + 1,
          createTimeUtc: index + 1,
        });
      }
      const page = await logs.sys.list({
        namespace: 'synthetic-json',
        filters: { key: 1, enabled: true },
        pageNo: 1,
        pageSize: 10,
      });
      expect(page.total).toBe(1);
      expect(page.list[0].creatorId).toBe(1);
      expect(await logs.sys.detail(page.list[0].id)).toEqual(page.list[0]);
      const quoted = await logs.sys.list({
        namespace: 'synthetic-json',
        filters: { key: "' OR 1=1 --" },
        pageNo: 1,
        pageSize: 10,
      });
      expect(quoted.total).toBe(1);
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const invalidKey = await logs.sys.list({
          namespace: 'synthetic-json',
          filters: { "x') OR 1=1 --": 1 },
          pageNo: 1,
          pageSize: 10,
        });
        expect(invalidKey.total).toBe(4);
        expect(warning).toHaveBeenCalledOnce();
      } finally {
        warning.mockRestore();
      }
    });
  });

  it('combines PostgreSQL business-log JSON matching, text search, false status and time bounds', async () => {
    await harness.run(async () => {
      for (const [index, name] of ['synthetic alpha', 'synthetic beta'].entries()) {
        await logs.biz.add({
          namespace: 'synthetic-biz',
          payloadType: 'json',
          logValue: { name, detail: { attempt: 1 } },
          status: index !== 0,
          creatorId: 1,
          createTimeUtc: index + 10,
        });
      }
      const page = await logs.biz.list({
        namespace: 'synthetic-biz',
        filters: { detail: { attempt: 1 } },
        likeFilters: { name: 'alpha' },
        status: false,
        startTime: 10,
        endTime: 10,
        pageNo: 1,
        pageSize: 10,
      });
      expect(page.total).toBe(1);
      expect(page.list[0]).toMatchObject({
        status: false,
        logValue: { name: 'synthetic alpha' },
      });
      expect(await logs.biz.detail(page.list[0].id)).toEqual(page.list[0]);
    });
  });
});
