import type { InferSelectModel } from "drizzle-orm";
import { pgTable, text } from "drizzle-orm/pg-core";
import {
  pgAuditColumns,
  pgIdentity,
  pgIntegerBounds,
} from "@hodor/core/db/postgresql/columns";
import type { apiDocsTable as SqliteApiDocsTable } from "./model";

export const apiDocsTable = pgTable(
  "maintenance_api_docs",
  {
    id: pgIdentity(),
    name: text("name").notNull(),
    version: text("version"),
    description: text("description"),
    docType: text("doc_type")
      .$type<InferSelectModel<typeof SqliteApiDocsTable>["docType"]>()
      .notNull(),
    content: text("content").notNull(),
    ...pgAuditColumns(),
  },
  (table) => [...pgIntegerBounds("maintenance_api_docs", table)]
);

export default apiDocsTable;
