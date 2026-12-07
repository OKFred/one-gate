import {
  getPostgresDb,
  withPostgresTransaction,
} from "@hodor/core/db/postgresql/runtime";
import { eq, sql } from "drizzle-orm";

import { mobileDeviceTable } from "../../device/schema.pg.js";
import { mobileAsyncTaskTable } from "../schema.pg.js";
import { mobileTaskRuntimeTable } from "./schema.pg.js";
import { TASK_RUNTIME_TTL_MS, type TaskRuntimeSnapshot } from "./domain.js";

export type TaskRuntimeRecord = typeof mobileTaskRuntimeTable.$inferSelect;

export class TaskRuntimeRepository {
  async get(clientId: string): Promise<TaskRuntimeRecord | undefined> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const [row] = await db
        .select()
        .from(mobileTaskRuntimeTable)
        .where(eq(mobileTaskRuntimeTable.clientId, clientId));
      return row;
    }, {});
  }

  /** A duplicate report never refreshes the server receipt time. */
  async store(
    snapshot: TaskRuntimeSnapshot,
    receivedTimeUtc: number,
    reportTokenHash: string
  ): Promise<boolean> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        const { rows } = await db.execute<{ clientId: string }>(sql`
      INSERT INTO ${mobileTaskRuntimeTable}
        (client_id, session_id, session_started_at, revision, device_time_utc, received_time_utc, snapshot_json)
      SELECT ${snapshot.deviceId}, ${snapshot.sessionId}, ${snapshot.sessionStartedAt},
        ${snapshot.revision}, ${snapshot.timestamp}, ${receivedTimeUtc}, ${JSON.stringify(snapshot)}
      WHERE EXISTS (
        SELECT 1 FROM ${mobileDeviceTable}
        WHERE client_id = ${snapshot.deviceId} AND is_enabled = true
          AND report_token_hash = ${reportTokenHash}
      )
      ON CONFLICT(client_id) DO UPDATE SET
        session_id = excluded.session_id,
        session_started_at = excluded.session_started_at,
        revision = excluded.revision,
        device_time_utc = excluded.device_time_utc,
        received_time_utc = excluded.received_time_utc,
        snapshot_json = excluded.snapshot_json
      WHERE excluded.device_time_utc >= ${mobileTaskRuntimeTable}.device_time_utc
        AND (
          (excluded.session_id = ${mobileTaskRuntimeTable}.session_id
            AND excluded.session_started_at = ${mobileTaskRuntimeTable}.session_started_at
            AND excluded.revision > ${mobileTaskRuntimeTable}.revision)
          OR
          (excluded.session_id <> ${mobileTaskRuntimeTable}.session_id
            AND excluded.session_started_at > ${mobileTaskRuntimeTable}.session_started_at)
        )
      RETURNING client_id AS "clientId"
    `);
        return rows.length > 0;
      },
      { write: true }
    );
  }

  /** Bind eligibility to the exact snapshot and active task identity in SQL. */
  async cancellableTaskIds(
    snapshot: TaskRuntimeSnapshot,
    now: number
  ): Promise<string[]> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const taskIds = [
        ...(snapshot.running ? [snapshot.running.taskId] : []),
        ...snapshot.queued.map((item) => item.taskId),
      ];
      if (taskIds.length === 0) return [];
      const { rows } = await db.execute<{ taskId: string }>(sql`
      SELECT tasks.task_id AS "taskId"
      FROM ${mobileAsyncTaskTable} AS tasks
      INNER JOIN ${mobileTaskRuntimeTable} AS runtime ON runtime.client_id = tasks.client_id
      INNER JOIN ${mobileDeviceTable} AS devices ON devices.client_id = tasks.client_id
      WHERE tasks.task_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(taskIds)}::jsonb))
        AND tasks.client_id = ${snapshot.deviceId}
        AND tasks.protocol_version = 2
        AND tasks.status IN ('PENDING', 'RUNNING')
        AND devices.is_enabled = true
        AND runtime.session_id = ${snapshot.sessionId}
        AND runtime.revision = ${snapshot.revision}
        AND runtime.received_time_utc >= ${now - TASK_RUNTIME_TTL_MS}
        AND runtime.received_time_utc <= ${now}
        AND (
          (runtime.snapshot_json::jsonb #>> '{running,taskId}' = tasks.task_id
            AND runtime.snapshot_json::jsonb #>> '{running,scriptId}' = tasks.script_id
            AND runtime.snapshot_json::jsonb #> '{running,cancellable}' = 'true'::jsonb)
          OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(runtime.snapshot_json::jsonb -> 'queued') AS queued(value)
            WHERE queued.value ->> 'taskId' = tasks.task_id
              AND queued.value ->> 'scriptId' = tasks.script_id
              AND queued.value -> 'cancellable' = 'true'::jsonb
          )
        )
    `);
      return rows.map((row) => row.taskId);
    }, {});
  }
}

export const postgresTaskRuntimeRepository = new TaskRuntimeRepository();
