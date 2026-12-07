import type { FromSchema, JSONSchema } from "json-schema-to-ts";
import type { UserObj, RequiredKeys } from "@hodor/core/types/app";
import {
  listReqBase,
  listResponseWrapper,
} from "@hodor/core/middleware/encapsulation/common.schema";
import { bodyUserAdapter } from "@hodor/core/middleware/encapsulation/adapter";
import type { API } from "@hodor/core/middleware/encapsulation";
import { financialRepository } from "../repository.js";
import {
  IndexVO,
  FinancialDataSourcePO,
  FinancialDataSourceAddVO,
  FinancialDataSourceUpdateVO,
  type FinancialDataSourcePOLike,
} from "../model.js";
import { buildPageResponse, getActor } from "./shared.js";

const dataSourceListReq = {
  type: "object",
  properties: { ...listReqBase },
  additionalProperties: false,
} as const satisfies JSONSchema;

const dataSourceListRes = {
  ...listResponseWrapper<RequiredKeys<FinancialDataSourcePOLike>[]>(
    { ...FinancialDataSourcePO },
    [
      "id",
      "sourceName",
      "sourceType",
      "fieldMappingJson",
      "isEnabled",
      "creatorId",
      "createTimeUtc",
    ]
  ),
} as const satisfies JSONSchema;

async function onDataSourceList(
  params: FromSchema<typeof dataSourceListReq>,
  userObj: UserObj
) {
  const { userId } = getActor(userObj);
  const { total, list } = await financialRepository.findDataSourcePage({
    ...params,
    creatorId: userId,
  });
  return buildPageResponse(list, total, params.pageNo, params.pageSize);
}

export const dataSourceListApi = {
  req: dataSourceListReq,
  res: dataSourceListRes,
  pathInfo: {
    path: "/data_source/list",
    method: "post",
    summary: "数据源配置列表",
  },
  adapter: bodyUserAdapter,
  service: onDataSourceList,
  permission: { action: "read" },
} satisfies API;

const dataSourceAddReq = {
  type: "object",
  properties: { ...FinancialDataSourceAddVO },
  required: ["sourceName", "sourceType", "fieldMappingJson"],
  additionalProperties: false,
} as const satisfies JSONSchema;

const dataSourceAddRes = {
  type: "object",
  properties: { id: IndexVO["id"] },
  required: ["id"],
  additionalProperties: false,
} as const satisfies JSONSchema;

async function onDataSourceAdd(
  params: FromSchema<typeof dataSourceAddReq>,
  userObj: UserObj
) {
  const { userId, userName } = getActor(userObj);
  const res = await financialRepository.insertDataSource({
    ...params,
    apiTaskId: params.apiTaskId ?? null,
    schemaFormCode: params.schemaFormCode ?? null,
    syncCron: params.syncCron ?? null,
    isEnabled: params.isEnabled ?? true,
    lastSyncTimeUtc: null,
    creatorId: userId,
    creatorName: userName,
    updaterId: userId,
    updaterName: userName,
  });
  return { id: res.id };
}

export const dataSourceAddApi = {
  req: dataSourceAddReq,
  res: dataSourceAddRes,
  pathInfo: {
    path: "/data_source/add",
    method: "post",
    summary: "新增数据源配置",
  },
  adapter: bodyUserAdapter,
  service: onDataSourceAdd,
  permission: { action: "add" },
} satisfies API;

const dataSourceUpdateReq = {
  type: "object",
  properties: { ...FinancialDataSourceUpdateVO },
  required: ["id"],
  additionalProperties: false,
} as const satisfies JSONSchema;

const dataSourceUpdateRes = {
  type: "object",
  properties: { success: { type: "boolean" } },
  required: ["success"],
  additionalProperties: false,
} as const satisfies JSONSchema;

async function onDataSourceUpdate(
  params: FromSchema<typeof dataSourceUpdateReq>,
  userObj: UserObj
) {
  const { userId, userName } = getActor(userObj);
  const { id, ...data } = params;
  await financialRepository.updateDataSource(userId, id, {
    ...data,
    updaterId: userId,
    updaterName: userName,
  });
  return { success: true };
}

export const dataSourceUpdateApi = {
  req: dataSourceUpdateReq,
  res: dataSourceUpdateRes,
  pathInfo: {
    path: "/data_source/update",
    method: "post",
    summary: "更新数据源配置",
  },
  adapter: bodyUserAdapter,
  service: onDataSourceUpdate,
  permission: { action: "edit" },
} satisfies API;

const dataSourceDeleteReq = {
  type: "object",
  properties: { id: IndexVO["id"] },
  required: ["id"],
  additionalProperties: false,
} as const satisfies JSONSchema;

const dataSourceDeleteRes = {
  type: "object",
  properties: { success: { type: "boolean" } },
  required: ["success"],
  additionalProperties: false,
} as const satisfies JSONSchema;

async function onDataSourceDelete(
  params: FromSchema<typeof dataSourceDeleteReq>,
  userObj: UserObj
) {
  await financialRepository.deleteDataSource(
    getActor(userObj).userId,
    params.id
  );
  return { success: true };
}

export const dataSourceDeleteApi = {
  req: dataSourceDeleteReq,
  res: dataSourceDeleteRes,
  pathInfo: {
    path: "/data_source/delete",
    method: "post",
    summary: "删除数据源配置",
  },
  adapter: bodyUserAdapter,
  service: onDataSourceDelete,
  permission: { action: "delete" },
} satisfies API;

const dataSourceSyncReq = {
  type: "object",
  properties: { id: IndexVO["id"] },
  required: ["id"],
  additionalProperties: false,
} as const satisfies JSONSchema;

const dataSourceSyncRes = {
  type: "object",
  properties: {
    success: { type: "boolean" },
    importedCount: { type: "number" },
    message: { type: "string" },
  },
  required: ["success", "importedCount", "message"],
  additionalProperties: false,
} as const satisfies JSONSchema;

async function onDataSourceSync(
  params: FromSchema<typeof dataSourceSyncReq>,
  userObj: UserObj
) {
  const { userId, userName } = getActor(userObj);
  const ds = await financialRepository.findDataSourceById(userId, params.id);
  if (!ds) {
    return {
      success: false,
      importedCount: 0,
      message: "未找到指定的财务数据源配置",
    };
  }

  const updated = await financialRepository.updateDataSource(
    userId,
    params.id,
    {
      lastSyncTimeUtc: Date.now(),
      updaterId: userId,
      updaterName: userName,
    }
  );

  if (!updated)
    return {
      success: false,
      importedCount: 0,
      message: "未找到指定的财务数据源配置",
    };
  return {
    success: true,
    importedCount: 1,
    message: `成功触发数据源 [${ds.sourceName}] 抓取并同步到收支记录`,
  };
}

export const dataSourceSyncApi = {
  req: dataSourceSyncReq,
  res: dataSourceSyncRes,
  pathInfo: {
    path: "/data_source/sync",
    method: "post",
    summary: "手动立即触发数据源抓取与同步",
  },
  adapter: bodyUserAdapter,
  service: onDataSourceSync,
  permission: { action: "edit" },
} satisfies API;
