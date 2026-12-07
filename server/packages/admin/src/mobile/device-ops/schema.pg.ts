import type { InferSelectModel } from "drizzle-orm";
import { pgTable, text, index, uniqueIndex } from "drizzle-orm/pg-core";
import {
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";
import type { mobileDeviceOpsSessionTable as SqliteMobileDeviceOpsSessionTable } from "./model";

export const mobileDeviceOpsSessionTable = pgTable(
  "admin_mobile_device_ops_session",
  {
    id: pgIdentity(),
    sessionId: text("session_id").notNull(),
    activeClientId: text("active_client_id"),
    clientId: text("client_id").notNull(),
    actorId: pgInteger("actor_id").notNull(),
    actorName: text("actor_name").notNull(),
    status: text("status")
      .$type<
        InferSelectModel<typeof SqliteMobileDeviceOpsSessionTable>["status"]
      >()
      .notNull(),
    connectedAtUtc: pgInteger("connected_at_utc"),
    lastActiveAtUtc: pgInteger("last_active_at_utc"),
    expiresAtUtc: pgInteger("expires_at_utc").notNull(),
    closedAtUtc: pgInteger("closed_at_utc"),
    closeCode: text("close_code"),
    closeMessage: text("close_message"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [
    uniqueIndex("admin_mobile_device_ops_session_id_unique").on(
      table.sessionId
    ),
    uniqueIndex("admin_mobile_device_ops_active_client_unique").on(
      table.activeClientId
    ),
    index("admin_mobile_device_ops_client_time_idx").on(
      table.clientId,
      table.createTimeUtc
    ),
    ...pgIntegerBounds("admin_mobile_device_ops_session", table),
  ]
);

export const mobileDeviceOpsAuditTable = pgTable(
  "admin_mobile_device_ops_audit",
  {
    id: pgIdentity(),
    sessionId: text("session_id").notNull(),
    requestId: text("request_id").notNull(),
    clientId: text("client_id").notNull(),
    actorId: pgInteger("actor_id").notNull(),
    operation: text("operation").notNull(),
    status: text("status").notNull(),
    resultCode: text("result_code"),
    durationMs: pgInteger("duration_ms"),
    requestBytes: pgInteger("request_bytes").notNull(),
    responseBytes: pgInteger("response_bytes"),
    requestCiphertext: text("request_ciphertext").notNull(),
    responseCiphertext: text("response_ciphertext"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    finishTimeUtc: pgInteger("finish_time_utc"),
  },
  (table) => [
    uniqueIndex("admin_mobile_device_ops_audit_request_unique").on(
      table.sessionId,
      table.requestId
    ),
    index("admin_mobile_device_ops_audit_client_time_idx").on(
      table.clientId,
      table.createTimeUtc
    ),
    ...pgIntegerBounds("admin_mobile_device_ops_audit", table),
  ]
);
