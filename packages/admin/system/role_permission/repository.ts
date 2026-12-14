import { defineRepository } from '@hodor/core/db/repository';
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
