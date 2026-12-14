import { postgresLists } from '@hodor/core/db/lists';
import { withPostgresTransaction } from '@hodor/core/db/postgresql/runtime';

import { menuTable } from './schema.pg';
import { type MenuPOLike } from './model';
import { getTableColumns, asc, count, eq, and, like, type InferInsertModel } from 'drizzle-orm';
import hasValue from '@hodor/core/utils/hasValue';

export function buildWhereCondition(condition?: {
  id?: number;
  keyword?: string;
  isEnabled?: boolean;
  business?: string | null;
}) {
  const { id, keyword, isEnabled, business } = condition ?? {};
  return and(
    hasValue(id) ? eq(menuTable.id, id) : undefined,
    hasValue(keyword) ? like(menuTable.name, `%${keyword}%`) : undefined,
    hasValue(business) ? eq(menuTable.business, business) : undefined,
    isEnabled !== undefined ? eq(menuTable.isEnabled, isEnabled) : undefined,
  );
}

const columns = getTableColumns(menuTable);
type MenuFilter = Omit<NonNullable<Parameters<typeof buildWhereCondition>[0]>, 'id'>;
const lists = postgresLists(
  menuTable,
  ({ keyword, business, isEnabled }: MenuFilter) =>
    buildWhereCondition({ keyword, business, isEnabled }),
  columns,
  columns,
  {
    id: menuTable.id,
    name: menuTable.name,
    icon: menuTable.icon,
    path: menuTable.path,
    parentId: menuTable.parentId,
    sort: menuTable.sort,
    business: menuTable.business,
    remark: menuTable.remark,
    isEnabled: menuTable.isEnabled,
  },
);

export class MenuRepository {
  readonly findPage = lists.findPage;
  readonly findAll = lists.findAll;
  async findById(id: number): Promise<MenuPOLike | null> {
    return withPostgresTransaction(async (db) => {
      const rows = await db.select().from(menuTable).where(eq(menuTable.id, id)).limit(1);
      return rows[0] || null;
    });
  }

  async getTreeMenus(showAll?: boolean): Promise<MenuPOLike[]> {
    return withPostgresTransaction(async (db) => {
      const where = showAll === true ? undefined : eq(menuTable.isEnabled, true);

      const rows = await db.select().from(menuTable).where(where).orderBy(asc(menuTable.sort));
      return rows;
    });
  }

  async getChildMenus(menuId: number): Promise<{ id: number }[]> {
    return withPostgresTransaction(async (db) => {
      const rows = await db
        .select({ id: menuTable.id })
        .from(menuTable)
        .where(eq(menuTable.parentId, menuId));
      return rows;
    });
  }

  async getAllMenus(
    isEnabled?: boolean,
  ): Promise<{ name: string; id: number; parentId: number | null }[]> {
    return withPostgresTransaction(async (db) => {
      const rows = await db
        .select({
          name: menuTable.name,
          id: menuTable.id,
          parentId: menuTable.parentId,
        })
        .from(menuTable)
        .where(isEnabled !== undefined ? eq(menuTable.isEnabled, isEnabled) : undefined);
      return rows;
    });
  }

  async countEnabledChildMenus(menuId: number): Promise<number> {
    return withPostgresTransaction(async (db) => {
      const result = await db
        .select({ total: count(menuTable.id).as('total') })
        .from(menuTable)
        .where(and(eq(menuTable.parentId, menuId), eq(menuTable.isEnabled, true)));
      return result[0]?.total ?? 0;
    });
  }

  async onInsert(
    data: Omit<InferInsertModel<typeof menuTable>, 'id' | 'createTimeUtc' | 'updateTimeUtc'>,
  ): Promise<number> {
    return withPostgresTransaction(
      async (db) => {
        const res = await db
          .insert(menuTable)
          .values({
            ...data,
            createTimeUtc: Date.now(),
          })
          .returning({ id: menuTable.id });
        return res[0].id;
      },
      { write: true },
    );
  }

  async onUpdate(
    id: number,
    data: Partial<
      Omit<InferInsertModel<typeof menuTable>, 'id' | 'createTimeUtc' | 'updateTimeUtc'>
    >,
  ): Promise<number> {
    return withPostgresTransaction(
      async (db) => {
        const res = await db
          .update(menuTable)
          .set({
            ...data,
            updateTimeUtc: Date.now(),
          })
          .where(eq(menuTable.id, id))
          .returning({ id: menuTable.id });
        return res[0].id;
      },
      { write: true },
    );
  }

  async onDelete(id: number): Promise<number> {
    return withPostgresTransaction(
      async (db) => {
        const res = await db
          .delete(menuTable)
          .where(eq(menuTable.id, id))
          .returning({ id: menuTable.id });
        return res[0].id;
      },
      { write: true },
    );
  }
}

export const menuRepository = new MenuRepository();
