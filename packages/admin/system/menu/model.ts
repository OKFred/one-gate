import {
  listAllReqBase,
  listReqBase,
  listResponseWrapper,
  orderByWrapper,
  objectSchema,
} from '@hodor/core/middleware/encapsulation/common.schema';

import { sqliteTable, integer, text } from 'drizzle-orm/sqlite-core';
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
const MenuBasePO = {
  name: {
    type: 'string',
    description: '菜单名称',
    examples: ['主页'],
    maxLength: 100,
  },
  icon: {
    type: 'string',
    description: '图标名称，使用 Iconify material-symbols 图标',
    examples: ['material-symbols:home'],
    maxLength: 100,
  },
  path: {
    type: ['string', 'null'],
    nullable: true,
    description: '路由路径',
    examples: ['/home'],
    maxLength: 500,
  },
  parentId: {
    type: ['number', 'null'],
    nullable: true,
    description: '父菜单ID，支持菜单层级',
    minimum: 1,
  },
  sort: {
    type: 'number',
    description: '排序',
    minimum: 0,
    maximum: 1000,
  },
  business: {
    type: ['string', 'null'],
    nullable: true,
    description: '业务标识',
  },
  remark: {
    type: ['string', 'null'],
    nullable: true,
    description: '备注说明',
    maxLength: 500,
  },
  isEnabled: {
    type: 'boolean',
    description: '是否启用',
  },
} as const satisfies Partial<Record<keyof MenuPOLike, JSONSchema>>;

export type MenuPOLike = InferSelectModel<typeof menuTable>; // 列表
type MenuSelectPOLike = InferInsertModel<typeof menuTable>;
type MenuAddPOLike = Omit<MenuPOLike, IndexKeyLike | AuditAddOmitKeyLike>;
type MenuUpdatePOLike = Partial<Omit<MenuSelectPOLike, IndexKeyLike | AuditUpdateOmitKeyLike>> &
  Pick<MenuPOLike, IndexKeyLike>;

//----------------- VO ----------------//
export { IndexVO }; // 删改查
export const MenuBaseVO = MenuBasePO;
export const MenuVO = {
  ...IndexVO,
  ...MenuBaseVO,
  ...AuditVO,
} as const satisfies Record<keyof MenuVOLike, JSONSchema>; // 详情
export const MenuListVO = MenuVO; // 列表
export const MenuAddVO = MenuBaseVO; // 新增
export const MenuUpdateVO = {
  ...IndexVO,
  ...MenuBaseVO,
} as const satisfies Partial<Record<keyof MenuVOLike, JSONSchema>>; // 更新
export type MenuVOLike = MenuPOLike;
export type MenuAddVOLike = Omit<MenuAddPOLike, 'creatorId'>;
export type MenuUpdateVOLike = MenuUpdatePOLike;
export type MenuDeleteVOLike = Pick<MenuVOLike, IndexKeyLike>;
export type MenuGetVOLike = Pick<MenuVOLike, IndexKeyLike>;

//----------------- Required Keys ----------------//
export const MenuAddKeys = [
  'name',
  'icon',
  'path',
  'parentId',
  'sort',
  'business',
  'remark',
  'isEnabled',
] as const satisfies RequiredKeys<MenuAddVOLike>[];
export const MenuUpdateKeys = IndexKey;
export const MenuDeleteKeys = IndexKey;
export const MenuGetKeys = IndexKey;
const MenuBaseKeys = [
  ...IndexKey,
  ...MenuAddKeys,
  ...AuditKeys,
] as const satisfies RequiredKeys<MenuPOLike>[];
export const MenuListKeys = MenuBaseKeys;
export const MenuDetailKeys = MenuBaseKeys;

// 可排序字段（解耦供 service 使用）
export const MenuSortableKeys = [
  'id',
  'name',
  'business',
  'isEnabled',
  'createTimeUtc',
] as const satisfies RequiredKeys<MenuPOLike>[];

export const menuTable = sqliteTable('system_menu', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  icon: text('icon').notNull(),
  path: text('path'),
  parentId: integer('parent_id'),
  sort: integer('sort').notNull(),
  business: text('business').notNull(),
  remark: text('remark'),
  isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull(),
  creatorId: integer('creator_id').notNull(),
  updaterId: integer('updater_id'),
  createTimeUtc: integer('create_time_utc').notNull().default(getCurrentTimestampUtcSql()),
  updateTimeUtc: integer('update_time_utc'),
});

export default menuTable;

const filters = { business: MenuVO.business, isEnabled: MenuVO.isEnabled };
const orderBy = orderByWrapper(MenuSortableKeys);
export const schemas = {
  listAllReq: objectSchema({ ...listAllReqBase, ...filters, orderBy }, []),
  listAllRes: { type: 'array', items: objectSchema({ ...IndexVO, ...MenuBaseVO }, MenuGetKeys) },
  listReq: objectSchema({ ...listReqBase, ...filters, orderBy }, []),
  listRes: listResponseWrapper(MenuListVO, MenuListKeys),
  addReq: objectSchema(MenuAddVO, MenuAddKeys),
  updateReq: objectSchema(MenuUpdateVO, MenuUpdateKeys),
  deleteReq: objectSchema(IndexVO, MenuDeleteKeys),
  getReq: objectSchema(IndexVO, MenuGetKeys),
  getRes: objectSchema(MenuVO, MenuDetailKeys),
  idRes: IndexVO.id,
} as const;

function menuLevel<const Children extends JSONSchema>(children: Children) {
  return objectSchema({ ...MenuVO, children }, [...MenuDetailKeys, 'children']);
}
const leaf = menuLevel({ type: 'array', maxLength: 0, minLength: 0 });
const branch = menuLevel({ type: 'array', items: leaf });
export const treeReq = objectSchema(
  { showAll: { description: '是否显示所有菜单（包括未启用的）', type: 'boolean' } },
  [],
);
export const treeRes = {
  type: 'array',
  items: menuLevel({ type: 'array', items: branch }),
} as const;
