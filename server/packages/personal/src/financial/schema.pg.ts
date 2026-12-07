import { pgTable, text, boolean, doublePrecision } from "drizzle-orm/pg-core";
import {
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";

export const incomeRecordsTable = pgTable(
  "personal_income_records",
  {
    id: pgIdentity(),
    sourceCategory: text("source_category").notNull(),
    amount: doublePrecision("amount").notNull(),
    incomeDateUtc: pgInteger("income_date_utc").notNull(),
    payer: text("payer"),
    remark: text("remark"),
    dataTaskId: pgInteger("data_task_id"),
    creatorId: pgInteger("creator_id").notNull(),
    creatorName: text("creator_name"),
    updaterId: pgInteger("updater_id"),
    updaterName: text("updater_name"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [...pgIntegerBounds("personal_income_records", table)]
);

export const expenseRecordsTable = pgTable(
  "personal_expense_records",
  {
    id: pgIdentity(),
    expenseCategory: text("expense_category").notNull(),
    amount: doublePrecision("amount").notNull(),
    expenseDateUtc: pgInteger("expense_date_utc").notNull(),
    payee: text("payee"),
    paymentMethod: text("payment_method"),
    remark: text("remark"),
    dataTaskId: pgInteger("data_task_id"),
    creatorId: pgInteger("creator_id").notNull(),
    creatorName: text("creator_name"),
    updaterId: pgInteger("updater_id"),
    updaterName: text("updater_name"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [...pgIntegerBounds("personal_expense_records", table)]
);

export const financialDataSourcesTable = pgTable(
  "personal_financial_data_sources",
  {
    id: pgIdentity(),
    sourceName: text("source_name").notNull(),
    sourceType: text("source_type").notNull(),
    apiTaskId: pgInteger("api_task_id"),
    schemaFormCode: text("schema_form_code"),
    fieldMappingJson: text("field_mapping_json").notNull(),
    syncCron: text("sync_cron"),
    isEnabled: boolean("is_enabled").notNull(),
    lastSyncTimeUtc: pgInteger("last_sync_time_utc"),
    creatorId: pgInteger("creator_id").notNull(),
    creatorName: text("creator_name"),
    updaterId: pgInteger("updater_id"),
    updaterName: text("updater_name"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [...pgIntegerBounds("personal_financial_data_sources", table)]
);
