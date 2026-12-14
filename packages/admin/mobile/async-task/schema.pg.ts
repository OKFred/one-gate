import type { InferSelectModel } from 'drizzle-orm';
import { pgTable, text, boolean, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  pgAuditColumns,
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
} from '@hodor/core/db/postgresql/columns';
import type { mobileAsyncTaskTable as SqliteMobileAsyncTaskTable } from './model';

export const mobileAsyncTaskTable = pgTable(
  'admin_mobile_async_task',
  {
    id: pgIdentity(),
    taskId: text('task_id').notNull(),
    clientId: text('client_id').notNull(),
    cat: text('cat').notNull(),
    script: text('script').notNull(),
    protocolVersion: pgInteger('protocol_version'),
    scriptId: text('script_id'),
    scriptVersion: pgInteger('script_version'),
    paramsJson: text('params_json'),
    timeoutMs: pgInteger('timeout_ms'),
    traceId: text('trace_id'),
    priority: text('priority')
      .$type<InferSelectModel<typeof SqliteMobileAsyncTaskTable>['priority']>()
      .notNull(),
    preemptRunning: boolean('preempt_running').notNull(),
    preemptedByTaskId: text('preempted_by_task_id'),
    status: text('status')
      .$type<InferSelectModel<typeof SqliteMobileAsyncTaskTable>['status']>()
      .notNull(),
    resultMessage: text('result_message'),
    resultCode: text('result_code'),
    resultDataJson: text('result_data_json'),
    startedAtUtc: pgInteger('started_at_utc'),
    finishedAtUtc: pgInteger('finished_at_utc'),
    expiresAtUtc: pgInteger('expires_at_utc').notNull(),
    remark: text('remark'),
    ...pgAuditColumns(),
  },
  (table) => [
    uniqueIndex('admin_mobile_async_task_id_unique').on(table.taskId),
    ...pgIntegerBounds('admin_mobile_async_task', table),
  ],
);

export default mobileAsyncTaskTable;
