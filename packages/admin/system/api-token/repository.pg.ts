import { postgresLists } from '@hodor/core/db/lists';
import { withPostgresTransaction } from '@hodor/core/db/postgresql/runtime';

import { apiTokenTable } from './schema.pg';
import { type ApiTokenPOLike } from './model';
import { getTableColumns, eq, like, and, type InferInsertModel } from 'drizzle-orm';
import hasValue from '@hodor/core/utils/hasValue';

/**
 * 构建 API 令牌列表查询条件
 * @param condition 查询条件
 * @returns Drizzle SQL 条件
 */
export function buildWhereCondition(condition?: { keyword?: string; status?: string }) {
  const { keyword, status } = condition ?? {};
  return and(
    hasValue(keyword) ? like(apiTokenTable.name, `%${keyword}%`) : undefined,
    hasValue(status) ? eq(apiTokenTable.status, status) : undefined,
  );
}

const columns = getTableColumns(apiTokenTable);
const publicColumns = {
  id: apiTokenTable.id,
  name: apiTokenTable.name,
  tokenPrefix: apiTokenTable.tokenPrefix,
  permissions: apiTokenTable.permissions,
  ipWhitelist: apiTokenTable.ipWhitelist,
  startTimeUtc: apiTokenTable.startTimeUtc,
  expireTimeUtc: apiTokenTable.expireTimeUtc,
  lastUsedTimeUtc: apiTokenTable.lastUsedTimeUtc,
  status: apiTokenTable.status,
  remark: apiTokenTable.remark,
  creatorId: apiTokenTable.creatorId,
  updaterId: apiTokenTable.updaterId,
  createTimeUtc: apiTokenTable.createTimeUtc,
  updateTimeUtc: apiTokenTable.updateTimeUtc,
};
const lists = postgresLists(
  apiTokenTable,
  buildWhereCondition,
  columns,
  publicColumns,
  publicColumns,
);

export class ApiTokenRepository {
  readonly findPage = lists.findPage;
  async findById(id: number) {
    return withPostgresTransaction(async (db) => {
      const rows = await db
        .select(publicColumns)
        .from(apiTokenTable)
        .where(eq(apiTokenTable.id, id))
        .limit(1);
      return rows[0] || null;
    });
  }

  /**
   * 通过令牌哈希查找完整记录（鉴权用）
   * @param tokenHash SHA-256 哈希值
   * @returns 完整令牌记录或 null
   */
  async findByTokenHash(tokenHash: string): Promise<ApiTokenPOLike | null> {
    return withPostgresTransaction(async (db) => {
      const rows = await db
        .select()
        .from(apiTokenTable)
        .where(eq(apiTokenTable.tokenHash, tokenHash))
        .limit(1);
      return rows[0] || null;
    });
  }

  /**
   * 插入新令牌
   * @param data 令牌数据
   * @returns 新记录 ID
   */
  async onInsert(
    data: Omit<InferInsertModel<typeof apiTokenTable>, 'id' | 'createTimeUtc' | 'updateTimeUtc'>,
  ): Promise<number> {
    return withPostgresTransaction(
      async (db) => {
        const res = await db
          .insert(apiTokenTable)
          .values({
            ...data,
            createTimeUtc: Date.now(),
          })
          .returning({ id: apiTokenTable.id });
        return res[0].id;
      },
      { write: true },
    );
  }

  /**
   * 更新令牌
   * @param id 令牌 ID
   * @param data 更新数据
   * @returns 更新的记录 ID
   */
  async onUpdate(
    id: number,
    data: Partial<
      Omit<
        InferInsertModel<typeof apiTokenTable>,
        'id' | 'createTimeUtc' | 'updateTimeUtc' | 'tokenHash' | 'tokenPrefix'
      >
    >,
  ): Promise<number> {
    return withPostgresTransaction(
      async (db) => {
        const res = await db
          .update(apiTokenTable)
          .set({
            ...data,
            updateTimeUtc: Date.now(),
          })
          .where(eq(apiTokenTable.id, id))
          .returning({ id: apiTokenTable.id });
        return res[0].id;
      },
      { write: true },
    );
  }

  /**
   * 删除令牌
   * @param id 令牌 ID
   * @returns 删除的记录 ID
   */
  async onDelete(id: number): Promise<number> {
    return withPostgresTransaction(
      async (db) => {
        const res = await db
          .delete(apiTokenTable)
          .where(eq(apiTokenTable.id, id))
          .returning({ id: apiTokenTable.id });
        return res[0].id;
      },
      { write: true },
    );
  }

  /**
   * 更新令牌最后使用时间（异步，鉴权成功后调用）
   * @param id 令牌 ID
   */
  async updateLastUsedTime(id: number): Promise<void> {
    return withPostgresTransaction(
      async (db) => {
        await db
          .update(apiTokenTable)
          .set({ lastUsedTimeUtc: Date.now() })
          .where(eq(apiTokenTable.id, id));
      },
      { write: true },
    );
  }
}

export const apiTokenRepository = new ApiTokenRepository();
