import { roleRepository } from '../role/repository';
import { SUPER_ADMIN_ROLE_ID } from '@hodor/core/db/init';
import { permissionRepository } from '../permission/repository';
import { defineRepository, selectAdapter } from '@hodor/core/db/repository';
import * as sqlite from './repository.sqlite';
import * as postgres from './repository.pg';

export { buildWhereCondition, RolePermissionRepository } from './repository.sqlite';

export const rolePermissionRepository = defineRepository(
  new sqlite.RolePermissionRepository(),
  () => postgres.postgresRolePermissionRepository,
  [
    'findPage',
    'findAll',
    'findById',
    'getCurrentPermissionCount',
    'getPermissionsByRole',
    'getPermissionsByRoleIds',
    'verifyRecordExists',
    'onInsert',
    'onBatchInsert',
    'onUpdate',
    'onDelete',
    'onBatchDelete',
  ],
);

async function getSqlitePermissionsByRoleIds(roleIds: number[]) {
  // The shortcut requires an existing, enabled super-administrator role.
  if (
    roleIds.includes(SUPER_ADMIN_ROLE_ID) &&
    (await roleRepository.getAuthorizationRoles([SUPER_ADMIN_ROLE_ID])).some(
      (role) => role.id === SUPER_ADMIN_ROLE_ID,
    )
  )
    return permissionRepository.getAllPermissions();
  return rolePermissionRepository.getPermissionsByRoleIds(roleIds);
}

export function findAuthorizationPermissions(roleIds: number[]) {
  return selectAdapter(
    getSqlitePermissionsByRoleIds,
    postgres.getPostgresPermissionsByRoleIds,
  )(roleIds);
}
