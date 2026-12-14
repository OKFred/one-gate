import { defineRepository, selectAdapter } from '@hodor/core/db/repository';
import * as sqlite from './repository.sqlite';
import * as postgres from './repository.pg';

export { buildWhereCondition, RoleRepository, type AuthorizationRole } from './repository.sqlite';

export const roleRepository = defineRepository(
  new sqlite.RoleRepository(),
  () => postgres.roleRepository,
  [
    'findPage',
    'findAll',
    'findById',
    'findDeletedById',
    'getRolesByIds',
    'getRoleDataScopes',
    'getAuthorizationRoles',
    'verifyRoleExists',
    'updatePermissionCount',
    'onInsert',
    'onUpdate',
    'onDelete',
    'onDeleteWithUndo',
    'findUndoState',
    'undoDelete',
    'restore',
    'listDeleted',
    'purge',
  ],
);

export function purgeExpiredRoles(input: Parameters<typeof sqlite.purgeExpiredRoles>[0]) {
  return selectAdapter(sqlite.purgeExpiredRoles, postgres.purgeExpiredRoles)(input);
}
