import { defineRepository } from '@hodor/core/db/repository';
import * as sqlite from './repository.sqlite';
import * as postgres from './repository.pg';

export { buildWhereCondition, UserRepository } from './repository.sqlite';

export const userRepository = defineRepository(
  new sqlite.UserRepository(),
  () => postgres.userRepository,
  [
    'findPage',
    'findAll',
    'findById',
    'findByUsername',
    'countDepartmentUsers',
    'getUserNameById',
    'getUserNameMapByIds',
    'onInsert',
    'onUpdate',
    'onDelete',
  ],
);
