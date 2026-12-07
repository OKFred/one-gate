import type { InferSelectModel } from "drizzle-orm";
import { pgTable, text, boolean } from "drizzle-orm/pg-core";
import {
  pgAuditColumns,
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
} from "@hodor/core/db/postgresql/columns";
import type { apiTaskTable as SqliteApiTaskTable } from "./model";

export const apiTaskTable = pgTable(
  "maintenance_api_task",
  {
    id: pgIdentity(),
    taskKey: text("task_key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    baseUrl: text("base_url").notNull(),
    path: text("path").notNull(),
    method: text("method")
      .$type<InferSelectModel<typeof SqliteApiTaskTable>["method"]>()
      .notNull(),
    headers: text("headers"),
    requestSchema: text("request_schema"),
    responseSchema: text("response_schema"),
    timeoutMs: pgInteger("timeout_ms").notNull(),
    isEnabled: boolean("is_enabled").notNull(),
    ...pgAuditColumns(),
  },
  (table) => [...pgIntegerBounds("maintenance_api_task", table)]
);

export default apiTaskTable;
