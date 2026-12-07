import { postgresSafeInteger } from "@hodor/core/db/postgresql/sql";
import { postgresNowMilliseconds } from "@hodor/core/db/postgresql/sql";
import {
  getPostgresDb,
  withPostgresTransaction,
} from "@hodor/core/db/postgresql/runtime";
import { eq, like, and, desc, sql } from "drizzle-orm";

import { mobileAppTable } from "./schema.pg";
import {
  type MobileAppAddVOLike,
  type MobileAppUpdateVOLike,
  type MobileAppPOLike,
} from "./model";

export class MobileAppRepository {
  async add(data: MobileAppAddVOLike & { creatorId: number }): Promise<number> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        const [result] = await db
          .insert(mobileAppTable)
          .values(data)
          .returning({ id: mobileAppTable.id });
        return result.id;
      },
      { write: true }
    );
  }

  async update(
    data: MobileAppUpdateVOLike & { updaterId: number }
  ): Promise<void> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        await db
          .update(mobileAppTable)
          .set({
            ...data,
            updateTimeUtc: postgresNowMilliseconds(),
          })
          .where(eq(mobileAppTable.id, data.id));
      },
      { write: true }
    );
  }

  async delete(id: number): Promise<void> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        await db.delete(mobileAppTable).where(eq(mobileAppTable.id, id));
      },
      { write: true }
    );
  }

  async getById(id: number): Promise<MobileAppPOLike | undefined> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const [result] = await db
        .select()
        .from(mobileAppTable)
        .where(eq(mobileAppTable.id, id));
      return result;
    }, {});
  }

  async getByPackageName(
    packageName: string
  ): Promise<MobileAppPOLike | undefined> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const [result] = await db
        .select()
        .from(mobileAppTable)
        .where(eq(mobileAppTable.packageName, packageName));
      return result;
    }, {});
  }

  async list(params: {
    pageNo: number;
    pageSize: number;
    keyword?: string;
    isEnabled?: boolean;
    orderBy?: keyof MobileAppPOLike;
    descend?: boolean;
  }) {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const { pageNo, pageSize, keyword, isEnabled, orderBy, descend } = params;
      const conditions = [];

      if (keyword) {
        conditions.push(
          like(mobileAppTable.packageName, `%${keyword}%`),
          like(mobileAppTable.name, `%${keyword}%`)
        );
      }
      const whereCondition = and(
        conditions.length > 0
          ? sql`(${conditions[0]} OR ${conditions[1]})`
          : undefined,
        isEnabled !== undefined
          ? eq(mobileAppTable.isEnabled, isEnabled)
          : undefined
      );

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)`.mapWith(postgresSafeInteger) })
        .from(mobileAppTable)
        .where(whereCondition);

      let query = db
        .select()
        .from(mobileAppTable)
        .where(whereCondition)
        .$dynamic();

      if (orderBy) {
        query = query.orderBy(
          descend ? desc(mobileAppTable[orderBy]) : mobileAppTable[orderBy]
        );
      } else {
        query = query.orderBy(desc(mobileAppTable.createTimeUtc));
      }

      const list = await query.limit(pageSize).offset((pageNo - 1) * pageSize);

      return {
        list,
        total: count,
        totalPage: Math.ceil(count / pageSize),
        currentPage: pageNo,
        pageNo,
        pageSize,
      };
    }, {});
  }
}

export const mobileAppRepo = new MobileAppRepository();

export const postgresMobileAppRepository = new MobileAppRepository();
