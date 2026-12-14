import { defineRepository } from '@hodor/core/db/repository';
import * as sqlite from './repository.sqlite';
import * as postgres from './repository.pg';

export { buildWhereCondition, PermissionRepository } from './repository.sqlite';

export const permissionRepository = defineRepository(
  new sqlite.PermissionRepository(),
  () => postgres.permissionRepository,
  ['findPage', 'findAll', 'findById', 'getAllPermissions', 'onInsert', 'onUpdate', 'onDelete'],
);
