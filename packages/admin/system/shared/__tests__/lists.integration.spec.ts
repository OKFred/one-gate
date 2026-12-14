import { beforeAll, describe, expect, it } from 'vitest';
import db from '@hodor/core/db/index';
import { setupTestDb } from '@hodor/core/db/__tests__/testHelper';
import tokenSql from '@hodor/core/db/sql/admin/system_api_token.sql?raw';
import menuSql from '@hodor/core/db/sql/admin/system_menu.sql?raw';
import permissionSql from '@hodor/core/db/sql/admin/system_permission.sql?raw';
import userSql from '@hodor/core/db/sql/admin/system_user.sql?raw';
import { apiTokenRepository } from '../../api-token/repository';
import token from '../../api-token/service';
import menu from '../../menu/service';
import permission from '../../permission/service';
import user from '../../user/service';
import { userTable } from '../../user/model';

describe('system list contracts', () => {
  beforeAll(async () => {
    await setupTestDb(db, [
      tokenSql,
      menuSql,
      permissionSql,
      userSql,
      "INSERT INTO system_menu (name,icon,sort,business,is_enabled,creator_id) VALUES ('a','x',1,'example',0,1),('b','x',2,'example',0,1),('c','x',3,'example',1,1),('d','x',4,'other',0,1)",
      "INSERT INTO system_permission (code,name,category,is_enabled,creator_id) VALUES ('first','search','action',1,1),('search','other','action',0,1)",
    ]);
  });
  it('uses identical filters for total and page and projects the short list', async () => {
    const filters = {
      isEnabled: false,
      business: 'example',
      descend: false,
      orderBy: 'name',
    } as const;
    const result = await menu.list.service({ ...filters, pageNo: 2, pageSize: 1 });
    expect(result).toMatchObject({
      total: 2,
      currentPage: 2,
      totalPage: 2,
      pageSize: 1,
      list: [{ name: 'b' }],
    });
    const all = await menu.listAll.service(filters);
    expect(all.map((row) => row.name)).toEqual(['a', 'b']);
    expect(all[0]).not.toHaveProperty('creatorId');
    expect(await menu.list.service({ business: 'none' })).toEqual({
      total: 0,
      totalPage: 0,
      currentPage: 1,
      pageSize: 10,
      list: [],
    });
  });
  it('matches permission codes or names, then applies the category and enabled filters', async () => {
    const both = await permission.list.service({ keyword: 'search' });
    expect(both.list.map((row) => row.code)).toEqual(['search', 'first']);
    const disabled = await permission.list.service({
      keyword: 'search',
      category: 'action',
      isEnabled: false,
      pageSize: 1001,
    });
    expect(disabled).toMatchObject({ total: 1, pageSize: 1000, list: [{ code: 'search' }] });
  });
  it('keeps password and token hashes out of public rows', async () => {
    await db.insert(userTable).values({
      username: 'example',
      password: 'synthetic',
      langCode: 'en-US',
      roleIdArr: [3],
      isEnabled: true,
      creatorId: 1,
    });
    const users = await user.list.service({ keyword: 'example' });
    expect(users.list[0]).toMatchObject({ username: 'example', roleIdArr: [3] });
    expect(users.list[0]).not.toHaveProperty('password');
    expect((await user.listAll.service({}))[0]).not.toHaveProperty('password');
    const id = await apiTokenRepository.onInsert({
      name: 'fixture',
      tokenHash: 'synthetic',
      tokenPrefix: 'sample',
      permissions: '[]',
      status: 'active',
      creatorId: 1,
    });
    const tokens = await token.list.service({ status: 'active' });
    expect(tokens.list[0]).toMatchObject({ id, tokenPrefix: 'sample' });
    expect(tokens.list[0]).not.toHaveProperty('tokenHash');
    expect(await apiTokenRepository.findById(id)).not.toHaveProperty('tokenHash');
    expect(await apiTokenRepository.findByTokenHash('synthetic')).toMatchObject({ id });
  });
});
