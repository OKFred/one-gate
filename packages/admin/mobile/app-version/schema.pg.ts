import { pgTable, text, boolean, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  pgAuditColumns,
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
} from '@hodor/core/db/postgresql/columns';

export const mobileAppVersionTable = pgTable(
  'admin_mobile_app_version',
  {
    id: pgIdentity(),
    appId: pgInteger('app_id').notNull(),
    versionName: text('version_name').notNull(),
    versionCode: pgInteger('version_code').notNull(),
    apkUrl: text('apk_url').notNull(),
    releaseNotes: text('release_notes'),
    isForced: boolean('is_forced').notNull(),
    isEnabled: boolean('is_enabled').notNull(),
    remark: text('remark'),
    ...pgAuditColumns(),
  },
  (table) => [
    uniqueIndex('admin_mobile_app_version_app_id_version_code_unique').on(
      table.appId,
      table.versionCode,
    ),
    ...pgIntegerBounds('admin_mobile_app_version', table),
  ],
);

export default mobileAppVersionTable;
