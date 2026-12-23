import { deviceScopeFilter } from '../common/device-scope-filter.js';
import { postgresSafeInteger } from '@hodor/core/db/postgresql/sql';
import { postgresNowMilliseconds } from '@hodor/core/db/postgresql/sql';
import { getPostgresDb, withPostgresTransaction } from '@hodor/core/db/postgresql/runtime';
import { eq, and, desc, sql } from 'drizzle-orm';

import { mobileDeviceAppTable } from './schema.pg';
import {
  type MobileDeviceAppAddVOLike,
  type MobileDeviceAppUpdateVOLike,
  type MobileDeviceAppPOLike,
} from './model';
import { mobileAppTable } from '../app/schema.pg';

export class MobileDeviceAppRepository {
  async add(data: MobileDeviceAppAddVOLike & { creatorId: number }): Promise<number> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        const [result] = await db
          .insert(mobileDeviceAppTable)
          .values(data)
          .returning({ id: mobileDeviceAppTable.id });
        return result.id;
      },
      { write: true },
    );
  }

  async update(data: MobileDeviceAppUpdateVOLike & { updaterId: number }): Promise<void> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        await db
          .update(mobileDeviceAppTable)
          .set({
            ...data,
            updateTimeUtc: postgresNowMilliseconds(),
          })
          .where(
            and(
              deviceScopeFilter(mobileDeviceAppTable.clientId),
              eq(mobileDeviceAppTable.id, data.id),
            ),
          );
      },
      { write: true },
    );
  }

  async upsert(
    data: MobileDeviceAppAddVOLike & { creatorId: number; updaterId: number },
  ): Promise<void> {
    return withPostgresTransaction(
      async () => {
        const existing = await this.getByClientIdAndAppId(data.clientId, data.appId);
        if (existing) {
          await this.update({
            id: existing.id,
            installedVersionCode: data.installedVersionCode,
            installedVersionName: data.installedVersionName,
            installStatus: data.installStatus,
            lastSyncTimeUtc: data.lastSyncTimeUtc,
            updaterId: data.updaterId,
          });
        } else {
          await this.add(data);
        }
      },
      { write: true },
    );
  }

  async delete(id: number): Promise<void> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        await db
          .delete(mobileDeviceAppTable)
          .where(
            and(deviceScopeFilter(mobileDeviceAppTable.clientId), eq(mobileDeviceAppTable.id, id)),
          );
      },
      { write: true },
    );
  }

  async getById(id: number): Promise<MobileDeviceAppPOLike | undefined> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const [result] = await db
        .select()
        .from(mobileDeviceAppTable)
        .where(
          and(deviceScopeFilter(mobileDeviceAppTable.clientId), eq(mobileDeviceAppTable.id, id)),
        );
      return result;
    }, {});
  }

  async getByClientIdAndAppId(
    clientId: string,
    appId: number,
  ): Promise<MobileDeviceAppPOLike | undefined> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const [result] = await db
        .select()
        .from(mobileDeviceAppTable)
        .where(
          and(eq(mobileDeviceAppTable.clientId, clientId), eq(mobileDeviceAppTable.appId, appId)),
        );
      return result;
    }, {});
  }

  async list(params: {
    pageNo: number;
    pageSize: number;
    clientId?: string;
    appId?: number;
    installStatus?: 'INSTALLED' | 'INSTALLING' | 'FAILED' | 'UNINSTALLED';
    orderBy?: keyof MobileDeviceAppPOLike;
    descend?: boolean;
  }) {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const { pageNo, pageSize, clientId, appId, installStatus, orderBy, descend } = params;
      const whereCondition = and(
        deviceScopeFilter(mobileDeviceAppTable.clientId),
        clientId ? eq(mobileDeviceAppTable.clientId, clientId) : undefined,
        appId ? eq(mobileDeviceAppTable.appId, appId) : undefined,
        installStatus ? eq(mobileDeviceAppTable.installStatus, installStatus) : undefined,
      );

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)`.mapWith(postgresSafeInteger) })
        .from(mobileDeviceAppTable)
        .where(whereCondition);

      let query = db
        .select({
          mobileDeviceApp: mobileDeviceAppTable,
          mobileApp: mobileAppTable,
        })
        .from(mobileDeviceAppTable)
        .leftJoin(mobileAppTable, eq(mobileDeviceAppTable.appId, mobileAppTable.id))
        .where(whereCondition)
        .$dynamic();

      if (orderBy) {
        query = query.orderBy(
          descend ? desc(mobileDeviceAppTable[orderBy]) : mobileDeviceAppTable[orderBy],
        );
      } else {
        query = query.orderBy(desc(mobileDeviceAppTable.createTimeUtc));
      }

      const list = await query.limit(pageSize).offset((pageNo - 1) * pageSize);
      const mappedList = list.map((row) => ({
        ...row.mobileDeviceApp,
        appName: row.mobileApp?.name ?? '',
        appIconUrl: row.mobileApp?.iconUrl ?? null,
        appPackageName: row.mobileApp?.packageName ?? '',
      }));

      return {
        list: mappedList,
        total: count,
        totalPage: Math.ceil(count / pageSize),
        currentPage: pageNo,
        pageNo,
        pageSize,
      };
    }, {});
  }
}

export const mobileDeviceAppRepo = new MobileDeviceAppRepository();

export const postgresMobileDeviceAppRepository = new MobileDeviceAppRepository();
