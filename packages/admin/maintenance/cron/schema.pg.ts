import { pgTable, text, boolean } from 'drizzle-orm/pg-core';
import {
  pgAuditColumns,
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
} from '@hodor/core/db/postgresql/columns';

export const cronTable = pgTable(
  'system_cron_job',
  {
    id: pgIdentity(),
    jobKey: text('job_key').notNull(),
    name: text('name').notNull(),
    cronExpression: text('cron_expression').notNull(),
    status: boolean('status').notNull(),
    parameters: text('parameters'),
    lastRunTimeUtc: pgInteger('last_run_time_utc'),
    nextRunTimeUtc: pgInteger('next_run_time_utc'),
    runCount: pgInteger('run_count').notNull(),
    ...pgAuditColumns(),
  },
  (table) => [...pgIntegerBounds('system_cron_job', table)],
);

export const cronLogTable = pgTable(
  'system_cron_job_log',
  {
    id: pgIdentity(),
    jobId: pgInteger('job_id').notNull(),
    status: boolean('status').notNull(),
    errorMessage: text('error_message'),
    responseBody: text('response_body'),
    startTimeUtc: pgInteger('start_time_utc').notNull(),
    endTimeUtc: pgInteger('end_time_utc').notNull(),
    durationMs: pgInteger('duration_ms').notNull(),
  },
  (table) => [...pgIntegerBounds('system_cron_job_log', table)],
);

export default cronTable;
