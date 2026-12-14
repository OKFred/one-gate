import { test, expect } from '@playwright/test';
import { readE2EEnvironment } from '../../../../../__tests__/e2e/support/test-environment.js';
import {
  installRecycleBinFixture,
  fulfillOk,
} from '../../../../../__tests__/e2e/support/recycle-bin-fixture.js';

test.skip(!readE2EEnvironment().mockAuth, 'Requires the isolated mock-auth browser fixture.');
test.use({ storageState: { cookies: [], origins: [] } });

test('role permission submits only changed IDs and reloads the selected role', async ({ page }) => {
  await installRecycleBinFixture(page, {
    permissions: ['read', 'add', 'edit', 'delete'].map(
      (op) => 'admin.system.role_permission:' + op,
    ),
  });
  const roles = [{ id: 2, name: 'Test role' }];
  const permissions = [
    { id: 10, name: 'Read fixtures', code: 'aa:read', business: 'aa' },
    { id: 11, name: 'Edit fixtures', code: 'aa:edit', business: 'aa' },
  ];
  await page.route('**/api/v1/admin/system/role/listAll', (r) => r.fulfill(fulfillOk(roles)));
  await page.route('**/api/v1/admin/system/permission/listAll', (r) =>
    r.fulfill(fulfillOk(permissions)),
  );
  let loads = 0;
  await page.route('**/api/v1/admin/system/role_permission/getPermissionsByRole', (r) =>
    r.fulfill(fulfillOk([permissions[loads++ === 0 ? 0 : 1]])),
  );
  const saves: Record<string, unknown> = {};
  for (const op of ['batchAdd', 'batchDelete'])
    await page.route('**/api/v1/admin/system/role_permission/' + op, (r) => {
      saves[op] = r.request().postDataJSON();
      return r.fulfill(fulfillOk(1));
    });
  await page.route('**/api/v1/admin/system/menu/tree', (r) =>
    r.fulfill(
      fulfillOk([{ id: 1, name: 'test', path: '/admin/system/role_permission', children: [] }]),
    ),
  );
  await page.goto('/#/admin/system/role_permission?roleId=2');
  await page.getByText('Read fixtures').click();
  await page.getByText('Edit fixtures').click();
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => loads).toBe(2);
  expect(saves).toEqual({
    batchAdd: { roleId: 2, permissionIds: [11] },
    batchDelete: { roleId: 2, permissionIds: [10] },
  });
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
});
