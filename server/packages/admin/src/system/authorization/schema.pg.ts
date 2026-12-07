import { sql } from "drizzle-orm";
import type { InferSelectModel } from "drizzle-orm";
import { pgTable, text, check } from "drizzle-orm/pg-core";
import {
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";
import type { authorizationConnectionTable as SqliteAuthorizationConnectionTable } from "./model";

export const authorizationConnectionTable = pgTable(
  "system_authorization_connection",
  {
    id: text("id")
      .$type<
        InferSelectModel<typeof SqliteAuthorizationConnectionTable>["id"]
      >()
      .primaryKey(),
    issuer: text("issuer").notNull(),
    authorizationBaseUrl: text("authorization_base_url").notNull(),
    audience: text("audience").notNull(),
    clientId: text("client_id").notNull(),
    encryptedClientSecret: text("encrypted_client_secret").notNull(),
    cloudflareAccessClientId: text("cloudflare_access_client_id"),
    encryptedCloudflareAccessClientSecret: text(
      "encrypted_cloudflare_access_client_secret"
    ),
    status: text("status")
      .$type<
        InferSelectModel<typeof SqliteAuthorizationConnectionTable>["status"]
      >()
      .notNull(),
    configVersion: pgInteger("config_version").notNull(),
    lastTestedAtUtc: pgInteger("last_tested_at_utc"),
    updatedByUserId: pgInteger("updated_by_user_id").notNull(),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [
    check(
      "system_authorization_connection_singleton_check",
      sql`${table.id} = 'default'`
    ),
    check(
      "system_authorization_connection_status_check",
      sql`${table.status} IN ('draft', 'ready', 'disabled')`
    ),
    check(
      "system_authorization_connection_version_check",
      sql`${table.configVersion} > 0`
    ),
    ...pgIntegerBounds("system_authorization_connection", table),
  ]
);
