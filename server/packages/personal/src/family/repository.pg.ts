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
import { familyMembersTable } from "./schema.pg.js";
import { type FamilyMemberPOLike } from "./model.js";
import { eq, like, or, and, count, desc, asc, type SQL } from "drizzle-orm";
import { pgTimestampUtcSql as getCurrentTimestampUtcSql } from "@hodor/core/db/postgresql/columns";
export const familyRepository = {
  async findPage(params: {
    keyword?: string;
    relationType?: string;
    creatorId: number;
    pageNo?: number;
    pageSize?: number;
  }) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const {
          keyword,
          relationType,
          creatorId,
          pageNo = 1,
          pageSize = 10,
        } = params;
        const conditions: SQL[] = [
          eq(familyMembersTable.creatorId, ownerId(creatorId)),
        ];
        if (relationType)
          conditions.push(eq(familyMembersTable.relationType, relationType));
        if (keyword) {
          const pattern = `%${keyword}%`;
          conditions.push(
            or(
              like(familyMembersTable.realName, pattern),
              like(familyMembersTable.phone, pattern)
            )!
          );
        }
        const whereClause =
          conditions.length > 0 ? and(...conditions) : undefined;
        const [totalRow] = await db
          .select({ total: count() })
          .from(familyMembersTable)
          .where(whereClause);
        const total = totalRow?.total || 0;
        const list = await db
          .select()
          .from(familyMembersTable)
          .where(whereClause)
          .orderBy(desc(familyMembersTable.isSelf), asc(familyMembersTable.id))
          .offset((pageNo - 1) * pageSize)
          .limit(pageSize);
        return { total, list };
      },
      { write: false }
    );
  },
  async insert(
    data: Omit<FamilyMemberPOLike, "id" | "createTimeUtc" | "updateTimeUtc">
  ) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        ownerId(data.creatorId);
        const [res] = await db
          .insert(familyMembersTable)
          .values({ ...data, createTimeUtc: getCurrentTimestampUtcSql() })
          .returning({ id: familyMembersTable.id });
        return res;
      },
      { write: true }
    );
  },
  async update(
    creatorId: number,
    id: number,
    data: Partial<
      Omit<
        FamilyMemberPOLike,
        "id" | "createTimeUtc" | "updateTimeUtc" | "creatorId" | "creatorName"
      >
    >
  ) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const rows = await db
          .update(familyMembersTable)
          .set({ ...data, updateTimeUtc: getCurrentTimestampUtcSql() })
          .where(
            and(
              eq(familyMembersTable.creatorId, ownerId(creatorId)),
              eq(familyMembersTable.id, id)
            )
          )
          .returning({ id: familyMembersTable.id });
        return rows.length > 0;
      },
      { write: true }
    );
  },
  async delete(creatorId: number, id: number) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const rows = await db
          .delete(familyMembersTable)
          .where(
            and(
              eq(familyMembersTable.creatorId, ownerId(creatorId)),
              eq(familyMembersTable.id, id)
            )
          )
          .returning({ id: familyMembersTable.id });
        return rows.length > 0;
      },
      { write: true }
    );
  },
};
