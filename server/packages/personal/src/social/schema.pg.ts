import { pgTable, text } from "drizzle-orm/pg-core";
import {
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";

export const socialContactsTable = pgTable(
  "personal_social_contacts",
  {
    id: pgIdentity(),
    realName: text("real_name").notNull(),
    relationCircle: text("relation_circle").notNull(),
    company: text("company"),
    position: text("position"),
    phone: text("phone"),
    email: text("email"),
    avatar: text("avatar"),
    intimacyLevel: pgInteger("intimacy_level"),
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
  (table) => [...pgIntegerBounds("personal_social_contacts", table)]
);

export const socialRelationsTable = pgTable(
  "personal_social_relations",
  {
    id: pgIdentity(),
    sourceContactId: pgInteger("source_contact_id").notNull(),
    targetContactId: pgInteger("target_contact_id").notNull(),
    relationType: text("relation_type").notNull(),
    relationLabel: text("relation_label").notNull(),
    intimacyScore: pgInteger("intimacy_score"),
    creatorId: pgInteger("creator_id").notNull(),
    creatorName: text("creator_name"),
    updaterId: pgInteger("updater_id"),
    updaterName: text("updater_name"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
  },
  (table) => [...pgIntegerBounds("personal_social_relations", table)]
);
