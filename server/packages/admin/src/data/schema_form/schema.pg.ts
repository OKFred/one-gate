import { pgTable, text, boolean } from "drizzle-orm/pg-core";
import {
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";

export const schemaFormTable = pgTable(
  "system_schema_form",
  {
    id: pgIdentity(),
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    schemaData: text("schema_data").notNull(),
    uiSchemaData: text("ui_schema_data"),
    remark: text("remark"),
    isEnabled: boolean("is_enabled").notNull(),
    source: text("source").notNull(),
    creatorId: pgInteger("creator_id").notNull(),
    creatorName: text("creator_name"),
    updaterId: pgInteger("updater_id"),
    updaterName: text("updater_name"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [...pgIntegerBounds("system_schema_form", table)]
);

export default schemaFormTable;
