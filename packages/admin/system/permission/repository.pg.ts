import { postgresLists } from '@hodor/core/db/lists';
import { withPostgresTransaction } from '@hodor/core/db/postgresql/runtime';

import { permissionTable } from './schema.pg';
import { type PermissionPOLike } from './model';
import { getTableColumns, eq, or, like, and, type InferInsertModel } from 'drizzle-orm';
import hasValue from '@hodor/core/utils/hasValue';

export function buildWhereCondition(condition?: {
  keyword?: string;
  isEnabled?: boolean;
  code?: string;
  name?: string;
  category?: string;
}) {
  const { keyword, isEnabled, code, name, category } = condition ?? {};
  return and(
    hasValue(keyword)
      ? or(like(permissionTable.name, `%${keyword}%`), like(permissionTable.code, `%${keyword}%`))
      : undefined,
    hasValue(code) ? eq(permissionTable.code, code) : undefined,
    hasValue(name) ? eq(permissionTable.name, name) : undefined,
    isEnabled !== undefined ? eq(permissionTable.isEnabled, isEnabled) : undefined,
    category !== undefined ? eq(permissionTable.category, category) : undefined,
  );
}

const columns = getTableColumns(permissionTable);
const lists = postgresLists(permissionTable, buildWhereCondition, columns, columns, {
  id: permissionTable.id,
  code: permissionTable.code,
  name: permissionTable.name,
  category: permissionTable.category,
  resource: permissionTable.resource,
  business: permissionTable.business,
  remark: permissionTable.remark,
  isEnabled: permissionTable.isEnabled,
});

export class PermissionRepository {
  readonly findPage = lists.findPage;
  readonly findAll = lists.findAll;
  async findById(id: number): Promise<PermissionPOLike | null> {
    return withPostgresTransaction(async (db) => {
      const rows = await db
        .select()
        .from(permissionTable)
        .where(eq(permissionTable.id, id))
        .limit(1);
      return rows[0] || null;
    });
  }

  async getAllPermissions(): Promise<PermissionPOLike[]> {
    return withPostgresTransaction(async (db) => {
      const rows = await db.select().from(permissionTable);
      return rows;
    });
  }

  async onInsert(
    data: Omit<InferInsertModel<typeof permissionTable>, 'id' | 'createTimeUtc' | 'updateTimeUtc'>,
  ): Promise<number> {
    return withPostgresTransaction(
      async (db) => {
        const res = await db
          .insert(permissionTable)
          .values({
            ...data,
            createTimeUtc: Date.now(),
          })
          .returning({ id: permissionTable.id });
        return res[0].id;
      },
      { write: true },
    );
  }

  async onUpdate(
    id: number,
    data: Partial<
      Omit<InferInsertModel<typeof permissionTable>, 'id' | 'createTimeUtc' | 'updateTimeUtc'>
    >,
  ): Promise<number> {
    return withPostgresTransaction(
      async (db) => {
        const res = await db
          .update(permissionTable)
          .set({
            ...data,
            updateTimeUtc: Date.now(),
          })
          .where(eq(permissionTable.id, id))
          .returning({ id: permissionTable.id });
        return res[0].id;
      },
      { write: true },
    );
  }

  async onDelete(id: number): Promise<number> {
    return withPostgresTransaction(
      async (db) => {
        const res = await db
          .delete(permissionTable)
          .where(eq(permissionTable.id, id))
          .returning({ id: permissionTable.id });
        return res[0].id;
      },
      { write: true },
    );
  }
}

export const permissionRepository = new PermissionRepository();
