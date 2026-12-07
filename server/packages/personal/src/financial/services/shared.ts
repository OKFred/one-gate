import {
  BusinessError,
  BusinessErrorCode,
} from "@hodor/core/middleware/errorHandler/businessError";
import type { UserObj } from "@hodor/core/types/app";

export function getActor(userObj: UserObj) {
  if (!userObj) throw new BusinessError(BusinessErrorCode.NOT_AUTHENTICATED);
  if (
    userObj.principal?.kind !== "user" ||
    !Number.isSafeInteger(userObj.principal.userId) ||
    userObj.principal.userId <= 0
  )
    throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
  const userId = userObj.principal.userId;
  const userName =
    (userObj as unknown as { nickname?: string }).nickname ||
    userObj.username ||
    "User";
  return { userId, userName };
}

export function buildPageResponse<T>(
  list: T[],
  total: number,
  pageNo?: number,
  pageSize?: number
) {
  const resolvedPageSize = pageSize || 10;
  return {
    total,
    totalPage: Math.ceil(total / resolvedPageSize),
    currentPage: pageNo || 1,
    pageSize: resolvedPageSize,
    list,
  };
}
