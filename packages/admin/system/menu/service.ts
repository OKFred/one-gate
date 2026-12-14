import { buildTree } from '../shared/tree';
import { schemas as S, treeReq, treeRes } from './model';
import { createCrudApis, readPage } from '@hodor/core/middleware/encapsulation/crud';
import type { FromSchema } from 'json-schema-to-ts';
import type { UserObj } from '@hodor/core/types/app';

import { bodyUserAdapter } from '@hodor/core/middleware/encapsulation/adapter';
import type { API } from '@hodor/core/middleware/encapsulation';
import {
  preventMissingParent,
  preventSelfParent,
  preventCircularParent,
  preventDeleteWithChildren,
  preventDisableWithEnabledChildren,
} from './prevention';
import { preventEmpty } from '@hodor/core/middleware/auth/prevention';
import { utils as rolePermissionUtils } from '../role_permission/service';
import { menuRepository } from './repository';

async function onListAll(
  params: FromSchema<typeof S.listAllReq>,
): Promise<FromSchema<typeof S.listAllRes>> {
  return await menuRepository.findAll(params);
}

async function onList(params: FromSchema<typeof S.listReq>): Promise<FromSchema<typeof S.listRes>> {
  return readPage(params, (page) =>
    menuRepository.findPage({
      keyword: params.keyword,
      isEnabled: params.isEnabled,
      business: params.business,
      ...page,
    }),
  );
}

async function onAdd(
  params: FromSchema<typeof S.addReq>,
  userObj: UserObj,
): Promise<FromSchema<typeof S.idRes> | null> {
  const { userId: creatorId } = userObj;
  const { parentId } = params;

  // 前置校验
  await preventMissingParent(parentId);

  const insertedId = await menuRepository.onInsert({
    ...params,
    business: params.business ?? '',
    creatorId,
  });

  return insertedId;
}

async function onUpdate(
  params: FromSchema<typeof S.updateReq>,
  userObj: UserObj,
): Promise<FromSchema<typeof S.idRes> | null> {
  const { userId: updaterId } = userObj;
  const { id, business, ...rest } = params;

  // 获取当前菜单记录，用于前置校验
  const currentMenu = await menuRepository.findById(id);
  preventEmpty(currentMenu);

  // 前置校验
  preventSelfParent(id, rest.parentId);
  await preventMissingParent(rest.parentId);
  await preventCircularParent(id, rest.parentId);
  if (currentMenu.isEnabled !== undefined) {
    await preventDisableWithEnabledChildren(id, currentMenu.isEnabled, rest.isEnabled);
  }

  const updateData = {
    ...rest,
    ...(business !== undefined ? { business: business ?? '' } : {}),
    updaterId,
  };

  const updatedId = await menuRepository.onUpdate(id, updateData);
  return updatedId;
}

async function onDelete(
  params: FromSchema<typeof S.deleteReq>,
): Promise<FromSchema<typeof S.idRes> | null> {
  const { id } = params;
  if (id === undefined) return null;

  // 前置校验
  await preventDeleteWithChildren(id);

  const deletedId = await menuRepository.onDelete(id);
  return deletedId;
}

async function onGet(
  params: FromSchema<typeof S.getReq>,
): Promise<FromSchema<typeof S.getRes> | null> {
  const { id } = params;
  const row = await menuRepository.findById(id);
  preventEmpty(row);
  return row;
}

async function onTree(
  params: FromSchema<typeof treeReq>,
  userObj: UserObj,
): Promise<FromSchema<typeof treeRes> | null> {
  const { roleArr, isSuperAdmin } = userObj;
  const roleIds = (roleArr || []).map((r) => r.value);
  // 获取所有菜单
  const { showAll } = params;
  const allMenus = await menuRepository.getTreeMenus(showAll);

  if (isSuperAdmin) return buildTree(allMenus);
  if (userObj.profile) await userObj.ensureLoaded();
  const permissions = userObj.profile
    ? userObj.permissions
    : await rolePermissionUtils.getPermissionsByRoleIds(roleIds);
  const codes = new Set(permissions.map((permission) => permission.code));

  // Children cannot escape a denied parent. Keep folders only if a visible child remains.
  return buildTree(allMenus, (menu, children) =>
    menu.business ? codes.has(menu.business + ':read') : children.length > 0,
  );
}

const treeApi = {
  req: treeReq,
  res: treeRes,
  pathInfo: {
    path: '/tree',
    method: 'post',
    summary: '获取树形菜单',
  } as const,
  adapter: bodyUserAdapter,
  service: onTree,
  permission: false, // 所有登录用户均可调用，菜单可见性由 onTree 内部根据权限过滤
} satisfies API;

/** 获取菜单的直接子菜单列表 */
async function getChildMenus(menuId: number) {
  return await menuRepository.getChildMenus(menuId);
}

/** @description 获取所有菜单列表 */
async function getAllMenus(
  isEnabled?: boolean,
): Promise<{ name: string; id: number; parentId: number | null }[]> {
  return await menuRepository.getAllMenus(isEnabled);
}

/** @description 获取子孙菜单的列表 */
async function getDescendantMenus(
  menuId: number,
): Promise<{ name: string; id: number; parentId: number | null }[] | null> {
  if (!menuId) return null;
  const allMenus = await getAllMenus();
  const thisMenu = allMenus.find((m) => m.id === menuId);
  if (!thisMenu) return null;
  // 递归查找子孙菜单
  function findSubMenus(id: number): typeof allMenus {
    const result: typeof allMenus = [];
    for (const m of allMenus) {
      if (m.parentId === id) {
        result.push(m);
        result.push(...findSubMenus(m.id));
      }
    }
    return result;
  }
  return findSubMenus(menuId);
}

/** 获取菜单的直接启用子菜单数量 */
async function countEnabledChildMenus(menuId: number): Promise<number> {
  return await menuRepository.countEnabledChildMenus(menuId);
}

export const utils = {
  getChildMenus,
  countEnabledChildMenus,
  getAllMenus,
  getDescendantMenus,
};

export default createCrudApis(S, {
  get: { summary: '获取菜单信息', handler: onGet },
  listAll: { summary: '获取所有菜单（不分页）', handler: onListAll },
  list: { summary: '获取菜单列表', handler: onList },
  add: { summary: '添加菜单', handler: onAdd },
  update: { summary: '更新菜单', handler: onUpdate },
  delete: { summary: '删除菜单', handler: onDelete },
  extra: { tree: treeApi },
});
