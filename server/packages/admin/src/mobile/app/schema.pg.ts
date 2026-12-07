import { pgTable, text, boolean } from "drizzle-orm/pg-core";
import {
  pgAuditColumns,
  pgIdentity,
  pgIntegerBounds,
} from "@hodor/core/db/postgresql/columns";

export const mobileAppTable = pgTable(
  "admin_mobile_app",
  {
    id: pgIdentity(),
    packageName: text("package_name").notNull().unique(),
    name: text("name").notNull(),
    iconUrl: text("icon_url"),
    description: text("description"),
    isEnabled: boolean("is_enabled").notNull(),
    remark: text("remark"),
    ...pgAuditColumns(),
  },
  (table) => [...pgIntegerBounds("admin_mobile_app", table)]
);

export default mobileAppTable;
