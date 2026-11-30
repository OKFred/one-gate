import type { UserObj } from "@hodor/core/types/app";

export function getActor(userObj: UserObj) {
  const userId = Number(userObj.id || userObj.userId || 0);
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
