import { sql } from "drizzle-orm";
import type { InferSelectModel } from "drizzle-orm";
import { pgTable, text, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import {
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";
import { pgJsonText } from "@hodor/core/db/postgresql/json-column";
import type {
  ssoConnectionTable as SqliteSsoConnectionTable,
  userSsoIdentityTable as SqliteUserSsoIdentityTable,
  ssoOidcTransactionTable as SqliteSsoOidcTransactionTable,
} from "./model";

export const ssoConnectionTable = pgTable(
  "system_sso_connection",
  {
    id: text("id")
      .$type<InferSelectModel<typeof SqliteSsoConnectionTable>["id"]>()
      .primaryKey(),
    issuer: text("issuer").notNull(),
    clientId: text("client_id").notNull(),
    audience: text("audience").notNull(),
    allowedTenantId: text("allowed_tenant_id").notNull(),
    redirectUrisJson: pgJsonText("redirect_uris_json")
      .$type<
        InferSelectModel<typeof SqliteSsoConnectionTable>["redirectUrisJson"]
      >()
      .notNull(),
    status: text("status")
      .$type<InferSelectModel<typeof SqliteSsoConnectionTable>["status"]>()
      .notNull(),
    configVersion: pgInteger("config_version").notNull(),
    lastTestedAtUtc: pgInteger("last_tested_at_utc"),
    updatedByUserId: pgInteger("updated_by_user_id"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [
    check(
      "system_sso_connection_singleton_check",
      sql`${table.id} = 'default'`
    ),
    check(
      "system_sso_connection_status_check",
      sql`${table.status} IN ('draft', 'ready', 'disabled')`
    ),
    check(
      "system_sso_connection_version_check",
      sql`${table.configVersion} > 0`
    ),
    ...pgIntegerBounds("system_sso_connection", table),
  ]
);

export const userSsoIdentityTable = pgTable(
  "system_user_sso_identity",
  {
    id: pgIdentity(),
    userId: pgInteger("user_id").notNull(),
    issuer: text("issuer").notNull(),
    subject: text("subject").notNull(),
    principalUserId: text("principal_user_id").notNull(),
    tenantId: text("tenant_id").notNull(),
    membershipId: text("membership_id").notNull(),
    clientId: text("client_id").notNull(),
    amr: pgJsonText("amr")
      .$type<InferSelectModel<typeof SqliteUserSsoIdentityTable>["amr"]>()
      .notNull(),
    scope: pgJsonText("scope")
      .$type<InferSelectModel<typeof SqliteUserSsoIdentityTable>["scope"]>()
      .notNull(),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [
    uniqueIndex("system_user_sso_identity_issuer_subject_unique").on(
      table.issuer,
      table.subject
    ),
    uniqueIndex("system_user_sso_identity_user_issuer_unique").on(
      table.userId,
      table.issuer
    ),
    ...pgIntegerBounds("system_user_sso_identity", table),
  ]
);

export const ssoOidcTransactionTable = pgTable(
  "system_sso_oidc_transaction",
  {
    id: text("id").primaryKey(),
    stateDigest: text("state_digest").notNull(),
    intent: text("intent")
      .$type<InferSelectModel<typeof SqliteSsoOidcTransactionTable>["intent"]>()
      .notNull(),
    expectedUserId: pgInteger("expected_user_id"),
    issuer: text("issuer").notNull(),
    clientId: text("client_id").notNull(),
    tenantId: text("tenant_id").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    encryptedCodeVerifier: text("encrypted_code_verifier").notNull(),
    nonceDigest: text("nonce_digest").notNull(),
    expiresAtUtc: pgInteger("expires_at_utc").notNull(),
    consumedAtUtc: pgInteger("consumed_at_utc"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
  },
  (table) => [
    uniqueIndex("system_sso_oidc_transaction_state_unique").on(
      table.stateDigest
    ),
    index("system_sso_oidc_transaction_expiry_idx").on(table.expiresAtUtc),
    ...pgIntegerBounds("system_sso_oidc_transaction", table),
  ]
);
