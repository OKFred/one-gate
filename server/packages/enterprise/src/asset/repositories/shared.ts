import {
  BusinessError,
  BusinessErrorCode,
} from "@hodor/core/middleware/errorHandler/businessError";
import type { TenantContext } from "../../tenant/context";

export function human(ctx: TenantContext): number {
  if (ctx.principal.kind !== "user")
    throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
  return ctx.principal.userId;
}

export function pages<T>(
  list: T[],
  total: number,
  pageNo: number,
  pageSize: number
) {
  return {
    list,
    total,
    totalPage: Math.ceil(total / pageSize),
    currentPage: pageNo,
    pageSize,
  };
}

export function pagination(input: { pageNo?: number; pageSize?: number }) {
  return {
    pageNo: input.pageNo ?? 1,
    pageSize: Math.min(input.pageSize ?? 20, 100),
  };
}
