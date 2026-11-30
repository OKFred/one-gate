import {
  IndexVO,
  DepartmentVO,
  DepartmentListVO,
  DepartmentAddVO,
  DepartmentUpdateVO,
  DepartmentListKeys,
  DepartmentDetailKeys,
  DepartmentGetKeys,
  DepartmentDeleteKeys,
  DepartmentAddKeys,
  DepartmentUpdateKeys,
  DepartmentSortableKeys,
  type DepartmentPOLike,
  type DepartmentVOLike,
  type DepartmentAddVOLike,
  type DepartmentUpdateVOLike,
  type DepartmentDeleteVOLike,
  type DepartmentGetVOLike,
  DepartmentBaseVO,
  DepartmentDeleteWithUndoReq,
  DepartmentDeleteWithUndoRes,
} from "./model";
import type { FromSchema, JSONSchema } from "json-schema-to-ts";
import type { UserObj, RequiredKeys } from "@hodor/core/types/app";
import {
  listAllReqBase,
  listReqBase,
  listResponseWrapper,
  orderByWrapper,
} from "@hodor/core/middleware/encapsulation/common.schema";
import { bodyUserAdapter } from "@hodor/core/middleware/encapsulation/adapter";
import type { API } from "@hodor/core/middleware/encapsulation";
import { invalidateAuthCache } from "@hodor/core/middleware/auth/cache-invalidation";
import { can } from "@hodor/core/middleware/auth/permission";
import { SOFT_DELETE_UNDO_WINDOW_MS } from "@hodor/core/db/soft-delete";
import type { SoftDeleteUndoReceipt } from "@hodor/core/db/recycle-bin";
import {
  BusinessError,
  BusinessErrorCode,
} from "@hodor/core/middleware/errorHandler/businessError/index";
import {
  preventMissingParent,
  preventSelfParent,
  preventCircularParent,
  preventDisable,
} from "./prevention";
import { preventEmpty } from "@hodor/core/middleware/auth/prevention";
import { departmentRepository } from "./repository";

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
} from "./hierarchy";
export {
  listDeletedDepartments,
  restoreDeletedDepartment,
  undoDeletedDepartment,
  purgeDeletedDepartment,
} from "./soft-delete";

const listAllReq = {
  type: "object",
  properties: {
    ...listAllReqBase,
    isEnabled: DepartmentVO["isEnabled"],
    orderBy: orderByWrapper<(keyof DepartmentPOLike)[]>(DepartmentSortableKeys),
  },
  required: [],
  additionalProperties: false,
} as const satisfies JSONSchema;
const listAllRes = {
  type: "array",
  items: {
    type: "object",
    properties: {
      ...IndexVO,
      ...DepartmentBaseVO,
      updateTimeUtc: DepartmentVO.updateTimeUtc,
    },
    required: [...DepartmentGetKeys, "updateTimeUtc"],
    additionalProperties: false,
  },
} as const satisfies JSONSchema;
async function onListAll(
  params: FromSchema<typeof listAllReq>,
  _userObj?: UserObj
): Promise<FromSchema<typeof listAllRes>> {
  return await departmentRepository.findAll(params);
}
const listAllApi = {
  req: listAllReq,
  res: listAllRes,
  pathInfo: {
    path: "/listAll",
    method: "post",
    summary: "获取所有部门（不分页）",
  } as const,
  adapter: bodyUserAdapter,
  service: onListAll,
  permission: { action: "read" },
} satisfies API;

const listReq = {
  type: "object",
  properties: {
    ...listReqBase,
    isEnabled: DepartmentVO["isEnabled"],
    parentId: { ...{ ...IndexVO.id, description: "父部门ID" } },
    orderBy: orderByWrapper<(keyof DepartmentPOLike)[]>(DepartmentSortableKeys),
  },
  required: [],
  additionalProperties: false,
} as const satisfies JSONSchema;
const listRes = {
  ...listResponseWrapper<RequiredKeys<DepartmentPOLike>[]>(
    {
      ...DepartmentListVO,
    },
    [...DepartmentListKeys]
  ),
} as const satisfies JSONSchema;
async function onList(
  params: FromSchema<typeof listReq>,
  _userObj?: UserObj
): Promise<FromSchema<typeof listRes>> {
  const { orderBy = "id", descend = true, pageNo = 1, pageSize = 10 } = params;
  const finalPageSize = pageSize > 1000 ? 1000 : pageSize;

  const { total, list } = await departmentRepository.findPage({
    keyword: params.keyword,
    isEnabled: params.isEnabled,
    orderBy,
    descend,
    pageNo,
    pageSize: finalPageSize,
  });

  const totalPage = Math.ceil(total / finalPageSize);
  return {
    total,
    totalPage,
    currentPage: pageNo,
    pageSize: finalPageSize,
    list,
  };
}
const listApi = {
  req: listReq,
  res: listRes,
  pathInfo: {
    path: "/list",
    method: "post",
    summary: "获取部门列表",
  } as const,
  adapter: bodyUserAdapter,
  service: onList,
  permission: { action: "read" },
} satisfies API;

const addReq = {
  type: "object",
  properties: {
    ...DepartmentAddVO,
  } satisfies Partial<Record<keyof DepartmentAddVOLike, JSONSchema>>,
  required: [
    ...DepartmentAddKeys,
  ] as const satisfies RequiredKeys<DepartmentAddVOLike>[],
  additionalProperties: false,
} as const satisfies JSONSchema;
const addRes = {
  ...IndexVO["id"],
} as const satisfies JSONSchema;
async function onAdd(
  params: FromSchema<typeof addReq>,
  userObj: UserObj
): Promise<FromSchema<typeof addRes> | null> {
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
const addApi = {
  req: addReq,
  res: addRes,
  pathInfo: {
    path: "/add",
    method: "post",
    summary: "添加部门",
  } as const,
  adapter: bodyUserAdapter,
  service: onAdd,
  permission: { action: "add" },
} satisfies API;

const updateReq = {
  type: "object",
  properties: {
    ...DepartmentUpdateVO,
  },
  required: [
    ...DepartmentUpdateKeys,
  ] as const satisfies RequiredKeys<DepartmentUpdateVOLike>[],
  additionalProperties: false,
} as const satisfies JSONSchema;
const updateRes = {
  ...IndexVO["id"],
} as const satisfies JSONSchema;
async function onUpdate(
  params: FromSchema<typeof updateReq>,
  userObj: UserObj
): Promise<FromSchema<typeof updateRes> | null> {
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
const updateApi = {
  req: updateReq,
  res: updateRes,
  pathInfo: {
    path: "/update",
    method: "post",
    summary: "更新部门",
  } as const,
  adapter: bodyUserAdapter,
  service: onUpdate,
  permission: { action: "edit" },
} satisfies API;

const deleteReq = {
  type: "object",
  properties: {
    ...IndexVO,
  },
  required: [
    ...DepartmentDeleteKeys,
  ] as const satisfies RequiredKeys<DepartmentDeleteVOLike>[],
  additionalProperties: false,
} as const satisfies JSONSchema;
const deleteRes = {
  ...IndexVO["id"],
} as const satisfies JSONSchema;
async function onDelete(
  params: FromSchema<typeof deleteReq>,
  userObj: UserObj
): Promise<FromSchema<typeof deleteRes> | null> {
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
const deleteApi = {
  req: deleteReq,
  res: deleteRes,
  pathInfo: {
    path: "/delete",
    method: "post",
    summary: "删除部门",
  } as const,
  adapter: bodyUserAdapter,
  service: onDelete,
  permission: { action: "delete" },
} satisfies API;

async function onDeleteWithUndo(
  params: FromSchema<typeof DepartmentDeleteWithUndoReq>,
  user: UserObj
): Promise<FromSchema<typeof DepartmentDeleteWithUndoRes>> {
  if (!user || !Number.isSafeInteger(user.userId) || user.userId <= 0)
    throw new BusinessError(BusinessErrorCode.NOT_AUTHENTICATED);
  if (!(await can(user, "delete", "admin.system.department")))
    throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
  const deleted = await departmentRepository.onDeleteWithUndo(
    params.id,
    params.expectedUpdateTimeUtc,
    user.userId
  );
  await invalidateAuthCache();
  return {
    resourceType: "department" as const,
    ...deleted,
    undoExpiresTimeUtc:
      deleted.expectedDeletedTimeUtc + SOFT_DELETE_UNDO_WINDOW_MS,
  } satisfies SoftDeleteUndoReceipt;
}

const deleteWithUndoApi = {
  req: DepartmentDeleteWithUndoReq,
  res: DepartmentDeleteWithUndoRes,
  pathInfo: {
    path: "/deleteWithUndo",
    method: "post",
    summary: "删除部门并返回短时撤销收据",
  },
  adapter: bodyUserAdapter,
  service: onDeleteWithUndo,
  permission: { action: "delete" },
} satisfies API;

const getReq = {
  type: "object",
  properties: {
    ...IndexVO,
  },
  required: [
    ...DepartmentGetKeys,
  ] as const satisfies RequiredKeys<DepartmentGetVOLike>[],
  additionalProperties: false,
} as const satisfies JSONSchema;
const getRes = {
  type: "object",
  properties: {
    ...DepartmentVO,
  },
  required: [
    ...DepartmentDetailKeys,
  ] as const satisfies RequiredKeys<DepartmentVOLike>[],
  additionalProperties: false,
} as const satisfies JSONSchema;
async function onGet(
  params: FromSchema<typeof getReq>,
  _userObj?: UserObj
): Promise<FromSchema<typeof getRes> | null> {
  const { id } = params;
  const row = await departmentRepository.findById(id);
  preventEmpty(row);
  return row;
}
const getApi = {
  req: getReq,
  res: getRes,
  pathInfo: {
    path: "/get",
    method: "post",
    summary: "获取部门信息",
  } as const,
  adapter: bodyUserAdapter,
  service: onGet,
  permission: { action: "read" },
} satisfies API;

const treeReq = {
  type: "object",
  properties: {},
  required: [],
  additionalProperties: false,
} as const satisfies JSONSchema;
// 定义递归类型用于树形结构
type DepartmentTreeItem = DepartmentVOLike & {
  children: DepartmentTreeItem[];
};
const departmentTreeItemSchema: JSONSchema = {
  type: "object",
  properties: {
    ...DepartmentVO,
    children: {
      type: "array",
      items: {
        properties: {
          ...DepartmentVO,
          children: { type: "array" },
        },
      }, // 递归引用自身
    },
  },
  required: [...DepartmentDetailKeys, "children"],
  additionalProperties: false,
};
const treeRes = {
  type: "array",
  items: departmentTreeItemSchema,
} as const satisfies JSONSchema;
async function onTree(
  _params: FromSchema<typeof treeReq>,
  _userObj: UserObj
): Promise<DepartmentTreeItem[]> {
  // 获取所有部门
  const allDepartments = await departmentRepository.getTreeData();

  // 递归构建树形结构
  function buildDepartmentTree(
    data: typeof allDepartments,
    parentId: number | null = null
  ): DepartmentTreeItem[] {
    return data
      .filter((item) => item.parentId === parentId)
      .map((item) => ({
        ...item,
        children: buildDepartmentTree(data, item.id),
      }));
  }

  const departmentTree = buildDepartmentTree(allDepartments);
  return departmentTree;
}

const treeApi = {
  req: treeReq,
  res: treeRes,
  pathInfo: {
    path: "/tree",
    method: "post",
    summary: "获取树形部门列表",
  } as const,
  adapter: bodyUserAdapter,
  service: onTree,
  permission: { action: "read" },
} satisfies API;

export default {
  listAll: listAllApi,
  list: listApi,
  add: addApi,
  delete: deleteApi,
  deleteWithUndo: deleteWithUndoApi,
  update: updateApi,
  get: getApi,
  tree: treeApi,
};
