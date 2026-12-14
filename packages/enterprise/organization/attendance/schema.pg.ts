import type { InferSelectModel } from 'drizzle-orm';
import { pgTable, text } from 'drizzle-orm/pg-core';
import {
  pgAuditColumns,
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
} from '@hodor/core/db/postgresql/columns';
import type { attendanceTable as SqliteAttendanceTable } from './model';

export const attendanceTable = pgTable(
  'enterprise_attendance',
  {
    id: pgIdentity(),
    employeeId: pgInteger('employee_id').notNull(),
    date: text('date').notNull(),
    checkInTime: pgInteger('check_in_time'),
    checkOutTime: pgInteger('check_out_time'),
    status: pgInteger('status')
      .$type<InferSelectModel<typeof SqliteAttendanceTable>['status']>()
      .notNull(),
    remark: text('remark'),
    ...pgAuditColumns(),
  },
  (table) => [...pgIntegerBounds('enterprise_attendance', table)],
);

export default attendanceTable;
