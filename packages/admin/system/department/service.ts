import { buildTree } from '../shared/tree';
import {
  type DepartmentVOLike,
  DepartmentDeleteWithUndoReq,
  DepartmentDeleteWithUndoRes,
  schemas as S,
  treeReq,
  treeRes,
} from './model';
import { createCrudApis, readPage } from '@hodor/core/middleware/encapsulation/crud';
import type { FromSchema } from 'json-schema-to-ts';
import type { UserObj } from '@hodor/core/types/app';

import { bodyUserAdapter } from '@hodor/core/middleware/encapsulation/adapter';
import type { API } from '@hodor/core/middleware/encapsulation';
import { invalidateAuthCache } from '@hodor/core/middleware/auth/cache-invalidation';
import { can } from '@hodor/core/middleware/auth/permission';
import { SOFT_DELETE_UNDO_WINDOW_MS } from '@hodor/core/db/soft-delete';
import type { SoftDeleteUndoReceipt } from '@hodor/core/db/recycle-bin';
import {
  BusinessError,
  BusinessErrorCode,
} from '@hodor/core/middleware/errorHandler/businessError/index';
import {
  preventMissingParent,
  preventSelfParent,
  preventCircularParent,
  preventDisable,
} from './prevention';
import { preventEmpty } from '@hodor/core/middleware/auth/prevention';
import { departmentRepository } from './repository';

export {
  getDepartmentNameById,
  getDescendantDepartments,
  getAncestorDepartments,
  getParentDepartment,
  getChildDepartments,
  getParentAndItsDescendants,
  getSiblingDepartments,
  verifyDepartment,
  utils,
} from './hierarchy';
export {
  listDeletedDepartments,
  restoreDeletedDepartment,
  undoDeletedDepartment,
  purgeDeletedDepartment,
} from './soft-delete';

async function onListAll(
  params: FromSchema<typeof S.listAllReq>,
  _userObj?: UserObj,
): Promise<FromSchema<typeof S.listAllRes>> {
  return await departmentRepository.findAll(params);
}

async function onList(
  params: FromSchema<typeof S.listReq>,
  _userObj?: UserObj,
): Promise<FromSchema<typeof S.listRes>> {
  return readPage(params, (page) =>
    departmentRepository.findPage({
      keyword: params.keyword,
      isEnabled: params.isEnabled,
      ...page,
    }),
  );
}

async function onAdd(
  params: FromSchema<typeof S.addReq>,
  userObj: UserObj,
): Promise<FromSchema<typeof S.idRes> | null> {
  const { userId: creatorId } = userObj;
  const { name, remark, parentId, isEnabled } = params;

  // 前置校验
  await preventMissingParent(parentId);

  const insertedId = await departmentRepository.onInsert({
    name,
    remark,
    parentId,
    isEnabled,
    creatorId,
    isDeleted: false,
    deletedTimeUtc: null,
    deleterId: null,
  });
  await invalidateAuthCache();
  return insertedId;
}

async function onUpdate(
  params: FromSchema<typeof S.updateReq>,
  userObj: UserObj,
): Promise<FromSchema<typeof S.idRes> | null> {
  const { userId: updaterId } = userObj;
  const { id, ...rest } = params;

  // 前置校验
  const row = await onGet({ id }, userObj);
  preventEmpty(row);

  if (params.parentId !== undefined && params.parentId !== row.parentId) {
    await preventMissingParent(params.parentId);
  }
  preventSelfParent(id, params.parentId);
  await preventCircularParent(id, params.parentId);
  await preventDisable(id, row.isEnabled, params.isEnabled);

  const updateData = {
    ...rest,
    updaterId,
  };

  const updatedId = await departmentRepository.onUpdate(id, updateData);
  await invalidateAuthCache();
  return updatedId;
}

async function onDelete(
  params: FromSchema<typeof S.deleteReq>,
  userObj: UserObj,
): Promise<FromSchema<typeof S.idRes> | null> {
  if (!userObj?.userId) {
    throw new BusinessError(BusinessErrorCode.NOT_AUTHENTICATED);
  }
  const { id } = params;
  if (id === undefined) return null;

  // 前置校验
  const row = await onGet({ id }, userObj);
  preventEmpty(row);

  // 引用与状态由同一条 UPDATE 校验，不能依赖前置查询保护并发。
  const deletedId = await departmentRepository.onDelete(id, userObj.userId);
  await invalidateAuthCache();
  return deletedId;
}

async function onDeleteWithUndo(
  params: FromSchema<typeof DepartmentDeleteWithUndoReq>,
  user: UserObj,
): Promise<FromSchema<typeof DepartmentDeleteWithUndoRes>> {
  if (!user || !Number.isSafeInteger(user.userId) || user.userId <= 0)
    throw new BusinessError(BusinessErrorCode.NOT_AUTHENTICATED);
  if (!(await can(user, 'delete', 'admin.system.department')))
    throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
  const deleted = await departmentRepository.onDeleteWithUndo(
    params.id,
    params.expectedUpdateTimeUtc,
    user.userId,
  );
  await invalidateAuthCache();
  return {
    resourceType: 'department' as const,
    ...deleted,
    undoExpiresTimeUtc: deleted.expectedDeletedTimeUtc + SOFT_DELETE_UNDO_WINDOW_MS,
  } satisfies SoftDeleteUndoReceipt;
}

async function onGet(
  params: FromSchema<typeof S.getReq>,
  _userObj?: UserObj,
): Promise<FromSchema<typeof S.getRes> | null> {
  const { id } = params;
  const row = await departmentRepository.findById(id);
  preventEmpty(row);
  return row;
}

type DepartmentTreeItem = DepartmentVOLike & { children: DepartmentTreeItem[] };
async function onTree(
  _params: FromSchema<typeof treeReq>,
  _userObj: UserObj,
): Promise<DepartmentTreeItem[]> {
  return buildTree(await departmentRepository.getTreeData());
}

const treeApi = {
  req: treeReq,
  res: treeRes,
  pathInfo: {
    path: '/tree',
    method: 'post',
    summary: '获取树形部门列表',
  } as const,
  adapter: bodyUserAdapter,
  service: onTree,
  permission: { action: 'read' },
} satisfies API;

const crud = createCrudApis(S, {
  get: { summary: '获取部门信息', handler: onGet, adapter: bodyUserAdapter },
  listAll: { summary: '获取所有部门（不分页）', handler: onListAll, adapter: bodyUserAdapter },
  list: { summary: '获取部门列表', handler: onList, adapter: bodyUserAdapter },
  add: { summary: '添加部门', handler: onAdd },
  update: { summary: '更新部门', handler: onUpdate },
  delete: { summary: '删除部门', handler: onDelete, adapter: bodyUserAdapter },
  deleteWithUndo: { summary: '删除部门并返回短时撤销收据', handler: onDeleteWithUndo },
});

// Preserve the existing OpenAPI route order.
export default {
  listAll: crud.listAll,
  list: crud.list,
  add: crud.add,
  delete: crud.delete,
  deleteWithUndo: crud.deleteWithUndo,
  update: crud.update,
  get: crud.get,
  tree: treeApi,
};
