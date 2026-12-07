import type { InferSelectModel } from "drizzle-orm";
import { pgTable, text, index } from "drizzle-orm/pg-core";
import {
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";
import type { oauthStateTable as SqliteOauthStateTable } from "./model";

export const oauthStateTable = pgTable(
  "system_oauth_state",
  {
    stateDigest: text("state_digest").primaryKey(),
    provider: text("provider")
      .$type<InferSelectModel<typeof SqliteOauthStateTable>["provider"]>()
      .notNull(),
    intent: text("intent")
      .$type<InferSelectModel<typeof SqliteOauthStateTable>["intent"]>()
      .notNull(),
    redirectUri: text("redirect_uri").notNull(),
    userId: pgInteger("user_id"),
    expiresAtUtc: pgInteger("expires_at_utc").notNull(),
    consumedAtUtc: pgInteger("consumed_at_utc"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
  },
  (table) => [
    index("system_oauth_state_expiry_idx").on(table.expiresAtUtc),
    ...pgIntegerBounds("system_oauth_state", table),
  ]
);
