import { postgresSafeInteger } from "@hodor/core/db/postgresql/sql";
import { postgresNowMilliseconds } from "@hodor/core/db/postgresql/sql";
import {
  getPostgresDb,
  withPostgresTransaction,
} from "@hodor/core/db/postgresql/runtime";
import { eq, like, and, desc, sql } from "drizzle-orm";

import { mobileAppVersionTable } from "./schema.pg";
import {
  type MobileAppVersionAddVOLike,
  type MobileAppVersionUpdateVOLike,
  type MobileAppVersionPOLike,
} from "./model";

export class MobileAppVersionRepository {
  async add(
    data: MobileAppVersionAddVOLike & { creatorId: number }
  ): Promise<number> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        const [result] = await db
          .insert(mobileAppVersionTable)
          .values(data)
          .returning({ id: mobileAppVersionTable.id });
        return result.id;
      },
      { write: true }
    );
  }

  async update(
    data: MobileAppVersionUpdateVOLike & { updaterId: number }
  ): Promise<void> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        await db
          .update(mobileAppVersionTable)
          .set({
            ...data,
            updateTimeUtc: postgresNowMilliseconds(),
          })
          .where(eq(mobileAppVersionTable.id, data.id));
      },
      { write: true }
    );
  }

  async delete(id: number): Promise<void> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        await db
          .delete(mobileAppVersionTable)
          .where(eq(mobileAppVersionTable.id, id));
      },
      { write: true }
    );
  }

  async getById(id: number): Promise<MobileAppVersionPOLike | undefined> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const [result] = await db
        .select()
        .from(mobileAppVersionTable)
        .where(eq(mobileAppVersionTable.id, id));
      return result;
    }, {});
  }

  async getByAppIdAndVersionCode(
    appId: number,
    versionCode: number
  ): Promise<MobileAppVersionPOLike | undefined> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const [result] = await db
        .select()
        .from(mobileAppVersionTable)
        .where(
          and(
            eq(mobileAppVersionTable.appId, appId),
            eq(mobileAppVersionTable.versionCode, versionCode)
          )
        );
      return result;
    }, {});
  }

  async list(params: {
    pageNo: number;
    pageSize: number;
    appId?: number;
    keyword?: string;
    isEnabled?: boolean;
    orderBy?: keyof MobileAppVersionPOLike;
    descend?: boolean;
  }) {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const { pageNo, pageSize, appId, keyword, isEnabled, orderBy, descend } =
        params;
      const conditions = [];

      if (keyword) {
        conditions.push(
          like(mobileAppVersionTable.versionName, `%${keyword}%`)
        );
      }
      const whereCondition = and(
        conditions.length > 0 ? sql`(${conditions[0]})` : undefined,
        isEnabled !== undefined
          ? eq(mobileAppVersionTable.isEnabled, isEnabled)
          : undefined,
        appId !== undefined ? eq(mobileAppVersionTable.appId, appId) : undefined
      );

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)`.mapWith(postgresSafeInteger) })
        .from(mobileAppVersionTable)
        .where(whereCondition);

      let query = db
        .select()
        .from(mobileAppVersionTable)
        .where(whereCondition)
        .$dynamic();

      if (orderBy) {
        query = query.orderBy(
          descend
            ? desc(mobileAppVersionTable[orderBy])
            : mobileAppVersionTable[orderBy]
        );
      } else {
        query = query.orderBy(desc(mobileAppVersionTable.versionCode));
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

export const mobileAppVersionRepo = new MobileAppVersionRepository();

export const postgresMobileAppVersionRepository =
  new MobileAppVersionRepository();
