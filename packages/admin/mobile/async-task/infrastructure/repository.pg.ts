import { deviceScopeFilter } from '../../common/device-scope-filter.js';
import { postgresSafeInteger } from '@hodor/core/db/postgresql/sql';
import { postgresNowMilliseconds } from '@hodor/core/db/postgresql/sql';
import { getPostgresDb, withPostgresTransaction } from '@hodor/core/db/postgresql/runtime';
import { and, desc, eq, inArray, like, lt, sql } from 'drizzle-orm';

import { mobileAsyncTaskTable } from '../schema.pg.js';
import type { DeviceTaskCompletion } from '../domain/task.js';
import type {
  DeviceTaskCreateRecord,
  DeviceTaskListParams,
  DeviceTaskPage,
  DeviceTaskRecord,
  DeviceTaskRepository,
} from '../application/ports.js';

/** 基于 Drizzle 的设备任务持久化适配器。 */
export class DrizzleDeviceTaskRepository implements DeviceTaskRepository {
  /** 新增一项设备异步任务。 */
  async add(data: DeviceTaskCreateRecord): Promise<number | undefined> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        const [result] = await db
          .insert(mobileAsyncTaskTable)
          .values(data)
          .returning({ id: mobileAsyncTaskTable.id });
        return result?.id;
      },
      { write: true },
    );
  }

  /** 仅在任务仍为活动状态时写入终态结果。 */
  async completeByTaskId(
    taskId: string,
    clientId: string,
    data: DeviceTaskCompletion,
  ): Promise<boolean> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        const rows = await db
          .update(mobileAsyncTaskTable)
          .set({
            ...data,
            updateTimeUtc: postgresNowMilliseconds(),
          })
          .where(
            and(
              eq(mobileAsyncTaskTable.taskId, taskId),
              eq(mobileAsyncTaskTable.clientId, clientId),
              deviceScopeFilter(mobileAsyncTaskTable.clientId),
              inArray(mobileAsyncTaskTable.status, ['PENDING', 'RUNNING']),
            ),
          )
          .returning({ taskId: mobileAsyncTaskTable.taskId });
        return rows.length > 0;
      },
      { write: true },
    );
  }

  /** 按业务任务标识查询任务。 */
  async getByTaskId(taskId: string): Promise<DeviceTaskRecord | undefined> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const [result] = await db
        .select()
        .from(mobileAsyncTaskTable)
        .where(
          and(
            deviceScopeFilter(mobileAsyncTaskTable.clientId),
            eq(mobileAsyncTaskTable.taskId, taskId),
          ),
        );
      return result;
    }, {});
  }

  /** 分页查询设备异步任务。 */
  async list(params: DeviceTaskListParams): Promise<DeviceTaskPage> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const {
        pageNo,
        pageSize,
        clientId,
        keyword,
        status,
        priority,
        orderBy,
        descend: shouldDescend,
      } = params;
      const conditions = [];

      if (keyword) {
        conditions.push(like(mobileAsyncTaskTable.taskId, `%${keyword}%`));
      }
      const whereCondition = and(
        deviceScopeFilter(mobileAsyncTaskTable.clientId),
        conditions.length > 0 ? sql`(${conditions[0]})` : undefined,
        status ? eq(mobileAsyncTaskTable.status, status) : undefined,
        priority ? eq(mobileAsyncTaskTable.priority, priority) : undefined,
        clientId ? eq(mobileAsyncTaskTable.clientId, clientId) : undefined,
      );

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)`.mapWith(postgresSafeInteger) })
        .from(mobileAsyncTaskTable)
        .where(whereCondition);

      let query = db.select().from(mobileAsyncTaskTable).where(whereCondition).$dynamic();

      if (orderBy) {
        if (orderBy === 'priority') {
          const priorityRank = sql<number>`CASE ${mobileAsyncTaskTable.priority} WHEN 'HIGH' THEN 3 WHEN 'NORMAL' THEN 2 ELSE 1 END`;
          query = query.orderBy(shouldDescend ? desc(priorityRank) : priorityRank);
        } else {
          query = query.orderBy(
            shouldDescend ? desc(mobileAsyncTaskTable[orderBy]) : mobileAsyncTaskTable[orderBy],
          );
        }
      } else {
        query = query.orderBy(desc(mobileAsyncTaskTable.createTimeUtc));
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

  /** 写入旧手机客户端的兼容终态结果。 */
  async updateLegacyResult(
    taskId: string,
    data: {
      status: 'SUCCESS' | 'FAILURE';
      resultMessage: string | null;
      updaterId: number;
    },
  ): Promise<void> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        await db
          .update(mobileAsyncTaskTable)
          .set({
            ...data,
            updateTimeUtc: postgresNowMilliseconds(),
          })
          .where(
            and(
              deviceScopeFilter(mobileAsyncTaskTable.clientId),
              eq(mobileAsyncTaskTable.taskId, taskId),
            ),
          );
      },
      { write: true },
    );
  }

  /** 将服务端等待过期的待执行/执行中任务置为超时。 */
  async timeoutPendingTasks(deadlineCutoff: number, finishedAtUtc: number): Promise<number> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        const result = await db
          .update(mobileAsyncTaskTable)
          .set({
            status: 'TIMEOUT',
            resultCode: 'SERVER_TIMEOUT',
            resultMessage: '服务端等待设备结果超时',
            finishedAtUtc,
            updaterId: 0,
            updateTimeUtc: finishedAtUtc,
          })
          .where(
            and(
              deviceScopeFilter(mobileAsyncTaskTable.clientId),
              inArray(mobileAsyncTaskTable.status, ['PENDING', 'RUNNING']),
              lt(mobileAsyncTaskTable.expiresAtUtc, deadlineCutoff),
            ),
          );
        return result.rowCount ?? 0;
      },
      { write: true },
    );
  }
}

export const postgresDrizzleDeviceTaskRepository = new DrizzleDeviceTaskRepository();
