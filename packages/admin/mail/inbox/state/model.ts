import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { mailAccountTable } from '../../account/model';

export const mailReadStateTable = sqliteTable(
  'mail_read_state',
  {
    accountId: integer('account_id')
      .notNull()
      .references(() => mailAccountTable.id, { onDelete: 'cascade' }),
    folder: text('folder', { enum: ['inbox', 'sent'] }).notNull(),
    version: integer('version').notNull(),
    payload: text('payload').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.folder] }),
    check('mail_read_state_folder', sql`${table.folder} IN ('inbox', 'sent')`),
    check('mail_read_state_version', sql`${table.version} >= 1`),
  ],
);

export const mailReadMessageTable = sqliteTable(
  'mail_read_message',
  {
    accountId: integer('account_id')
      .notNull()
      .references(() => mailAccountTable.id, { onDelete: 'cascade' }),
    folder: text('folder', { enum: ['inbox', 'sent'] }).notNull(),
    uid: integer('uid').notNull(),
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
  ],
);
