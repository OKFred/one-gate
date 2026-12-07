import {
  BusinessError,
  BusinessErrorCode,
} from "@hodor/core/middleware/errorHandler/businessError";
function ownerId(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
  return value;
}
import {
  getPostgresDb,
  withPostgresTransaction,
} from "@hodor/core/db/postgresql/runtime";
import { socialContactsTable, socialRelationsTable } from "./schema.pg.js";
import {
  type SocialContactPOLike,
  type SocialRelationPOLike,
} from "./model.js";
import {
  eq,
  like,
  or,
  and,
  count,
  desc,
  asc,
  sql,
  type SQL,
} from "drizzle-orm";
import { pgTimestampUtcSql as getCurrentTimestampUtcSql } from "@hodor/core/db/postgresql/columns";
function ownedContact(id: SQL | number, creatorId: number): SQL {
  return sql`EXISTS (SELECT 1 FROM ${socialContactsTable} AS owned_contact WHERE owned_contact.id = ${id} AND owned_contact.creator_id = ${ownerId(creatorId)})`;
}
export const socialRepository = {
  // Contacts
  async findContactPage(params: {
    keyword?: string;
    relationCircle?: string;
    creatorId: number;
    pageNo?: number;
    pageSize?: number;
  }) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const {
          keyword,
          relationCircle,
          creatorId,
          pageNo = 1,
          pageSize = 10,
        } = params;
        const conditions: SQL[] = [
          eq(socialContactsTable.creatorId, ownerId(creatorId)),
        ];
        if (relationCircle)
          conditions.push(
            eq(socialContactsTable.relationCircle, relationCircle)
          );
        if (keyword) {
          const pattern = `%${keyword}%`;
          conditions.push(
            or(
              like(socialContactsTable.realName, pattern),
              like(socialContactsTable.company, pattern),
              like(socialContactsTable.position, pattern),
              like(socialContactsTable.phone, pattern)
            )!
          );
        }
        const whereClause =
          conditions.length > 0 ? and(...conditions) : undefined;
        const [totalRow] = await db
          .select({ total: count() })
          .from(socialContactsTable)
          .where(whereClause);
        const total = totalRow?.total || 0;
        const list = await db
          .select()
          .from(socialContactsTable)
          .where(whereClause)
          .orderBy(
            desc(socialContactsTable.intimacyLevel),
            asc(socialContactsTable.id)
          )
          .offset((pageNo - 1) * pageSize)
          .limit(pageSize);
        return { total, list };
      },
      { write: false }
    );
  },
  async insertContact(
    data: Omit<SocialContactPOLike, "id" | "createTimeUtc" | "updateTimeUtc">
  ) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        ownerId(data.creatorId);
        const [res] = await db
          .insert(socialContactsTable)
          .values({ ...data, createTimeUtc: getCurrentTimestampUtcSql() })
          .returning({ id: socialContactsTable.id });
        return res;
      },
      { write: true }
    );
  },
  async updateContact(
    creatorId: number,
    id: number,
    data: Partial<
      Omit<
        SocialContactPOLike,
        "id" | "createTimeUtc" | "updateTimeUtc" | "creatorId" | "creatorName"
      >
    >
  ) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const rows = await db
          .update(socialContactsTable)
          .set({ ...data, updateTimeUtc: getCurrentTimestampUtcSql() })
          .where(
            and(
              eq(socialContactsTable.creatorId, ownerId(creatorId)),
              eq(socialContactsTable.id, id)
            )
          )
          .returning({ id: socialContactsTable.id });
        return rows.length > 0;
      },
      { write: true }
    );
  },
  async deleteContact(creatorId: number, id: number) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const edges = db
          .delete(socialRelationsTable)
          .where(
            and(
              eq(socialRelationsTable.creatorId, ownerId(creatorId)),
              or(
                eq(socialRelationsTable.sourceContactId, id),
                eq(socialRelationsTable.targetContactId, id)
              ),
              ownedContact(id, creatorId)
            )
          );
        const contact = db
          .delete(socialContactsTable)
          .where(
            and(
              eq(socialContactsTable.creatorId, ownerId(creatorId)),
              eq(socialContactsTable.id, id)
            )
          )
          .returning({ id: socialContactsTable.id });
        await edges;
        const removed = await contact;
        return removed.length > 0;
      },
      { write: true }
    );
  },
  // Relations Topology
  async getGraphData(creatorId: number) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const contacts = await db
          .select()
          .from(socialContactsTable)
          .where(eq(socialContactsTable.creatorId, ownerId(creatorId)));
        const relations = await db
          .select()
          .from(socialRelationsTable)
          .where(
            and(
              eq(socialRelationsTable.creatorId, ownerId(creatorId)),
              ownedContact(
                socialRelationsTable.sourceContactId.getSQL(),
                creatorId
              ),
              ownedContact(
                socialRelationsTable.targetContactId.getSQL(),
                creatorId
              )
            )
          );
        return { contacts, relations };
      },
      { write: false }
    );
  },
  async insertRelation(
    data: Omit<SocialRelationPOLike, "id" | "createTimeUtc" | "updateTimeUtc">
  ) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        ownerId(data.creatorId);
        const [res] = await db
          .insert(socialRelationsTable)
          .select(
            db
              .select({
                id: sql<number>`nextval(pg_get_serial_sequence('personal_social_relations','id'))`.as(
                  "id"
                ),
                sourceContactId: sql<number>`${data.sourceContactId}`.as(
                  "source_contact_id"
                ),
                targetContactId: sql<number>`${data.targetContactId}`.as(
                  "target_contact_id"
                ),
                relationType: sql<string>`${data.relationType}`.as(
                  "relation_type"
                ),
                relationLabel: sql<string>`${data.relationLabel}`.as(
                  "relation_label"
                ),
                intimacyScore: sql<number | null>`${data.intimacyScore}`.as(
                  "intimacy_score"
                ),
                creatorId: sql<number>`${ownerId(data.creatorId)}`.as(
                  "creator_id"
                ),
                creatorName: sql<string | null>`${data.creatorName}`.as(
                  "creator_name"
                ),
                updaterId: sql<number | null>`${data.updaterId}`.as(
                  "updater_id"
                ),
                updaterName: sql<string | null>`${data.updaterName}`.as(
                  "updater_name"
                ),
                createTimeUtc:
                  getCurrentTimestampUtcSql().as("create_time_utc"),
                updateTimeUtc: sql<null>`NULL`.as("update_time_utc"),
              })
              .from(socialContactsTable)
              .where(
                and(
                  eq(socialContactsTable.id, data.sourceContactId),
                  eq(socialContactsTable.creatorId, ownerId(data.creatorId)),
                  ownedContact(data.targetContactId, data.creatorId)
                )
              )
          )
          .returning({ id: socialRelationsTable.id });
        return res ?? null;
      },
      { write: true }
    );
  },
};
