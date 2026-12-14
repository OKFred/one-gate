import { defineRepository } from '@hodor/core/db/repository';
import * as sqlite from './repository.sqlite';
import * as postgres from './repository.pg';

export { buildWhereCondition, ApiTokenRepository } from './repository.sqlite';

export const apiTokenRepository = defineRepository(
  new sqlite.ApiTokenRepository(),
  () => postgres.apiTokenRepository,
  [
    'findPage',
    'findById',
    'findByTokenHash',
    'onInsert',
    'onUpdate',
    'onDelete',
    'updateLastUsedTime',
  ],
);
