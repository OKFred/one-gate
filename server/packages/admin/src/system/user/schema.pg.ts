import type { InferSelectModel } from "drizzle-orm";
import { pgJsonText } from "@hodor/core/db/postgresql/json-column";
import type { userOauthTable as SqliteUserOauthTable } from "./model";

import {
  pgTable,
  text,
  boolean,
  jsonb,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import {
  pgAuditColumns,
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";

export const userTable = pgTable(
  "system_user",
  {
    id: pgIdentity(),
    username: text("username").notNull().unique(),
    password: text("password").notNull(),
    langCode: text("lang_code").notNull(),
    remark: text("remark"),
    regionId: pgInteger("region_id"),
    departmentId: pgInteger("department_id"),
    roleIdArr: jsonb("role_id_arr").$type<number[]>().notNull(),
    isEnabled: boolean("is_enabled").notNull(),
    ...pgAuditColumns(),
  },
  (table) => pgIntegerBounds("system_user", table)
);

export default userTable;

export const userOauthTable = pgTable(
  "system_user_oauth",
  {
    id: pgIdentity(),
    userId: pgInteger("user_id").notNull(),
    provider: text("provider").notNull(),
    providerId: text("provider_id").notNull(),
    providerUsername: text("provider_username"),
    providerTenantId: text("provider_tenant_id"),
    encryptedProfile: text("encrypted_profile"),
    encryptedAccessToken: text("encrypted_access_token"),
    encryptedRefreshToken: text("encrypted_refresh_token"),
    scopes:
      pgJsonText("scopes").$type<
        InferSelectModel<typeof SqliteUserOauthTable>["scopes"]
      >(),
    tokenExpiresAtUtc: pgInteger("token_expires_at_utc"),
    lastVerifiedAtUtc: pgInteger("last_verified_at_utc"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [
    uniqueIndex("system_user_oauth_provider_identity_unique").on(
      table.provider,
      table.providerId
    ),
    uniqueIndex("system_user_oauth_user_provider_unique").on(
      table.userId,
      table.provider
    ),
    ...pgIntegerBounds("system_user_oauth", table),
  ]
);
