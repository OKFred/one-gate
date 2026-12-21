import {
  createPermissionChecker,
  type PermissionChecker,
  type PermissionInput,
  type PermissionItemLike,
} from '@this-time-tech/web-core';

export {
  createPermissionChecker,
  type PermissionChecker,
  type PermissionInput,
  type PermissionItemLike,
};

export function permissionChecks(items: readonly { code: string; isEnabled: boolean }[]) {
  const checker = createPermissionChecker(items);
  return {
    permissionCodes: new Set(checker.codes),
    hasAnyPermission: (codes: readonly string[]) => codes.length > 0 && checker.hasAny(codes),
    hasAllPermissions: (codes: readonly string[]) => checker.hasAll(codes),
  };
}
