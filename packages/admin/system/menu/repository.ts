import { defineRepository } from '@hodor/core/db/repository';
import * as sqlite from './repository.sqlite';
import * as postgres from './repository.pg';

export { buildWhereCondition, MenuRepository } from './repository.sqlite';

export const menuRepository = defineRepository(
  new sqlite.MenuRepository(),
  () => postgres.menuRepository,
  [
    'findPage',
    'findAll',
    'findById',
    'getTreeMenus',
    'getChildMenus',
    'getAllMenus',
    'countEnabledChildMenus',
    'onInsert',
    'onUpdate',
    'onDelete',
  ],
);
