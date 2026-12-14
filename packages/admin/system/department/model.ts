import {
  listAllReqBase,
  listReqBase,
  listResponseWrapper,
  orderByWrapper,
  objectSchema,
  deleteVersionRequest,
  deleteReceipt,
} from '@hodor/core/middleware/encapsulation/common.schema';

import { sqliteTable, integer, text, uniqueIndex, index, check } from 'drizzle-orm/sqlite-core';
import { sql, type InferSelectModel, type InferInsertModel } from 'drizzle-orm';
import { softDeleteColumns } from '@hodor/core/db/soft-delete';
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
const DepartmentBasePO = {
  name: {
    type: 'string',
    description: '部门名称',
    examples: ['技术部'],
    maxLength: 100,
  },
  parentId: {
    type: ['number', 'null'],
    nullable: true,
    description: '父部门ID，支持部门层级',
    minimum: 1,
  },
  isEnabled: {
    type: 'boolean',
    description: '是否启用',
  },
  remark: {
    type: ['string', 'null'],
    nullable: true,
    description: '备注说明',
    maxLength: 500,
  },
} as const satisfies Partial<Record<keyof DepartmentPOLike, JSONSchema>>;

export type DepartmentRecord = InferSelectModel<typeof departmentTable>;
export type DepartmentPOLike = Omit<DepartmentRecord, 'isDeleted' | 'deletedTimeUtc' | 'deleterId'>;
type DepartmentSelectPOLike = Omit<
  InferInsertModel<typeof departmentTable>,
  'isDeleted' | 'deletedTimeUtc' | 'deleterId'
>;
type DepartmentAddPOLike = Omit<DepartmentPOLike, IndexKeyLike | AuditAddOmitKeyLike>;
type DepartmentUpdatePOLike = Partial<
  Omit<DepartmentSelectPOLike, IndexKeyLike | AuditUpdateOmitKeyLike>
> &
  Pick<DepartmentPOLike, IndexKeyLike>;

//----------------- VO ----------------//
export { IndexVO }; // 删改查
export const DepartmentBaseVO = DepartmentBasePO;
export const DepartmentVO = {
  ...IndexVO,
  ...DepartmentBaseVO,
  ...AuditVO,
} as const satisfies Record<keyof DepartmentVOLike, JSONSchema>; // 详情
export const DepartmentListVO = DepartmentVO; // 列表
export const DepartmentAddVO = DepartmentBaseVO; // 新增
export const DepartmentUpdateVO = {
  ...IndexVO,
  ...DepartmentBaseVO,
} as const satisfies Partial<Record<keyof DepartmentVOLike, JSONSchema>>; // 更新
export type DepartmentVOLike = DepartmentPOLike;
export type DepartmentAddVOLike = Omit<DepartmentAddPOLike, 'creatorId'>;
export type DepartmentUpdateVOLike = DepartmentUpdatePOLike;
export type DepartmentDeleteVOLike = Pick<DepartmentVOLike, IndexKeyLike>;
export type DepartmentGetVOLike = Pick<DepartmentVOLike, IndexKeyLike>;

export const DepartmentDeleteWithUndoReq = deleteVersionRequest;
export const DepartmentDeleteWithUndoRes = deleteReceipt('department');

//----------------- Required Keys ----------------//
export const DepartmentAddKeys = [
  'name',
  'parentId',
  'isEnabled',
  'remark',
] as const satisfies RequiredKeys<DepartmentAddVOLike>[];
export const DepartmentUpdateKeys = IndexKey;
export const DepartmentDeleteKeys = IndexKey;
export const DepartmentGetKeys = IndexKey;
const DepartmentBaseKeys = [
  ...IndexKey,
  ...DepartmentAddKeys,
  ...AuditKeys,
] as const satisfies RequiredKeys<DepartmentPOLike>[];
export const DepartmentListKeys = DepartmentBaseKeys;
export const DepartmentDetailKeys = DepartmentBaseKeys;

// 可排序字段（解耦供 service 使用）
export const DepartmentSortableKeys = [
  'id',
  'name',
  'createTimeUtc',
] as const satisfies RequiredKeys<DepartmentPOLike>[];

export const departmentTable = sqliteTable(
  'system_department',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    parentId: integer('parent_id'),
    remark: text('remark'),
    isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull(),
    creatorId: integer('creator_id').notNull(),
    updaterId: integer('updater_id'),
    createTimeUtc: integer('create_time_utc').notNull().default(getCurrentTimestampUtcSql()),
    updateTimeUtc: integer('update_time_utc'),
    ...softDeleteColumns(),
  },
  (table) => [
    uniqueIndex('system_department_name_active_unique')
      .on(table.name)
      .where(sql`${table.isDeleted} = 0`),
    index('system_department_deleted_time_idx').on(table.isDeleted, table.deletedTimeUtc),
    index('system_department_parent_id_idx').on(table.parentId),
    check(
      'system_department_soft_delete_state_check',
      sql`(${table.isDeleted} = 0 AND ${table.deletedTimeUtc} IS NULL AND ${table.deleterId} IS NULL) OR (${table.isDeleted} = 1 AND ${table.deletedTimeUtc} IS NOT NULL AND ${table.deleterId} IS NOT NULL)`,
    ),
  ],
);

export default departmentTable;

const filters = { isEnabled: DepartmentVO.isEnabled };
const orderBy = orderByWrapper(DepartmentSortableKeys);
export const schemas = {
  listAllReq: objectSchema({ ...listAllReqBase, ...filters, orderBy }, []),
  listAllRes: {
    type: 'array',
    items: objectSchema(
      { ...IndexVO, ...DepartmentBaseVO, updateTimeUtc: DepartmentVO.updateTimeUtc },
      [...DepartmentGetKeys, 'updateTimeUtc'],
    ),
  },
  listReq: objectSchema(
    { ...listReqBase, ...filters, parentId: { ...IndexVO.id, description: '父部门ID' }, orderBy },
    [],
  ),
  listRes: listResponseWrapper(DepartmentListVO, DepartmentListKeys),
  addReq: objectSchema(DepartmentAddVO, DepartmentAddKeys),
  updateReq: objectSchema(DepartmentUpdateVO, DepartmentUpdateKeys),
  deleteReq: objectSchema(IndexVO, DepartmentDeleteKeys),
  getReq: objectSchema(IndexVO, DepartmentGetKeys),
  getRes: objectSchema(DepartmentVO, DepartmentDetailKeys),
  deleteWithUndoReq: DepartmentDeleteWithUndoReq,
  deleteWithUndoRes: DepartmentDeleteWithUndoRes,
  idRes: IndexVO.id,
} as const;

export const treeReq = objectSchema({}, []);
export const treeRes = {
  type: 'array',
  items: objectSchema(
    {
      ...DepartmentVO,
      children: {
        type: 'array',
        items: { properties: { ...DepartmentVO, children: { type: 'array' } } },
      },
    },
    [...DepartmentDetailKeys, 'children'],
  ),
} as const;
