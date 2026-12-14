import { sqliteLists } from '@hodor/core/db/lists';
import db from '@hodor/core/db/index';
import { userTable, type UserPOLike } from './model';
import {
  getTableColumns,
  count,
  eq,
  like,
  and,
  inArray,
  sql,
  type InferInsertModel,
} from 'drizzle-orm';
import hasValue from '@hodor/core/utils/hasValue';
import { activeDepartmentReference } from '../department/reference-guards';
import { activeRoleIds } from '../role/reference-guards';
import { RoleDeletionError } from '../role/errors';
import { DepartmentDeletionError } from '../department/errors';
import { BusinessError } from '@hodor/core/middleware/errorHandler/businessError';

export function buildWhereCondition(condition?: { keyword?: string; isEnabled?: boolean }) {
  const { keyword, isEnabled } = condition ?? {};
  return and(
    hasValue(keyword) ? like(userTable.username, `%${keyword}%`) : undefined,
    isEnabled !== undefined ? eq(userTable.isEnabled, isEnabled) : undefined,
  );
}

const columns = getTableColumns(userTable);
const lists = sqliteLists(userTable, buildWhereCondition, columns, columns, {
  id: userTable.id,
  username: userTable.username,
  langCode: userTable.langCode,
  remark: userTable.remark,
  departmentId: userTable.departmentId,
  roleIdArr: userTable.roleIdArr,
  isEnabled: userTable.isEnabled,
});

export class UserRepository {
  readonly findPage = lists.findPage;
  readonly findAll = lists.findAll;
  async findById(id: number): Promise<UserPOLike | null> {
    const rows = await db.select().from(userTable).where(eq(userTable.id, id)).limit(1);
    return rows[0] || null;
  }

  async findByUsername(username: string): Promise<UserPOLike | null> {
    const rows = await db.select().from(userTable).where(eq(userTable.username, username)).limit(1);
    return rows[0] || null;
  }

  async countDepartmentUsers(departmentIds: number[], isEnabled: boolean): Promise<number> {
    if (!departmentIds || departmentIds.length === 0) return 0;
    const result = await db
      .select({ count: count(userTable.id) })
      .from(userTable)
      .where(
        and(inArray(userTable.departmentId, departmentIds), eq(userTable.isEnabled, isEnabled)),
      );
    return result[0]?.count || 0;
  }

  async getUserNameById(userId: number): Promise<string | null> {
    const rows = await db
      .select({ username: userTable.username })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .limit(1);
    return rows[0]?.username || null;
  }

  async getUserNameMapByIds(userIds: number[]): Promise<Record<number, string>> {
    if (!userIds || userIds.length === 0) return {};
    const rows = await db
      .select({ id: userTable.id, username: userTable.username })
      .from(userTable)
      .where(inArray(userTable.id, userIds));
    const map: Record<number, string> = {};
    rows.forEach((r) => {
      map[r.id] = r.username;
    });
    return map;
  }

  async onInsert(
    data: Omit<InferInsertModel<typeof userTable>, 'id' | 'createTimeUtc' | 'updateTimeUtc'>,
  ): Promise<number> {
    const rows = await db.all<{ id: number }>(sql`INSERT INTO system_user
        (username, password, lang_code, remark, region_id, department_id, role_id_arr, is_enabled, creator_id, updater_id, create_time_utc)
        SELECT ${data.username}, ${data.password}, ${data.langCode}, ${data.remark ?? null}, ${data.regionId ?? null}, ${data.departmentId ?? null}, ${JSON.stringify(data.roleIdArr)}, ${data.isEnabled ? 1 : 0}, ${data.creatorId}, ${data.updaterId ?? null}, ${Date.now()}
        WHERE ${activeDepartmentReference(data.departmentId ?? null)} AND ${activeRoleIds(data.roleIdArr)} RETURNING id`);
    if (!rows[0]) {
      const [department] = await db.all<{ available: number }>(
        sql`SELECT ${activeDepartmentReference(data.departmentId ?? null)} AS available`,
      );
      throw new BusinessError(
        department?.available
          ? RoleDeletionError.NOT_ACTIVE
          : DepartmentDeletionError.REFERENCE_UNAVAILABLE,
      );
    }
    return rows[0].id;
  }

  async onUpdate(
    id: number,
    data: Partial<
      Omit<InferInsertModel<typeof userTable>, 'id' | 'createTimeUtc' | 'updateTimeUtc'>
    >,
  ): Promise<number> {
    const res = await db
      .update(userTable)
      .set({
        ...data,
        updateTimeUtc: Date.now(),
      })
      .where(
        and(
          eq(userTable.id, id),
          data.departmentId !== undefined
            ? activeDepartmentReference(data.departmentId)
            : undefined,
          data.roleIdArr !== undefined ? activeRoleIds(data.roleIdArr) : undefined,
        ),
      )
      .returning({ id: userTable.id });
    if (!res[0]) {
      const [department] = await db.all<{ available: number }>(
        sql`SELECT ${activeDepartmentReference(data.departmentId ?? null)} AS available`,
      );
      throw new BusinessError(
        department?.available
          ? RoleDeletionError.NOT_ACTIVE
          : DepartmentDeletionError.REFERENCE_UNAVAILABLE,
      );
    }
    return res[0].id;
  }

  async onDelete(id: number): Promise<number> {
    const res = await db
      .delete(userTable)
      .where(eq(userTable.id, id))
      .returning({ id: userTable.id });
    return res[0].id;
  }
}
