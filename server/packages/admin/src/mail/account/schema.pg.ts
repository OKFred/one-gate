import type { InferSelectModel } from 'drizzle-orm';
import { pgTable, text, boolean, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  pgAuditColumns,
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
} from '@hodor/core/db/postgresql/columns';
import type { mailAccountTable as SqliteMailAccountTable } from './model';

export const mailAccountTable = pgTable(
  'mail_account',
  {
    id: pgIdentity(),
    mailAddress: text('mail_address').notNull().unique(),
    password: text('password').notNull(),
    nickname: text('nickname').notNull(),
    host: text('host').notNull(),
    port: pgInteger('port').notNull(),
    isEnabled: boolean('is_enabled').notNull(),
    scope: text('scope')
      .$type<InferSelectModel<typeof SqliteMailAccountTable>['scope']>()
      .notNull(),
    tenantId: pgInteger('tenant_id'),
    userId: pgInteger('user_id'),
    remark: text('remark'),
    ...pgAuditColumns(),
  },
  (table) => [
    uniqueIndex('idx_mail_address').on(table.mailAddress),
    ...pgIntegerBounds('mail_account', table),
  ],
);

export default mailAccountTable;
