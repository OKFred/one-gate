import type { InferSelectModel } from "drizzle-orm";
import { pgTable, text, boolean } from "drizzle-orm/pg-core";
import {
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";
import type { mailRecipientTable as SqliteMailRecipientTable } from "./model";

export const mailRecipientTable = pgTable(
  "mail_recipient",
  {
    id: pgIdentity(),
    email: text("email").notNull(),
    name: text("name"),
    scope: text("scope")
      .$type<InferSelectModel<typeof SqliteMailRecipientTable>["scope"]>()
      .notNull(),
    tenantId: pgInteger("tenant_id"),
    userId: pgInteger("user_id"),
    remoteLoginWarn: boolean("remote_login_warn").notNull(),
    marketingEdm: boolean("marketing_edm").notNull(),
    tags: text("tags"),
    remark: text("remark"),
    creatorId: pgInteger("creator_id"),
    updaterId: pgInteger("updater_id"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [...pgIntegerBounds("mail_recipient", table)]
);
