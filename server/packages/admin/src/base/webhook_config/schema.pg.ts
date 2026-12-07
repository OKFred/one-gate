import { pgTable, text, boolean, index } from "drizzle-orm/pg-core";
import {
  pgAuditColumns,
  pgIdentity,
  pgIntegerBounds,
} from "@hodor/core/db/postgresql/columns";

export const webhookConfigTable = pgTable(
  "base_webhook_config",
  {
    id: pgIdentity(),
    source: text("source").notNull(),
    url: text("url").notNull(),
    isEnabled: boolean("is_enabled").notNull(),
    isPrimary: boolean("is_primary").notNull(),
    remark: text("remark"),
    ...pgAuditColumns(),
  },
  (table) => [
    index("idx_base_webhook_config_source").on(table.source),
    ...pgIntegerBounds("base_webhook_config", table),
  ]
);

export default webhookConfigTable;
