import { describe, expect, it } from 'vitest';
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
} from '../../../../../__tests__/support/postgresql';
import { apiTokenRepository } from '../../api-token/repository';
import menu from '../../menu/service';
import { menuRepository } from '../../menu/repository';
import role from '../../role/service';
import permissions from '../../permission/service';
import rolePermissions from '../../role_permission/service';
import user from '../../user/service';

describe.skipIf(!postgresTestsConfigured)('PostgreSQL system lists', () => {
  it('reuses a scoped transaction and limits public projections', async () => {
    const fixture = await createPostgresTestHarness('system_lists');
    try {
      await fixture.reset();
      await fixture.seedEnterpriseIdentities();
      await fixture.run(async () => {
        for (const name of ['alpha', 'beta', 'gamma']) {
          await menuRepository.onInsert({
            name,
            icon: 'x',
            sort: 1,
            business: 'example',
            isEnabled: name !== 'gamma',
            creatorId: 1,
          });
        }
        const result = await menu.list.service({
          isEnabled: true,
          orderBy: 'name',
          descend: false,
          pageSize: 1,
          pageNo: 2,
        });
        expect(result).toMatchObject({ list: [{ name: 'beta' }], total: 2, totalPage: 2 });
        expect((await menu.listAll.service({ isEnabled: true }))[0]).not.toHaveProperty(
          'creatorId',
        );
        const users = await user.list.service({
          keyword: 'synthetic-pg-user-1',
          orderBy: 'id',
          descend: false,
        });
        expect(users.list[0]).toMatchObject({ id: 1, roleIdArr: [1] });
        expect(users.list[0]).not.toHaveProperty('password');
        expect((await role.list.service({})).list[0]).not.toHaveProperty('isDeleted');
        const grants = await rolePermissions.list.service({ roleId: 2 });
        expect(grants.total).toBeGreaterThan(0);
        expect((await permissions.list.service({ code: 'enterprise.tenant:read' })).total).toBe(1);
        const id = await apiTokenRepository.onInsert({
          name: 'example',
          tokenHash: 'fixture',
          tokenPrefix: 'sample',
          status: 'active',
          permissions: '[]',
          creatorId: 1,
        });
        const tokens = await apiTokenRepository.findPage({
          status: 'active',
          pageNo: 1,
          pageSize: 10,
        });
        expect(tokens.list).toMatchObject([{ id }]);
        expect(tokens.list[0]).not.toHaveProperty('tokenHash');
      });
    } finally {
      await fixture.close();
    }
  });
});
