import { pgTable, text, index } from "drizzle-orm/pg-core";
import {
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";

export const voiceSessionLogTable = pgTable(
  "admin_voice_session_log",
  {
    id: pgIdentity(),
    meetingId: text("meeting_id").notNull(),
    meetingTitle: text("meeting_title"),
    status: text("status").notNull(),
    taskId: text("task_id").notNull(),
    creatorId: pgInteger("creator_id").notNull(),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
    updateTimeUtc: pgInteger("update_time_utc"),
    endTimeUtc: pgInteger("end_time_utc"),
  },
  (table) => [
    index("idx_voice_meeting_id").on(table.meetingId),
    index("idx_voice_creator_status").on(table.creatorId, table.status),
    ...pgIntegerBounds("admin_voice_session_log", table),
  ]
);
