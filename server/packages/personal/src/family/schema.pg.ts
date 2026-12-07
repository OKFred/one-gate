import { pgTable, text, boolean } from "drizzle-orm/pg-core";
import {
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";

export const familyMembersTable = pgTable(
  "personal_family_members",
  {
    id: pgIdentity(),
    isSelf: boolean("is_self").notNull(),
    relationType: text("relation_type").notNull(),
    realName: text("real_name").notNull(),
    gender: text("gender"),
    avatar: text("avatar"),
    birthDateUtc: pgInteger("birth_date_utc"),
    phone: text("phone"),
    isEmergencyContact: boolean("is_emergency_contact").notNull(),
    healthNote: text("health_note"),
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
  (table) => [...pgIntegerBounds("personal_family_members", table)]
);
