import { sql, type SQL } from "drizzle-orm";
import { withWorkerPostgres } from "@hodor/core/db/postgresql/drivers.js";
import { withPostgresTransaction } from "@hodor/core/db/postgresql/runtime.js";
import {
  postgresNowMilliseconds,
  postgresSafeInteger,
} from "@hodor/core/db/postgresql/sql.js";

export type MobileOpsEnvironment = Pick<
  BackplaneEnv,
  "MOBILE_SENSITIVE_DATA_KEY"
> &
  Partial<Pick<Env, "DB">> & {
    readonly HYPERDRIVE?: Pick<BackplaneEnv["HYPERDRIVE"], "connectionString">;
    readonly DATABASE_BACKEND?: string;
    readonly PG_SCHEMA?: string;
    readonly ONE_GATE_MAINTENANCE?: string;
  };

export interface SessionMetadata {
  readonly sessionId: string;
  readonly clientId: string;
  readonly actorId: number;
  readonly expiresAt: number;
}

interface SessionRow {
  readonly clientId: string;
  readonly activeClientId: string | null;
  readonly expiresAtUtc: number;
}
interface AuditRow {
  readonly operation: string;
  readonly status: string;
  readonly responseBytes: number | null;
}
interface LifecycleUpdate {
  readonly status: string;
  readonly terminal?: boolean;
  readonly code?: string;
  readonly message?: string;
  readonly connected?: boolean;
}
interface RequestAudit {
  readonly metadata: SessionMetadata;
  readonly requestId: string;
  readonly operation: string;
  readonly bytes: number;
  readonly ciphertext: string;
  readonly now: number;
}
interface ResponseAudit {
  readonly sessionId: string;
  readonly requestId: string;
  readonly status: string;
  readonly code: string | null;
  readonly durationMs: number | null;
  readonly bytes: number;
  readonly ciphertext: string;
  readonly now: number;
}
export interface MobileOpsPersistence {
  findSession(sessionId: string): Promise<SessionRow | null>;
  updateSession(
    metadata: SessionMetadata,
    input: LifecycleUpdate
  ): Promise<void>;
  findAudit(sessionId: string, requestId: string): Promise<AuditRow | null>;
  claimArtifact(
    sessionId: string,
    requestId: string,
    bytes: number
  ): Promise<boolean>;
  insertRequest(input: RequestAudit): Promise<boolean>;
  finishResponse(input: ResponseAudit): Promise<void>;
}

function d1Persistence(database: D1Database): MobileOpsPersistence {
  return {
    findSession: (id) =>
      database
        .prepare(
          `SELECT client_id AS clientId, active_client_id AS activeClientId,
      expires_at_utc AS expiresAtUtc FROM admin_mobile_device_ops_session WHERE session_id = ?`
        )
        .bind(id)
        .first<SessionRow>(),
    async updateSession(metadata, input) {
      const now = Date.now();
      await database
        .prepare(
          `UPDATE admin_mobile_device_ops_session
        SET status = ?, active_client_id = ?, connected_at_utc = COALESCE(connected_at_utc, ?),
        last_active_at_utc = ?, closed_at_utc = ?, close_code = ?, close_message = ?, update_time_utc = ? WHERE session_id = ?
        AND (? = 1 OR (active_client_id = ? AND closed_at_utc IS NULL AND expires_at_utc > ?))`
        )
        .bind(
          input.status,
          input.terminal ? null : metadata.clientId,
          input.connected ? now : null,
          now,
          input.terminal ? now : null,
          input.code || null,
          input.message || null,
          now,
          metadata.sessionId,
          input.terminal ? 1 : 0,
          metadata.clientId,
          now
        )
        .run();
    },
    findAudit: (id, request) =>
      database
        .prepare(
          `SELECT operation, status, response_bytes AS responseBytes
      FROM admin_mobile_device_ops_audit WHERE session_id = ? AND request_id = ?`
        )
        .bind(id, request)
        .first<AuditRow>(),
    async claimArtifact(id, request, bytes) {
      const result = await database
        .prepare(
          `UPDATE admin_mobile_device_ops_audit SET response_bytes = COALESCE(response_bytes, 0) + ?
        WHERE session_id = ? AND request_id = ? AND status = 'EXECUTING' AND COALESCE(response_bytes, 0) = 0`
        )
        .bind(bytes, id, request)
        .run();
      return result.meta.changes === 1;
    },
    async insertRequest(input) {
      const { metadata } = input;
      const result = await database
        .prepare(
          `INSERT OR IGNORE INTO admin_mobile_device_ops_audit
        (session_id, request_id, client_id, actor_id, operation, status, request_bytes, request_ciphertext, create_time_utc)
        SELECT ?, ?, ?, ?, ?, 'EXECUTING', ?, ?, ? FROM admin_mobile_device_ops_session
        WHERE session_id = ? AND active_client_id = ? AND closed_at_utc IS NULL AND expires_at_utc > ?`
        )
        .bind(
          metadata.sessionId,
          input.requestId,
          metadata.clientId,
          metadata.actorId,
          input.operation,
          input.bytes,
          input.ciphertext,
          input.now,
          metadata.sessionId,
          metadata.clientId,
          Date.now()
        )
        .run();
      return result.meta.changes === 1;
    },
    async finishResponse(input) {
      await database
        .prepare(
          `UPDATE admin_mobile_device_ops_audit SET status = ?, result_code = ?, duration_ms = ?,
        response_bytes = COALESCE(response_bytes, 0) + ?, response_ciphertext = ?, finish_time_utc = ?
        WHERE session_id = ? AND request_id = ? AND finish_time_utc IS NULL`
        )
        .bind(
          input.status,
          input.code,
          input.durationMs,
          input.bytes,
          input.ciphertext,
          input.now,
          input.sessionId,
          input.requestId
        )
        .run();
    },
  };
}

async function postgresQuery<Row extends Record<string, unknown>>(
  query: SQL,
  write = false
) {
  return withPostgresTransaction((database) => database.execute<Row>(query), {
    write,
  });
}

const postgresPersistence: MobileOpsPersistence = {
  async findSession(id) {
    const row = (
      await postgresQuery<{
        clientId: string;
        activeClientId: string | null;
        expiresAtUtc: string;
      }>(sql`
      SELECT client_id AS "clientId", active_client_id AS "activeClientId", expires_at_utc AS "expiresAtUtc"
      FROM admin_mobile_device_ops_session WHERE session_id = ${id}`)
    ).rows[0];
    return row
      ? { ...row, expiresAtUtc: postgresSafeInteger(row.expiresAtUtc) }
      : null;
  },
  async updateSession(metadata, input) {
    const now = Date.now();
    await postgresQuery(
      sql`UPDATE admin_mobile_device_ops_session
      SET status = ${input.status}, active_client_id = ${input.terminal ? null : metadata.clientId},
        connected_at_utc = COALESCE(connected_at_utc, ${input.connected ? now : null}),
        last_active_at_utc = ${now}, closed_at_utc = ${input.terminal ? now : null},
        close_code = ${input.code || null}, close_message = ${input.message || null}, update_time_utc = ${now}
      WHERE session_id = ${metadata.sessionId}
        AND (${!!input.terminal} OR (active_client_id = ${metadata.clientId}
          AND closed_at_utc IS NULL AND expires_at_utc > ${postgresNowMilliseconds()}))`,
      true
    );
  },
  async findAudit(id, request) {
    const row = (
      await postgresQuery<{
        operation: string;
        status: string;
        responseBytes: string | null;
      }>(sql`
      SELECT operation, status, response_bytes AS "responseBytes" FROM admin_mobile_device_ops_audit
      WHERE session_id = ${id} AND request_id = ${request}`)
    ).rows[0];
    return row
      ? {
          ...row,
          responseBytes:
            row.responseBytes === null
              ? null
              : postgresSafeInteger(row.responseBytes),
        }
      : null;
  },
  async claimArtifact(id, request, bytes) {
    const result = await postgresQuery(
      sql`UPDATE admin_mobile_device_ops_audit
      SET response_bytes = COALESCE(response_bytes, 0) + ${bytes}
      WHERE session_id = ${id} AND request_id = ${request} AND status = 'EXECUTING'
        AND COALESCE(response_bytes, 0) = 0`,
      true
    );
    return result.rowCount === 1;
  },
  async insertRequest(input) {
    const { metadata } = input;
    const result = await postgresQuery(
      sql`INSERT INTO admin_mobile_device_ops_audit
      (session_id, request_id, client_id, actor_id, operation, status, request_bytes, request_ciphertext, create_time_utc)
      SELECT ${metadata.sessionId}, ${input.requestId}, ${metadata.clientId}, ${metadata.actorId}, ${input.operation},
        'EXECUTING', ${input.bytes}, ${input.ciphertext}, ${input.now} FROM admin_mobile_device_ops_session
      WHERE session_id = ${metadata.sessionId} AND active_client_id = ${metadata.clientId}
        AND closed_at_utc IS NULL AND expires_at_utc > ${postgresNowMilliseconds()}
      ON CONFLICT (session_id, request_id) DO NOTHING`,
      true
    );
    return result.rowCount === 1;
  },
  async finishResponse(input) {
    await postgresQuery(
      sql`UPDATE admin_mobile_device_ops_audit
      SET status = ${input.status}, result_code = ${input.code}, duration_ms = ${input.durationMs},
        response_bytes = COALESCE(response_bytes, 0) + ${input.bytes}, response_ciphertext = ${input.ciphertext}, finish_time_utc = ${input.now}
      WHERE session_id = ${input.sessionId} AND request_id = ${input.requestId} AND finish_time_utc IS NULL`,
      true
    );
  },
};

/** Each request, WebSocket callback, or alarm owns and closes its Hyperdrive client. */
export function withMobileOpsPersistence<T>(
  env: MobileOpsEnvironment,
  operation: (persistence: MobileOpsPersistence) => Promise<T>
): Promise<T> {
  if (env.DATABASE_BACKEND === "postgresql") {
    if (!env.HYPERDRIVE?.connectionString)
      throw new Error("BACKPLANE_UNAVAILABLE");
    return withWorkerPostgres(
      {
        connectionString: env.HYPERDRIVE.connectionString,
        schema: env.PG_SCHEMA || "one_gate",
      },
      () => operation(postgresPersistence)
    );
  }
  if (!env.DB) throw new Error("BACKPLANE_UNAVAILABLE");
  return operation(d1Persistence(env.DB));
}
