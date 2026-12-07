import type { InferSelectModel } from "drizzle-orm";
import { pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import {
  pgAuditColumns,
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
} from "@hodor/core/db/postgresql/columns";
import type { mobileDeviceAppTable as SqliteMobileDeviceAppTable } from "./model";

export const mobileDeviceAppTable = pgTable(
  "admin_mobile_device_app",
  {
    id: pgIdentity(),
    clientId: text("client_id").notNull(),
    appId: pgInteger("app_id").notNull(),
    installedVersionCode: pgInteger("installed_version_code").notNull(),
    installedVersionName: text("installed_version_name").notNull(),
    installStatus: text("install_status")
      .$type<
        InferSelectModel<typeof SqliteMobileDeviceAppTable>["installStatus"]
      >()
      .notNull(),
    lastSyncTimeUtc: pgInteger("last_sync_time_utc").notNull(),
    remark: text("remark"),
    ...pgAuditColumns(),
  },
  (table) => [
    uniqueIndex("admin_mobile_device_app_unique").on(
      table.clientId,
      table.appId
    ),
    ...pgIntegerBounds("admin_mobile_device_app", table),
  ]
);

export default mobileDeviceAppTable;
