import { pgTable, text, doublePrecision } from "drizzle-orm/pg-core";
import {
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";

export const medicalRecordsTable = pgTable(
  "personal_medical_records",
  {
    id: pgIdentity(),
    category: text("category").notNull(),
    title: text("title").notNull(),
    hospitalName: text("hospital_name"),
    doctorName: text("doctor_name"),
    visitDateUtc: pgInteger("visit_date_utc").notNull(),
    diagnosis: text("diagnosis"),
    prescription: text("prescription"),
    reportUrl: text("report_url"),
    cost: doublePrecision("cost"),
    remark: text("remark"),
    creatorId: pgInteger("creator_id").notNull(),
    creatorName: text("creator_name"),
    updaterId: pgInteger("updater_id"),
    updaterName: text("updater_name"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [...pgIntegerBounds("personal_medical_records", table)]
);
