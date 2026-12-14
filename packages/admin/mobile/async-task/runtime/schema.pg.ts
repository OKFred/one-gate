import { foreignKey, pgTable, text } from 'drizzle-orm/pg-core';
import { pgInteger, pgIntegerBounds } from '@hodor/core/db/postgresql/columns';
import { mobileDeviceTable } from '../../device/schema.pg';

export const mobileTaskRuntimeTable = pgTable(
  'admin_mobile_task_runtime',
  {
    clientId: text('client_id').primaryKey().notNull(),
    sessionId: text('session_id').notNull(),
    sessionStartedAt: pgInteger('session_started_at').notNull(),
    revision: pgInteger('revision').notNull(),
    deviceTimeUtc: pgInteger('device_time_utc').notNull(),
    receivedTimeUtc: pgInteger('received_time_utc').notNull(),
    snapshotJson: text('snapshot_json').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'admin_mobile_task_runtime_device_fk',
      columns: [table.clientId],
      foreignColumns: [mobileDeviceTable.clientId],
    }).onDelete('cascade'),
    ...pgIntegerBounds('admin_mobile_task_runtime', table),
  ],
);
