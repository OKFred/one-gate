import { objectSchema } from '@hodor/core/middleware/encapsulation/common.schema';
import { sqliteTable, integer, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { InferSelectModel, InferInsertModel } from 'drizzle-orm';
import type { FromSchema, JSONSchema } from 'json-schema-to-ts';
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
const UserUniquePO = {
  username: {
    type: 'string',
    description: '用户名',
    examples: ['user'],
    maxLength: 100,
  },
} as const satisfies Partial<Record<keyof UserPOLike, JSONSchema>>;
const UserPasswordPO = {
  password: {
    type: 'string',
    description: '密码',
    examples: ['QWRtaW5AM=='],
  },
} as const satisfies Partial<Record<keyof UserPOLike, JSONSchema>>;
export const UserBasePO = {
  langCode: {
    type: 'string',
    description: '语言代码',
    examples: ['en-US', 'zh-CN'],
    maxLength: 10,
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
  regionId: {
    type: ['number', 'null'],
    nullable: true,
    description: '国家地区ID',
    examples: [1],
    minimum: 1,
  },
  departmentId: {
    type: ['number', 'null'],
    nullable: true,
    description: '部门ID',
    examples: [1],
    minimum: 1,
  },
  roleIdArr: {
    type: 'array',
    description: '角色ID数组',
    items: {
      type: 'number',
      examples: [1],
      minimum: 1,
    },
  },
} as const satisfies Partial<Record<keyof UserPOLike, JSONSchema>>;

export type UserPOLike = InferSelectModel<typeof userTable>; // 列表
type UserSelectPOLike = InferInsertModel<typeof userTable>;
type UserAddPOLike = Omit<UserPOLike, IndexKeyLike | AuditAddOmitKeyLike>;
type UserUpdatePOLike = Partial<Omit<UserSelectPOLike, IndexKeyLike | AuditUpdateOmitKeyLike>> &
  Pick<UserPOLike, IndexKeyLike>;

/** Shared shape for the role, department and region selectors. */
function optionSchema(id: string, label: string, example: string) {
  return objectSchema(
    {
      value: { type: 'number', description: id, examples: [1], minimum: 1 },
      label: { type: 'string', description: label, examples: [example], maxLength: 100 },
    },
    ['value', 'label'],
  );
}
function nullableOption(description: string, id: string, label: string, example: string) {
  const { properties, required, additionalProperties } = optionSchema(id, label, example);
  return {
    type: ['object', 'null'],
    nullable: true,
    description,
    properties,
    required,
    additionalProperties,
  } as const;
}
const regionObj = nullableOption('国家地区对象', '国家地区ID', '国家地区二位编码', 'CN');
const departmentObj = nullableOption('部门对象', '部门ID', '部门名称', '研发部');
const roleArr = {
  type: 'array',
  description: '角色数组',
  items: optionSchema('角色ID', '角色名称', '管理员'),
} as const;

type UserDTOLike = {
  regionObj: FromSchema<typeof regionObj> | null;
  departmentObj: FromSchema<typeof departmentObj> | null;
  roleArr: FromSchema<typeof roleArr>;
};
type UserDTOMapKeyLike = 'regionId' | 'departmentId' | 'roleIdArr';

//----------------- VO ----------------//
export { IndexVO }; // 删改查
export const UserUniqueVO = UserUniquePO;
export const UserBaseVO = {
  langCode: UserBasePO['langCode'],
  isEnabled: UserBasePO['isEnabled'],
  remark: UserBasePO['remark'],
  regionObj,
  departmentObj,
  roleArr,
} as const satisfies Partial<Record<keyof UserVOLike, JSONSchema>>;
export const UserVO = {
  ...IndexVO,
  ...UserUniqueVO,
  ...UserBaseVO,
  ...AuditVO,
} as const satisfies Record<Exclude<keyof UserVOLike, 'password'>, JSONSchema>; // 详情
export const UserListVO = {
  ...IndexVO,
  ...UserUniqueVO,
  ...UserBasePO,
  ...AuditVO,
} as const satisfies Record<Exclude<keyof UserPOLike, 'password'>, JSONSchema>; // 列表
export const UserAddVO = {
  ...UserUniqueVO,
  ...UserPasswordPO,
  ...UserBaseVO,
} as const satisfies Partial<Record<keyof UserVOLike, JSONSchema>>; // 新增
export const UserUpdateVO = {
  ...IndexVO,
  ...UserUniqueVO,
  ...UserBaseVO,
} as const satisfies Partial<Record<keyof UserVOLike, JSONSchema>>; // 更新
export const UserTokenVO = {
  token: {
    type: 'string',
    description: '用户的token',
    examples: ['example-session-token'],
    maxLength: 500,
  },
} as const satisfies Partial<Record<'token', JSONSchema>>; // Token
export type UserVOLike = Omit<UserPOLike, UserDTOMapKeyLike> & UserDTOLike;
export type UserAddVOLike = Omit<UserAddPOLike, 'creatorId' | UserDTOMapKeyLike> & UserDTOLike;
export type UserUpdateVOLike = Omit<UserUpdatePOLike, UserDTOMapKeyLike> & Partial<UserDTOLike>;
export type UserDeleteVOLike = Pick<UserVOLike, IndexKeyLike>;
export type UserGetVOLike = Pick<UserVOLike, IndexKeyLike>;

//----------------- Required Keys ----------------//
export const UserAddKeys = [
  'username',
  'password',
  'langCode',
  'isEnabled',
  'remark',
  'regionObj',
  'departmentObj',
  'roleArr',
] as const satisfies RequiredKeys<UserAddVOLike>[];
export const UserUpdateKeys = IndexKey;
export const UserDeleteKeys = IndexKey;
export const UserGetKeys = IndexKey;
const UserBaseKeys = [
  ...IndexKey,
  'username',
  'langCode',
  'isEnabled',
  ...AuditKeys,
] as const satisfies RequiredKeys<Omit<UserPOLike, 'password'>>[];
export const UserListKeys = [
  ...UserBaseKeys,
  'regionId',
  'departmentId',
  'roleIdArr',
] as const satisfies RequiredKeys<Omit<UserPOLike, 'password'>>[];
export const UserDetailKeys = [
  ...UserBaseKeys,
  'regionObj',
  'departmentObj',
  'roleArr',
] as const satisfies RequiredKeys<UserVOLike>[];
export const UserUniqueKeys = ['username'] as const;
export const UserLoginResultKeys = [
  'token',
  'id',
  'username',
  'langCode',
] as const satisfies RequiredKeys<
  Pick<UserVOLike, 'id' | 'username' | 'langCode'> & { token: string }
>[];
// 可排序字段（解耦供 service 使用）
export const UserSortableKeys = [
  'id',
  'username',
  'langCode',
  'regionId',
  'departmentId',
  'isEnabled',
  'createTimeUtc',
] as const satisfies RequiredKeys<UserPOLike>[];

//----------------- Table ----------------//
export const userTable = sqliteTable('system_user', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  password: text('password').notNull(),
  langCode: text('lang_code').notNull(),
  remark: text('remark'),
  regionId: integer('region_id'),
  departmentId: integer('department_id'),
  roleIdArr: text('role_id_arr', { mode: 'json' }).$type<number[]>().notNull(),
  isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull(),
  creatorId: integer('creator_id').notNull(),
  updaterId: integer('updater_id'),
  createTimeUtc: integer('create_time_utc').notNull().default(getCurrentTimestampUtcSql()),
  updateTimeUtc: integer('update_time_utc'),
});

export const userOauthTable = sqliteTable(
  'system_user_oauth',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull(), // No foreign key constraint
    provider: text('provider').notNull(), // e.g., 'github'
    providerId: text('provider_id').notNull(), // User ID from the provider
    providerUsername: text('provider_username'), // Username from the provider
    providerTenantId: text('provider_tenant_id'),
    encryptedProfile: text('encrypted_profile'),
    encryptedAccessToken: text('encrypted_access_token'),
    encryptedRefreshToken: text('encrypted_refresh_token'),
    scopes: text('scopes', { mode: 'json' }).$type<string[]>(),
    tokenExpiresAtUtc: integer('token_expires_at_utc'),
    lastVerifiedAtUtc: integer('last_verified_at_utc'),
    createTimeUtc: integer('create_time_utc').notNull().default(getCurrentTimestampUtcSql()),
    updateTimeUtc: integer('update_time_utc'),
  },
  (table) => [
    uniqueIndex('system_user_oauth_provider_identity_unique').on(table.provider, table.providerId),
    uniqueIndex('system_user_oauth_user_provider_unique').on(table.userId, table.provider),
  ],
);

export default userTable;
