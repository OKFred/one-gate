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
  ExpenseRecordPO,
  ExpenseRecordAddVO,
  ExpenseRecordUpdateVO,
  type ExpenseRecordPOLike,
} from "../model.js";
import { buildPageResponse, getActor } from "./shared.js";

const expenseListReq = {
  type: "object",
  properties: {
    ...listReqBase,
    expenseCategory: ExpenseRecordPO["expenseCategory"],
    orderBy: orderByWrapper<(keyof ExpenseRecordPOLike)[]>([
      "id",
      "amount",
      "expenseDateUtc",
    ]),
  },
  additionalProperties: false,
} as const satisfies JSONSchema;

const expenseListRes = {
  ...listResponseWrapper<RequiredKeys<ExpenseRecordPOLike>[]>(
    { ...ExpenseRecordPO },
    [
      "id",
      "expenseCategory",
      "amount",
      "expenseDateUtc",
      "creatorId",
      "createTimeUtc",
    ]
  ),
} as const satisfies JSONSchema;

async function onExpenseList(
  params: FromSchema<typeof expenseListReq>,
  userObj: UserObj
) {
  const { userId } = getActor(userObj);
  const { total, list } = await financialRepository.findExpensePage({
    ...params,
    creatorId: userId,
  });
  return buildPageResponse(list, total, params.pageNo, params.pageSize);
}

export const expenseListApi = {
  req: expenseListReq,
  res: expenseListRes,
  pathInfo: { path: "/expense/list", method: "post", summary: "支出记录列表" },
  adapter: bodyUserAdapter,
  service: onExpenseList,
  permission: { action: "read" },
} satisfies API;

const expenseAddReq = {
  type: "object",
  properties: { ...ExpenseRecordAddVO },
  required: ["expenseCategory", "amount", "expenseDateUtc"],
  additionalProperties: false,
} as const satisfies JSONSchema;

const expenseAddRes = {
  type: "object",
  properties: { id: IndexVO["id"] },
  required: ["id"],
  additionalProperties: false,
} as const satisfies JSONSchema;

async function onExpenseAdd(
  params: FromSchema<typeof expenseAddReq>,
  userObj: UserObj
) {
  const { userId, userName } = getActor(userObj);
  const res = await financialRepository.insertExpense({
    ...params,
    payee: params.payee ?? null,
    paymentMethod: params.paymentMethod ?? null,
    remark: params.remark ?? null,
    dataTaskId: params.dataTaskId ?? null,
    creatorId: userId,
    creatorName: userName,
    updaterId: userId,
    updaterName: userName,
  });
  return { id: res.id };
}

export const expenseAddApi = {
  req: expenseAddReq,
  res: expenseAddRes,
  pathInfo: { path: "/expense/add", method: "post", summary: "新增支出记录" },
  adapter: bodyUserAdapter,
  service: onExpenseAdd,
  permission: { action: "add" },
} satisfies API;

const expenseUpdateReq = {
  type: "object",
  properties: { ...ExpenseRecordUpdateVO },
  required: ["id"],
  additionalProperties: false,
} as const satisfies JSONSchema;

const expenseUpdateRes = {
  type: "object",
  properties: { success: { type: "boolean" } },
  required: ["success"],
  additionalProperties: false,
} as const satisfies JSONSchema;

async function onExpenseUpdate(
  params: FromSchema<typeof expenseUpdateReq>,
  userObj: UserObj
) {
  const { userId, userName } = getActor(userObj);
  const { id, ...data } = params;
  await financialRepository.updateExpense(userId, id, {
    ...data,
    updaterId: userId,
    updaterName: userName,
  });
  return { success: true };
}

export const expenseUpdateApi = {
  req: expenseUpdateReq,
  res: expenseUpdateRes,
  pathInfo: {
    path: "/expense/update",
    method: "post",
    summary: "更新支出记录",
  },
  adapter: bodyUserAdapter,
  service: onExpenseUpdate,
  permission: { action: "edit" },
} satisfies API;

const expenseDeleteReq = {
  type: "object",
  properties: { id: IndexVO["id"] },
  required: ["id"],
  additionalProperties: false,
} as const satisfies JSONSchema;

const expenseDeleteRes = {
  type: "object",
  properties: { success: { type: "boolean" } },
  required: ["success"],
  additionalProperties: false,
} as const satisfies JSONSchema;

async function onExpenseDelete(
  params: FromSchema<typeof expenseDeleteReq>,
  userObj: UserObj
) {
  await financialRepository.deleteExpense(getActor(userObj).userId, params.id);
  return { success: true };
}

export const expenseDeleteApi = {
  req: expenseDeleteReq,
  res: expenseDeleteRes,
  pathInfo: {
    path: "/expense/delete",
    method: "post",
    summary: "删除支出记录",
  },
  adapter: bodyUserAdapter,
  service: onExpenseDelete,
  permission: { action: "delete" },
} satisfies API;
