import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { getEnv, setEnv } from '@hodor/core/utils/env.js';
import { processDeviceOpsSessionEvent } from '@hodor/admin/mobile/device-ops/facade.js';
import { postgresDeviceOpsRepository as repository } from '@hodor/admin/mobile/device-ops/repository.pg.js';
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from '../support/postgresql.js';
import {
  withMobileOpsPersistence,
  type MobileOpsEnvironment,
} from '../../apps/api/src/mobile-ops-persistence.js';

describe.skipIf(!postgresTestsConfigured)('backplane PostgreSQL session persistence', () => {
  let harness: PostgresTestHarness;
  let environment: MobileOpsEnvironment;
  const metadata = {
    sessionId: 'ops_pgfixture12345678',
    clientId: 'fixture-phone',
    actorId: 1,
    expiresAt: Date.now() + 60000,
  };
  beforeAll(async () => {
    harness = await createPostgresTestHarness('backplane_ops');
    await harness.reset();
    environment = {
      DATABASE_BACKEND: 'postgresql',
      PG_SCHEMA: harness.schema,
      HYPERDRIVE: {
        connectionString: process.env.ONE_GATE_TEST_POSTGRES_URL!,
      },
      MOBILE_SENSITIVE_DATA_KEY: 'unused-persistence-fixture',
    };
    await harness.query(
      sql`INSERT INTO admin_mobile_device_ops_session(session_id,active_client_id,client_id,actor_id,actor_name,status,expires_at_utc)
      VALUES (${metadata.sessionId},${metadata.clientId},${metadata.clientId},1,'fixture','PENDING_DEVICE',${metadata.expiresAt})`,
      true,
    );
  });
  afterAll(async () => {
    await harness?.close();
  });

  it('preserves request uniqueness, artifact CAS and terminal response CAS across fresh event clients', async () => {
    const insert = {
      metadata,
      requestId: 'request_fixture',
      operation: 'device.screen.capture',
      bytes: 10,
      ciphertext: 'v1.encrypted-request-fixture',
      now: Date.now(),
    };
    const inserted = await Promise.all(
      [1, 2].map(() =>
        withMobileOpsPersistence(environment, (persistence) => persistence.insertRequest(insert)),
      ),
    );
    expect(inserted.sort()).toEqual([false, true]);
    const claims = await Promise.all(
      [1, 2].map(() =>
        withMobileOpsPersistence(environment, (persistence) =>
          persistence.claimArtifact(metadata.sessionId, insert.requestId, 100),
        ),
      ),
    );
    expect(claims.sort()).toEqual([false, true]);
    const finish = {
      sessionId: metadata.sessionId,
      requestId: insert.requestId,
      status: 'SUCCESS',
      code: 'OPS_OPERATION_SUCCEEDED',
      durationMs: 2,
      bytes: 40,
      ciphertext: 'v1.encrypted-response-fixture',
      now: Date.now(),
    };
    await withMobileOpsPersistence(environment, (persistence) =>
      persistence.finishResponse(finish),
    );
    await withMobileOpsPersistence(environment, (persistence) =>
      persistence.finishResponse({ ...finish, status: 'FAILURE', bytes: 999 }),
    );
    await withMobileOpsPersistence(environment, async (persistence) => {
      expect(await persistence.findAudit(metadata.sessionId, insert.requestId)).toEqual({
        operation: insert.operation,
        status: 'SUCCESS',
        responseBytes: 140,
      });
      await persistence.updateSession(metadata, {
        status: 'CLOSED',
        terminal: true,
        code: 'OPS_SESSION_CLOSED',
      });
      expect(await persistence.findSession(metadata.sessionId)).toEqual({
        clientId: metadata.clientId,
        activeClientId: null,
        expiresAtUtc: metadata.expiresAt,
      });
    });
    const rows = await harness.query(
      sql`SELECT request_ciphertext,response_ciphertext FROM admin_mobile_device_ops_audit WHERE session_id=${metadata.sessionId}`,
    );
    expect(rows).toEqual([
      {
        request_ciphertext: insert.ciphertext,
        response_ciphertext: finish.ciphertext,
      },
    ]);
    const escaped = await withMobileOpsPersistence(environment, async (persistence) => persistence);
    await expect(escaped.findSession(metadata.sessionId)).rejects.toThrow('scope is missing');
  });

  it('limits recovery to owned devices and ignores delayed MQTT transitions after a restart', async () => {
    const old = {
      ONE_GATE_PROFILE: getEnv('ONE_GATE_PROFILE'),
      ONE_GATE_DEVICE_IDS: getEnv('ONE_GATE_DEVICE_IDS'),
    };
    const other = 'other-fixture';
    const owned = 'local-fixture';
    const start = (clientId: string) =>
      repository.createSession({
        clientId,
        sessionId: 'ops_' + clientId,
        actorId: 1,
        actorName: 'tester',
        expiresAtUtc: Date.now() + 60000,
      });
    try {
      await harness.run(async () => {
        const first = await start(owned);
        const second = await start(other);
        setEnv({ ONE_GATE_PROFILE: 'personal', ONE_GATE_DEVICE_IDS: owned });
        await expect(start(owned)).rejects.toThrow();
        await repository.closeOrphanedSessions();
        await processDeviceOpsSessionEvent({
          protocolVersion: 1,
          sessionId: first.sessionId,
          deviceId: owned,
          status: 'CONNECTED',
          code: 'LATE',
          message: 'late',
          timestamp: Date.now(),
        });
        const rows = await repository.listSessions({ pageNo: 1, pageSize: 10 });
        expect(rows.total).toBe(1);
        expect(rows.list[0]).toMatchObject({
          clientId: owned,
          activeClientId: null,
          status: 'CLOSED',
          closeCode: 'OPS_HOST_RESTARTED',
        });
        expect(await repository.getSession(second.sessionId)).toBeUndefined();
        setEnv({ ONE_GATE_PROFILE: 'business', ONE_GATE_DEVICE_IDS: other });
        expect(await repository.getSession(second.sessionId)).toMatchObject({
          status: 'PENDING_DEVICE',
          activeClientId: other,
        });
        await repository.updateSession(second.sessionId, { status: 'CONNECTED' });
        await repository.updateSession(second.sessionId, { status: 'PENDING_DEVICE' });
        expect(await repository.getSession(second.sessionId)).toMatchObject({
          status: 'CONNECTED',
        });
      });
    } finally {
      setEnv(old);
    }
  });

  it('keeps a closed session terminal and rejects late request audits', async () => {
    const closedMetadata = {
      ...metadata,
      sessionId: 'ops_pgclosed12345678',
      expiresAt: Date.now() + 60000,
    };
    await harness.query(
      sql`INSERT INTO admin_mobile_device_ops_session(session_id,active_client_id,client_id,actor_id,actor_name,status,expires_at_utc)
      VALUES (${closedMetadata.sessionId},${closedMetadata.clientId},${closedMetadata.clientId},1,'fixture','PENDING_DEVICE',${closedMetadata.expiresAt})`,
      true,
    );
    await withMobileOpsPersistence(environment, (persistence) =>
      persistence.updateSession(closedMetadata, {
        status: 'CLOSED',
        terminal: true,
        code: 'OPS_SESSION_CLOSED',
      }),
    );
    const sessionQuery = sql`SELECT status,active_client_id,closed_at_utc,close_code,connected_at_utc
        FROM admin_mobile_device_ops_session WHERE session_id=${closedMetadata.sessionId}`;
    const [closed] = await harness.query(sessionQuery);
    expect(closed).toMatchObject({
      status: 'CLOSED',
      active_client_id: null,
      close_code: 'OPS_SESSION_CLOSED',
      connected_at_utc: null,
    });
    expect(closed.closed_at_utc).not.toBeNull();

    await withMobileOpsPersistence(environment, (persistence) =>
      persistence.updateSession(closedMetadata, {
        status: 'CONNECTED',
        connected: true,
      }),
    );
    expect(await harness.query(sessionQuery)).toEqual([closed]);
    expect(
      await withMobileOpsPersistence(environment, (persistence) =>
        persistence.insertRequest({
          metadata: closedMetadata,
          requestId: 'request_after_close',
          operation: 'device.screen.capture',
          bytes: 10,
          ciphertext: 'v1.encrypted-late-request-fixture',
          now: Date.now(),
        }),
      ),
    ).toBe(false);
    expect(
      await harness.query(
        sql`SELECT request_id FROM admin_mobile_device_ops_audit WHERE session_id=${closedMetadata.sessionId}`,
      ),
    ).toEqual([]);
  });

  it('rechecks enabled device, current token, session owner and any reconnecting operator', async () => {
    const id = 'ops_live_grant';
    const phone = 'grant-fixture';
    await harness.run(async () => {
      const row = await repository.createSession({
        sessionId: id,
        clientId: phone,
        actorId: 41,
        actorName: 'creator',
        expiresAtUtc: Date.now() + 60_000,
      });
      const check = (operatorId = 42) => repository.liveSessionTokenHash(row, operatorId);
      await harness.query(
        sql`INSERT INTO "system_user"(id, username, password, lang_code, role_id_arr, is_enabled, creator_id)
        VALUES (41,'creator','fixture','en-US','[]',true,1), (42,'operator','fixture','en-US','[]',true,1)`,
        true,
      );
      await harness.query(
        sql`INSERT INTO admin_mobile_device(client_id, is_enabled, creator_id, report_token_hash)
        VALUES (${phone},true,1,'token-before')`,
        true,
      );
      expect(await check()).toBe('token-before');
      expect(await check(41)).toBe('token-before');
      expect(await check(43)).toBeNull();
      await harness.query(sql`UPDATE "system_user" SET is_enabled = false WHERE id = 42`, true);
      expect(await check()).toBeNull();
      expect(await check(41)).toBe('token-before');
      await harness.query(
        sql`UPDATE "system_user" SET is_enabled = (id = 42) WHERE id IN (41,42)`,
        true,
      );
      expect(await check()).toBeNull();
      await harness.query(sql`UPDATE "system_user" SET is_enabled = true WHERE id = 41`, true);
      await harness.query(
        sql`UPDATE admin_mobile_device SET is_enabled = false WHERE client_id = ${phone}`,
        true,
      );
      expect(await check()).toBeNull();
      await harness.query(
        sql`UPDATE admin_mobile_device SET is_enabled = true, report_token_hash = 'token-after' WHERE client_id = ${phone}`,
        true,
      );
      expect(await check()).toBe('token-after');
      await harness.query(sql`DELETE FROM admin_mobile_device WHERE client_id = ${phone}`, true);
      expect(await check()).toBeNull();
    });
  });

  it('limits session expiry and audit retention to the deployment allowlist, including an empty list', async () => {
    const old = {
      ONE_GATE_PROFILE: getEnv('ONE_GATE_PROFILE'),
      ONE_GATE_DEVICE_IDS: getEnv('ONE_GATE_DEVICE_IDS'),
    };
    const after = Date.now() + 60_000;
    const phone = 'retention-fixture';
    const sessionId = 'ops_retention_fixture';
    try {
      await harness.run(async () => {
        await repository.createSession({
          clientId: phone,
          sessionId,
          actorId: 1,
          actorName: 'tester',
          expiresAtUtc: after,
        });
        await harness.query(
          sql`INSERT INTO admin_mobile_device_ops_audit(session_id, request_id, client_id, actor_id,
          operation, status, request_bytes, request_ciphertext)
          VALUES (${sessionId},'request_retention',${phone},1,'device.audio.get','SUCCESS',1,'fixture')`,
          true,
        );
        const cleanup = async () => {
          await repository.expireSessions(after);
          await repository.cleanupAudits(after);
        };
        for (const ids of ['', 'other-business-phone']) {
          setEnv({ ONE_GATE_PROFILE: 'business', ONE_GATE_DEVICE_IDS: ids });
          await cleanup();
        }
        setEnv({ ONE_GATE_PROFILE: 'personal', ONE_GATE_DEVICE_IDS: phone });
        const audits = () => repository.listAudits({ sessionId, pageNo: 1, pageSize: 10 });
        expect((await repository.getSession(sessionId))?.status).toBe('PENDING_DEVICE');
        expect((await audits()).total).toBe(1);
        await cleanup();
        expect((await repository.getSession(sessionId))?.status).toBe('EXPIRED');
        expect((await audits()).total).toBe(0);
      });
    } finally {
      setEnv(old);
    }
  });
});
