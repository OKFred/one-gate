import { pgTable, text } from "drizzle-orm/pg-core";
import {
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";

export const schemaFormDataTable = pgTable(
  "system_schema_form_data",
  {
    id: pgIdentity(),
    formCode: text("form_code").notNull(),
    businessId: pgInteger("business_id").notNull(),
    dataContent: text("data_content").notNull(),
    creatorId: pgInteger("creator_id").notNull(),
    creatorName: text("creator_name"),
    updaterId: pgInteger("updater_id"),
    updaterName: text("updater_name"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [...pgIntegerBounds("system_schema_form_data", table)]
);

export default schemaFormDataTable;
