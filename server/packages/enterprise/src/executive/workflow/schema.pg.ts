import { pgTable, text, boolean } from "drizzle-orm/pg-core";
import {
  pgAuditColumns,
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";

export const workflowTable = pgTable(
  "enterprise_workflow",
  {
    id: pgIdentity(),
    name: text("name").notNull(),
    description: text("description"),
    flowData: text("flow_data").notNull(),
    isEnabled: boolean("is_enabled").notNull(),
    remark: text("remark"),
    ...pgAuditColumns(),
  },
  (table) => [...pgIntegerBounds("enterprise_workflow", table)]
);

export const workflowLogTable = pgTable(
  "enterprise_workflow_log",
  {
    id: pgIdentity(),
    workflowId: pgInteger("workflow_id").notNull(),
    status: text("status").notNull(),
    triggerType: text("trigger_type").notNull(),
    startTimeUtc: pgInteger("start_time_utc").notNull(),
    endTimeUtc: pgInteger("end_time_utc"),
    logs: text("logs"),
    creatorId: pgInteger("creator_id").notNull(),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
  },
  (table) => [...pgIntegerBounds("enterprise_workflow_log", table)]
);
