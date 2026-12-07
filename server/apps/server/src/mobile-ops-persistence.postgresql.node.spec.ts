import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from "../test/postgresql.js";
import {
  withMobileOpsPersistence,
  type MobileOpsEnvironment,
} from "./mobile-ops-persistence.js";

describe.skipIf(!postgresTestsConfigured)(
  "backplane PostgreSQL session persistence",
  () => {
    let harness: PostgresTestHarness;
    let environment: MobileOpsEnvironment;
    const metadata = {
      sessionId: "ops_pgfixture12345678",
      clientId: "fixture-phone",
      actorId: 1,
      expiresAt: Date.now() + 60000,
    };
    beforeAll(async () => {
      harness = await createPostgresTestHarness("backplane_ops");
      await harness.reset();
      environment = {
        DATABASE_BACKEND: "postgresql",
        PG_SCHEMA: harness.schema,
        HYPERDRIVE: {
          connectionString: process.env.ONE_GATE_TEST_POSTGRES_URL!,
        },
        MOBILE_SENSITIVE_DATA_KEY: "unused-persistence-fixture",
      };
      await harness.query(
        sql`INSERT INTO admin_mobile_device_ops_session(session_id,active_client_id,client_id,actor_id,actor_name,status,expires_at_utc)
      VALUES (${metadata.sessionId},${metadata.clientId},${metadata.clientId},1,'fixture','PENDING_DEVICE',${metadata.expiresAt})`,
        true
      );
    });
    afterAll(async () => {
      await harness?.close();
    });

    it("preserves request uniqueness, artifact CAS and terminal response CAS across fresh event clients", async () => {
      const insert = {
        metadata,
        requestId: "request_fixture",
        operation: "device.screen.capture",
        bytes: 10,
        ciphertext: "v1.encrypted-request-fixture",
        now: Date.now(),
      };
      const inserted = await Promise.all(
        [1, 2].map(() =>
          withMobileOpsPersistence(environment, (persistence) =>
            persistence.insertRequest(insert)
          )
        )
      );
      expect(inserted.sort()).toEqual([false, true]);
      const claims = await Promise.all(
        [1, 2].map(() =>
          withMobileOpsPersistence(environment, (persistence) =>
            persistence.claimArtifact(metadata.sessionId, insert.requestId, 100)
          )
        )
      );
      expect(claims.sort()).toEqual([false, true]);
      const finish = {
        sessionId: metadata.sessionId,
        requestId: insert.requestId,
        status: "SUCCESS",
        code: "OPS_OPERATION_SUCCEEDED",
        durationMs: 2,
        bytes: 40,
        ciphertext: "v1.encrypted-response-fixture",
        now: Date.now(),
      };
      await withMobileOpsPersistence(environment, (persistence) =>
        persistence.finishResponse(finish)
      );
      await withMobileOpsPersistence(environment, (persistence) =>
        persistence.finishResponse({ ...finish, status: "FAILURE", bytes: 999 })
      );
      await withMobileOpsPersistence(environment, async (persistence) => {
        expect(
          await persistence.findAudit(metadata.sessionId, insert.requestId)
        ).toEqual({
          operation: insert.operation,
          status: "SUCCESS",
          responseBytes: 140,
        });
        await persistence.updateSession(metadata, {
          status: "CLOSED",
          terminal: true,
          code: "OPS_SESSION_CLOSED",
        });
        expect(await persistence.findSession(metadata.sessionId)).toEqual({
          clientId: metadata.clientId,
          activeClientId: null,
          expiresAtUtc: metadata.expiresAt,
        });
      });
      const rows = await harness.query(
        sql`SELECT request_ciphertext,response_ciphertext FROM admin_mobile_device_ops_audit WHERE session_id=${metadata.sessionId}`
      );
      expect(rows).toEqual([
        {
          request_ciphertext: insert.ciphertext,
          response_ciphertext: finish.ciphertext,
        },
      ]);
      const escaped = await withMobileOpsPersistence(
        environment,
        async (persistence) => persistence
      );
      await expect(escaped.findSession(metadata.sessionId)).rejects.toThrow(
        "scope is missing"
      );
    });

    it("keeps a closed session terminal and rejects late request audits", async () => {
      const closedMetadata = {
        ...metadata,
        sessionId: "ops_pgclosed12345678",
        expiresAt: Date.now() + 60000,
      };
      await harness.query(
        sql`INSERT INTO admin_mobile_device_ops_session(session_id,active_client_id,client_id,actor_id,actor_name,status,expires_at_utc)
      VALUES (${closedMetadata.sessionId},${closedMetadata.clientId},${closedMetadata.clientId},1,'fixture','PENDING_DEVICE',${closedMetadata.expiresAt})`,
        true
      );
      await withMobileOpsPersistence(environment, (persistence) =>
        persistence.updateSession(closedMetadata, {
          status: "CLOSED",
          terminal: true,
          code: "OPS_SESSION_CLOSED",
        })
      );
      const sessionQuery = sql`SELECT status,active_client_id,closed_at_utc,close_code,connected_at_utc
        FROM admin_mobile_device_ops_session WHERE session_id=${closedMetadata.sessionId}`;
      const [closed] = await harness.query(sessionQuery);
      expect(closed).toMatchObject({
        status: "CLOSED",
        active_client_id: null,
        close_code: "OPS_SESSION_CLOSED",
        connected_at_utc: null,
      });
      expect(closed.closed_at_utc).not.toBeNull();

      await withMobileOpsPersistence(environment, (persistence) =>
        persistence.updateSession(closedMetadata, {
          status: "CONNECTED",
          connected: true,
        })
      );
      expect(await harness.query(sessionQuery)).toEqual([closed]);
      expect(
        await withMobileOpsPersistence(environment, (persistence) =>
          persistence.insertRequest({
            metadata: closedMetadata,
            requestId: "request_after_close",
            operation: "device.screen.capture",
            bytes: 10,
            ciphertext: "v1.encrypted-late-request-fixture",
            now: Date.now(),
          })
        )
      ).toBe(false);
      expect(
        await harness.query(
          sql`SELECT request_id FROM admin_mobile_device_ops_audit WHERE session_id=${closedMetadata.sessionId}`
        )
      ).toEqual([]);
    });
  }
);
