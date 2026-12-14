import {
  batchReq,
  batchAddRes,
  batchDeleteRes,
  getPermissionsByRoleReq,
  schemas as S,
} from './model';
import { createCrudApis, readPage } from '@hodor/core/middleware/encapsulation/crud';
import { preventMissingRecord, preventMissingRole } from './prevention';
import { utils as roleUtils } from '../role/service';
import { adminSystemPermissionBackendSchemas } from '@hodor/contracts/resources';
import type { FromSchema, JSONSchema } from 'json-schema-to-ts';
import type { UserObj } from '@hodor/core/types/app';
import hasValue from '@hodor/core/utils/hasValue';

import { bodyAdapter, bodyUserAdapter } from '@hodor/core/middleware/encapsulation/adapter';
import type { API } from '@hodor/core/middleware/encapsulation';
import { type PermissionInfo, utils as permissionUtils } from '../permission/service';
import { invalidateAuthCache } from '@hodor/core/middleware/auth/cache-invalidation';
import { preventEmpty } from '@hodor/core/middleware/auth/prevention';
import { findAuthorizationPermissions, rolePermissionRepository } from './repository';

async function onListAll(
  params: FromSchema<typeof S.listAllReq>,
): Promise<FromSchema<typeof S.listAllRes>> {
  return await rolePermissionRepository.findAll(params);
}

async function onList(params: FromSchema<typeof S.listReq>): Promise<FromSchema<typeof S.listRes>> {
  return readPage(params, (page) =>
    rolePermissionRepository.findPage({
      roleId: params.roleId,
      permissionId: params.permissionId,
      ...page,
    }),
  );
}

async function onAdd(
  obj: FromSchema<typeof S.addReq>,
  userObj: UserObj,
): Promise<FromSchema<typeof S.idRes> | null> {
  const { userId: creatorId } = userObj;
  const { roleId } = obj;

  // 前置校验
  await preventMissingRole(roleId);

  const insertedId = await rolePermissionRepository.onInsert({
    ...obj,
    creatorId,
  });

  await invalidateAuthCache();

  return insertedId;
}

// 批量添加权限到角色
async function onBatchAdd(
  obj: FromSchema<typeof batchReq>,
  userObj: UserObj,
): Promise<FromSchema<typeof batchAddRes>> {
  const { userId: creatorId } = userObj;
  const { roleId, permissionIds } = obj;

  // 前置校验
  await preventMissingRole(roleId);

  const values = permissionIds.map((permissionId) => ({
    roleId,
    permissionId,
    creatorId,
  }));

  const totalAdded = await rolePermissionRepository.onBatchInsert(values);

  await invalidateAuthCache();

  return totalAdded;
}
const batchAddApi = {
  req: batchReq,
  res: batchAddRes,
  pathInfo: {
    path: '/batchAdd',
    method: 'post',
    summary: '批量添加角色权限',
  } as const,
  adapter: bodyUserAdapter,
  service: onBatchAdd,
  permission: { action: 'add' },
} satisfies API;

async function onUpdate(
  params: FromSchema<typeof S.updateReq>,
  userObj: UserObj,
): Promise<FromSchema<typeof S.idRes> | null> {
  const { userId: updaterId } = userObj;
  const { id, roleId, permissionId, ...rest } = params;

  // 前置校验
  await preventMissingRecord(id);
  if (hasValue(roleId)) await preventMissingRole(roleId as number);

  const updateData = {
    ...rest,
    roleId,
    permissionId,
    updaterId,
  };

  const updatedId = await rolePermissionRepository.onUpdate(id, updateData);
  await invalidateAuthCache();
  return updatedId;
}

async function onDelete(
  obj: FromSchema<typeof S.deleteReq>,
  _userObj: UserObj,
): Promise<FromSchema<typeof S.idRes> | null> {
  const { id } = obj;

  // 前置校验
  const record = await rolePermissionRepository.findById(id);
  preventEmpty(record);

  const deletedId = await rolePermissionRepository.onDelete(id);

  await invalidateAuthCache();

  return deletedId;
}

// 批量删除角色的权限
async function onBatchDelete(
  obj: FromSchema<typeof batchReq>,
  _userObj: UserObj,
): Promise<FromSchema<typeof batchDeleteRes>> {
  const { roleId, permissionIds } = obj;

  // 前置校验
  await preventMissingRole(roleId);

  const totalDeleted = await rolePermissionRepository.onBatchDelete(roleId, permissionIds);

  await invalidateAuthCache();

  return totalDeleted;
}
const batchDeleteApi = {
  req: batchReq,
  res: batchDeleteRes,
  pathInfo: {
    path: '/batchDelete',
    method: 'post',
    summary: '批量删除角色权限',
  } as const,
  adapter: bodyUserAdapter,
  service: onBatchDelete,
  permission: { action: 'delete' },
} satisfies API;

async function onGet(
  obj: FromSchema<typeof S.getReq>,
): Promise<FromSchema<typeof S.getRes> | null> {
  const { id } = obj;
  const row = await rolePermissionRepository.findById(id);
  preventEmpty(row);
  return row;
}

// 获取角色的所有权限
const getPermissionsByRoleRes = {
  type: 'array',
  items: {
    ...adminSystemPermissionBackendSchemas.getRes,
  },
} as const satisfies JSONSchema;
async function onGetPermissionsByRole(
  obj: FromSchema<typeof getPermissionsByRoleReq>,
): Promise<FromSchema<typeof getPermissionsByRoleRes>> {
  const { roleId } = obj;
  const rows = await rolePermissionRepository.getPermissionsByRole(roleId);
  return rows.map((row) => ({
    ...row,
    category: row.category as 'action',
  }));
}
const getPermissionsByRoleApi = {
  req: getPermissionsByRoleReq,
  res: getPermissionsByRoleRes,
  pathInfo: {
    path: '/getPermissionsByRole',
    method: 'post',
    summary: '获取角色的所有权限',
  } as const,
  adapter: bodyAdapter,
  service: onGetPermissionsByRole,
  permission: { action: 'read' },
} satisfies API;

/**
 * 根据角色ID数组获取所有权限
 * @param roleIds 角色ID数组
 * @returns 权限信息数组
 */
export async function getPermissionsByRoleIds(roleIds: number[]) {
  if (!roleIds.length) return [];
  const rows = await findAuthorizationPermissions(roleIds);
  return permissionUtils.filterEffectivePermissions(rows as PermissionInfo[]);
}

// 工具函数：为角色添加菜单权限
async function addMenuPermissionToRole(roleId: number, permissionId: number, creatorId: number) {
  await rolePermissionRepository.onInsert({
    roleId,
    permissionId,
    creatorId,
  });
}

async function verifyRecordExists(id: number) {
  return await rolePermissionRepository.verifyRecordExists(id);
}

async function verifyRoleExists(roleId: number) {
  return await roleUtils.verifyRoleExists(roleId);
}

export const utils = {
  addMenuPermissionToRole,
  getPermissionsByRoleIds,
  verifyRecordExists,
  verifyRoleExists,
};

const crud = createCrudApis(S, {
  get: { summary: '获取角色权限关联', handler: onGet },
  listAll: { summary: '获取所有角色权限关联（不分页）', handler: onListAll },
  list: { summary: '获取角色权限关联列表', handler: onList },
  add: { summary: '添加角色权限关联', handler: onAdd },
  update: { summary: '更新角色权限关联', handler: onUpdate },
  delete: { summary: '删除角色权限关联', handler: onDelete, adapter: bodyUserAdapter },
});

// Route order is part of the generated OpenAPI artifact.
export default {
  listAll: crud.listAll,
  list: crud.list,
  add: crud.add,
  batchAdd: batchAddApi,
  update: crud.update,
  delete: crud.delete,
  batchDelete: batchDeleteApi,
  get: crud.get,
  getPermissionsByRole: getPermissionsByRoleApi,
};
