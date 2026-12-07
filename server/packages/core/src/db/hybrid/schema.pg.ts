import { pgTable, text, uniqueIndex, index } from "drizzle-orm/pg-core";
import {
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "../postgresql/columns";

export const backgroundLeaseTable = pgTable(
  "one_gate_background_lease",
  {
    leaseKey: text("lease_key").primaryKey(),
    runtime: text("runtime").$type<"worker" | "node">().notNull(),
    owner: text("owner").notNull(),
    generation: pgInteger("generation").notNull(),
    expiresAtUtc: pgInteger("expires_at_utc").notNull(),
    deadlineAtUtc: pgInteger("deadline_at_utc").notNull(),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc").notNull(),
  },
  (table) => pgIntegerBounds("one_gate_background_lease", table)
);

export const backgroundJobExecutionTable = pgTable(
  "one_gate_job_execution",
  {
    id: pgIdentity(),
    jobId: pgInteger("job_id").notNull(),
    scheduledAtUtc: pgInteger("scheduled_at_utc").notNull(),
    leaseKey: text("lease_key").notNull(),
    owner: text("owner").notNull(),
    generation: pgInteger("generation").notNull(),
    status: text("status")
      .$type<"running" | "succeeded" | "failed" | "unknown">()
      .notNull(),
    startedAtUtc: pgInteger("started_at_utc").notNull(),
    finishedAtUtc: pgInteger("finished_at_utc"),
    resultCode: text("result_code"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
  },
  (table) => [
    uniqueIndex("one_gate_job_execution_occurrence_unique").on(
      table.jobId,
      table.scheduledAtUtc
    ),
    index("one_gate_job_execution_status_idx").on(table.status),
    ...pgIntegerBounds("one_gate_job_execution", table),
  ]
);
