import { defineRepository, selectAdapter } from '@hodor/core/db/repository';
import * as sqlite from './repository.sqlite';
import * as postgres from './repository.pg';

export { buildWhereCondition, DepartmentRepository } from './repository.sqlite';

export const departmentRepository = defineRepository(
  new sqlite.DepartmentRepository(),
  () => postgres.departmentRepository,
  [
    'findPage',
    'findAll',
    'findById',
    'findDeletedById',
    'getDepartmentNameById',
    'getAllDepartments',
    'getTreeData',
    'onInsert',
    'onUpdate',
    'onDelete',
    'onDeleteWithUndo',
    'findUndoState',
    'undoDelete',
    'listDeleted',
    'restore',
    'purge',
  ],
);

export function purgeExpiredDepartments(
  input: Parameters<typeof sqlite.purgeExpiredDepartments>[0],
) {
  return selectAdapter(sqlite.purgeExpiredDepartments, postgres.purgeExpiredDepartments)(input);
}
