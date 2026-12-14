import {
  listAllReqBase,
  listReqBase,
  listResponseWrapper,
  orderByWrapper,
  objectSchema,
} from '@hodor/core/middleware/encapsulation/common.schema';

import { sqliteTable, integer } from 'drizzle-orm/sqlite-core';
import type { InferSelectModel, InferInsertModel } from 'drizzle-orm';
import type { JSONSchema } from 'json-schema-to-ts';
import { getCurrentTimestampUtcSql } from '@hodor/core/utils/timestamp';
import {
  IndexVO,
  AuditVO,
  IndexKey,
  AuditKeys,
  type IndexKeyLike,
  type AuditAddOmitKeyLike,
  type AuditUpdateOmitKeyLike,
} from '@hodor/core/db/common/schema';
import { type RequiredKeys } from '@hodor/core/types/app';

//----------------- PO ----------------//
const RolePermissionBasePO = {
  roleId: {
    type: 'number',
    description: '角色ID',
    minimum: 1,
  },
  permissionId: {
    type: 'number',
    description: '权限ID',
    minimum: 1,
  },
} as const satisfies Partial<Record<keyof RolePermissionPOLike, JSONSchema>>;

export type RolePermissionPOLike = InferSelectModel<typeof rolePermissionTable>;
type RolePermissionSelectPOLike = InferInsertModel<typeof rolePermissionTable>;
type RolePermissionAddPOLike = Omit<RolePermissionPOLike, IndexKeyLike | AuditAddOmitKeyLike>;
type RolePermissionUpdatePOLike = Partial<
  Omit<RolePermissionSelectPOLike, IndexKeyLike | AuditUpdateOmitKeyLike>
> &
  Pick<RolePermissionPOLike, IndexKeyLike>;

//----------------- VO ----------------//
export { IndexVO };
export const RolePermissionBaseVO = RolePermissionBasePO;
export const RolePermissionVO = {
  ...IndexVO,
  ...RolePermissionBaseVO,
  ...AuditVO,
} as const satisfies Record<keyof RolePermissionVOLike, JSONSchema>;
export const RolePermissionListVO = RolePermissionVO;
export const RolePermissionAddVO = RolePermissionBaseVO;
export const RolePermissionUpdateVO = {
  ...IndexVO,
  ...RolePermissionBaseVO,
} as const satisfies Partial<Record<keyof RolePermissionVOLike, JSONSchema>>;

export type RolePermissionVOLike = RolePermissionPOLike;
export type RolePermissionAddVOLike = Omit<RolePermissionAddPOLike, 'creatorId'>;
export type RolePermissionUpdateVOLike = RolePermissionUpdatePOLike;
export type RolePermissionDeleteVOLike = Pick<RolePermissionVOLike, IndexKeyLike>;
export type RolePermissionGetVOLike = Pick<RolePermissionVOLike, IndexKeyLike>;

//----------------- Required Keys ----------------//
export const RolePermissionAddKeys = [
  'roleId',
  'permissionId',
] as const satisfies RequiredKeys<RolePermissionAddVOLike>[];
export const RolePermissionUpdateKeys = IndexKey;
export const RolePermissionDeleteKeys = IndexKey;
export const RolePermissionGetKeys = IndexKey;
const RolePermissionBaseKeys = [
  ...IndexKey,
  ...RolePermissionAddKeys,
  ...AuditKeys,
] as const satisfies RequiredKeys<RolePermissionPOLike>[];
export const RolePermissionListKeys = RolePermissionBaseKeys;
export const RolePermissionDetailKeys = RolePermissionBaseKeys;

// 可排序字段
export const RolePermissionSortableKeys = [
  'id',
  'roleId',
  'permissionId',
  'createTimeUtc',
] as const satisfies RequiredKeys<RolePermissionPOLike>[];

export const rolePermissionTable = sqliteTable('system_role_permission', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  roleId: integer('role_id').notNull(),
  permissionId: integer('permission_id').notNull(),
  creatorId: integer('creator_id').notNull(),
  updaterId: integer('updater_id'),
  createTimeUtc: integer('create_time_utc').notNull().default(getCurrentTimestampUtcSql()),
  updateTimeUtc: integer('update_time_utc'),
});

export default rolePermissionTable;

const filters = { roleId: RolePermissionVO.roleId, permissionId: RolePermissionVO.permissionId };
const orderBy = orderByWrapper(RolePermissionSortableKeys);
export const schemas = {
  listAllReq: objectSchema({ ...listAllReqBase, ...filters, orderBy }, []),
  listAllRes: { type: 'array', items: objectSchema(RolePermissionListVO, RolePermissionListKeys) },
  listReq: objectSchema({ ...listReqBase, ...filters, orderBy }, []),
  listRes: listResponseWrapper(RolePermissionListVO, RolePermissionListKeys),
  addReq: objectSchema(RolePermissionAddVO, RolePermissionAddKeys),
  updateReq: objectSchema(RolePermissionUpdateVO, RolePermissionUpdateKeys),
  deleteReq: objectSchema(IndexVO, RolePermissionDeleteKeys),
  getReq: objectSchema(IndexVO, RolePermissionGetKeys),
  getRes: objectSchema(RolePermissionVO, RolePermissionDetailKeys),
  idRes: IndexVO.id,
} as const;

export const batchReq = objectSchema(
  {
    roleId: RolePermissionVO.roleId,
    permissionIds: {
      type: 'array',
      items: { type: 'number' },
      description: '权限ID列表',
      minItems: 1,
    },
  },
  ['roleId', 'permissionIds'],
);
export const batchAddRes = { type: 'number', description: '成功添加的数量' } as const;
export const batchDeleteRes = { type: 'number', description: '成功删除的数量' } as const;
export const getPermissionsByRoleReq = objectSchema({ roleId: RolePermissionVO.roleId }, [
  'roleId',
]);
