import type { FromSchema, JSONSchema } from "json-schema-to-ts";
import type { UserObj, RequiredKeys } from "@hodor/core/types/app";
import {
  listReqBase,
  listResponseWrapper,
  orderByWrapper,
} from "@hodor/core/middleware/encapsulation/common.schema";
import { bodyUserAdapter } from "@hodor/core/middleware/encapsulation/adapter";
import type { API } from "@hodor/core/middleware/encapsulation";
import { financialRepository } from "../repository.js";
import {
  IndexVO,
  IncomeRecordPO,
  IncomeRecordAddVO,
  IncomeRecordUpdateVO,
  type IncomeRecordPOLike,
} from "../model.js";
import { buildPageResponse, getActor } from "./shared.js";

const incomeListReq = {
  type: "object",
  properties: {
    ...listReqBase,
    sourceCategory: IncomeRecordPO["sourceCategory"],
    orderBy: orderByWrapper<(keyof IncomeRecordPOLike)[]>([
      "id",
      "amount",
      "incomeDateUtc",
    ]),
  },
  additionalProperties: false,
} as const satisfies JSONSchema;

const incomeListRes = {
  ...listResponseWrapper<RequiredKeys<IncomeRecordPOLike>[]>(
    { ...IncomeRecordPO },
    [
      "id",
      "sourceCategory",
      "amount",
      "incomeDateUtc",
      "creatorId",
      "createTimeUtc",
    ]
  ),
} as const satisfies JSONSchema;

async function onIncomeList(
  params: FromSchema<typeof incomeListReq>,
  userObj: UserObj
) {
  const { userId } = getActor(userObj);
  const { total, list } = await financialRepository.findIncomePage({
    ...params,
    creatorId: userId,
  });
  return buildPageResponse(list, total, params.pageNo, params.pageSize);
}

export const incomeListApi = {
  req: incomeListReq,
  res: incomeListRes,
  pathInfo: { path: "/income/list", method: "post", summary: "收入记录列表" },
  adapter: bodyUserAdapter,
  service: onIncomeList,
  permission: { action: "read" },
} satisfies API;

const incomeAddReq = {
  type: "object",
  properties: { ...IncomeRecordAddVO },
  required: ["sourceCategory", "amount", "incomeDateUtc"],
  additionalProperties: false,
} as const satisfies JSONSchema;

const incomeAddRes = {
  type: "object",
  properties: { id: IndexVO["id"] },
  required: ["id"],
  additionalProperties: false,
} as const satisfies JSONSchema;

async function onIncomeAdd(
  params: FromSchema<typeof incomeAddReq>,
  userObj: UserObj
) {
  const { userId, userName } = getActor(userObj);
  const res = await financialRepository.insertIncome({
    ...params,
    payer: params.payer ?? null,
    remark: params.remark ?? null,
    dataTaskId: params.dataTaskId ?? null,
    creatorId: userId,
    creatorName: userName,
    updaterId: userId,
    updaterName: userName,
  });
  return { id: res.id };
}

export const incomeAddApi = {
  req: incomeAddReq,
  res: incomeAddRes,
  pathInfo: { path: "/income/add", method: "post", summary: "新增收入记录" },
  adapter: bodyUserAdapter,
  service: onIncomeAdd,
  permission: { action: "add" },
} satisfies API;

const incomeUpdateReq = {
  type: "object",
  properties: { ...IncomeRecordUpdateVO },
  required: ["id"],
  additionalProperties: false,
} as const satisfies JSONSchema;

const incomeUpdateRes = {
  type: "object",
  properties: { success: { type: "boolean" } },
  required: ["success"],
  additionalProperties: false,
} as const satisfies JSONSchema;

async function onIncomeUpdate(
  params: FromSchema<typeof incomeUpdateReq>,
  userObj: UserObj
) {
  const { userId, userName } = getActor(userObj);
  const { id, ...data } = params;
  await financialRepository.updateIncome(userId, id, {
    ...data,
    updaterId: userId,
    updaterName: userName,
  });
  return { success: true };
}

export const incomeUpdateApi = {
  req: incomeUpdateReq,
  res: incomeUpdateRes,
  pathInfo: { path: "/income/update", method: "post", summary: "更新收入记录" },
  adapter: bodyUserAdapter,
  service: onIncomeUpdate,
  permission: { action: "edit" },
} satisfies API;

const incomeDeleteReq = {
  type: "object",
  properties: { id: IndexVO["id"] },
  required: ["id"],
  additionalProperties: false,
} as const satisfies JSONSchema;

const incomeDeleteRes = {
  type: "object",
  properties: { success: { type: "boolean" } },
  required: ["success"],
  additionalProperties: false,
} as const satisfies JSONSchema;

async function onIncomeDelete(
  params: FromSchema<typeof incomeDeleteReq>,
  userObj: UserObj
) {
  await financialRepository.deleteIncome(getActor(userObj).userId, params.id);
  return { success: true };
}

export const incomeDeleteApi = {
  req: incomeDeleteReq,
  res: incomeDeleteRes,
  pathInfo: { path: "/income/delete", method: "post", summary: "删除收入记录" },
  adapter: bodyUserAdapter,
  service: onIncomeDelete,
  permission: { action: "delete" },
} satisfies API;
