import { sql } from 'drizzle-orm';
import { check, pgTable, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { pgInteger, pgIntegerBounds } from '@hodor/core/db/postgresql/columns';
import { mailAccountTable } from '../../account/schema.pg';

export const mailReadStateTable = pgTable(
  'mail_read_state',
  {
    accountId: pgInteger('account_id')
      .notNull()
      .references(() => mailAccountTable.id, { onDelete: 'cascade' }),
    folder: text('folder', { enum: ['inbox', 'sent'] }).notNull(),
    version: pgInteger('version').notNull(),
    payload: text('payload').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.folder] }),
    check('mail_read_state_folder', sql`${table.folder} IN ('inbox', 'sent')`),
    check('mail_read_state_version', sql`${table.version} >= 1`),
    ...pgIntegerBounds('mail_read_state', table),
  ],
);

export const mailReadMessageTable = pgTable(
  'mail_read_message',
  {
    accountId: pgInteger('account_id')
      .notNull()
      .references(() => mailAccountTable.id, { onDelete: 'cascade' }),
    folder: text('folder', { enum: ['inbox', 'sent'] }).notNull(),
    uid: pgInteger('uid').notNull(),
    messageKey: text('message_key').notNull(),
    payload: text('payload').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.folder, table.uid] }),
    uniqueIndex('mail_read_message_key').on(table.accountId, table.folder, table.messageKey),
    check('mail_read_message_folder', sql`${table.folder} IN ('inbox', 'sent')`),
    check(
      'mail_read_message_uid',
      sql`${table.uid} BETWEEN 1 AND 4294967295 AND ${table.uid} = CAST(${table.uid} AS BIGINT)`,
    ),
    ...pgIntegerBounds('mail_read_message', table),
  ],
);
