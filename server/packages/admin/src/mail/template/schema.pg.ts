import type { InferSelectModel } from 'drizzle-orm';
import { pgTable, text, boolean, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  pgAuditColumns,
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
} from '@hodor/core/db/postgresql/columns';
import type { mailTemplateTable as SqliteMailTemplateTable } from './model';

export const mailTemplateTable = pgTable(
  'mail_template',
  {
    id: pgIdentity(),
    name: text('name').notNull().unique(),
    title: text('title').notNull(),
    langCode: text('lang_code').notNull(),
    content: text('content').notNull(),
    category: text('category'),
    isEnabled: boolean('is_enabled').notNull(),
    scope: text('scope')
      .$type<InferSelectModel<typeof SqliteMailTemplateTable>['scope']>()
      .notNull(),
    tenantId: pgInteger('tenant_id'),
    userId: pgInteger('user_id'),
    remark: text('remark'),
    ...pgAuditColumns(),
  },
  (table) => [
    uniqueIndex('idx_template_name').on(table.name),
    ...pgIntegerBounds('mail_template', table),
  ],
);

export default mailTemplateTable;
