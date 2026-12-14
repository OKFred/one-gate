import { test, expect, type Page } from '@playwright/test';
import { readE2EEnvironment } from '../../../../../__tests__/e2e/support/test-environment.js';
import {
  installRecycleBinFixture,
  fulfillOk,
} from '../../../../../__tests__/e2e/support/recycle-bin-fixture.js';

test.skip(!readE2EEnvironment().mockAuth, 'Requires the isolated mock-auth browser fixture.');
test.use({ storageState: { cookies: [], origins: [] } });

async function setup(page: Page, catalogReadable = true) {
  await installRecycleBinFixture(page, {
    permissions: [
      ...(catalogReadable ? ['admin.system.permission:read'] : []),
      'admin.system.role:read',
      ...['read', 'add', 'edit', 'delete'].map((op) => 'admin.system.role_permission:' + op),
    ],
  });
  const roles = [{ id: 2, name: 'Test role' }];
  const permissions = [
    { id: 10, name: 'Read fixtures', code: 'aa:read', business: 'aa' },
    { id: 11, name: 'Edit fixtures', code: 'aa:edit', business: 'aa' },
  ];
  await page.route('**/api/v1/admin/system/role/listAll', (r) => r.fulfill(fulfillOk(roles)));
  await page.route('**/api/v1/admin/system/permission/listAll', (r) =>
    r.fulfill(
      catalogReadable
        ? fulfillOk(permissions)
        : { status: 403, json: { ok: false, message: 'Permission denied' } },
    ),
  );
  await page.route('**/api/v1/admin/system/menu/tree', (r) =>
    r.fulfill(
      fulfillOk([{ id: 1, name: 'test', path: '/admin/system/role_permission', children: [] }]),
    ),
  );
  return permissions;
}

async function submit(page: Page) {
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Confirm' }).click();
}

test('role permission submits only changed IDs and reloads the selected role', async ({ page }) => {
  const permissions = await setup(page);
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
  await page.goto('/#/admin/system/role_permission?roleId=2');
  await page.getByText('Read fixtures').click();
  await page.getByText('Edit fixtures').click();
  await submit(page);
  await expect.poll(() => loads).toBe(2);
  expect(saves).toEqual({
    batchAdd: { roleId: 2, permissionIds: [11] },
    batchDelete: { roleId: 2, permissionIds: [10] },
  });
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
});

test('role permission retries readback only and excludes already committed edits on manual save', async ({
  page,
}) => {
  const permissions = await setup(page);
  const base = '**/api/v1/admin/system/role_permission/';
  let reads = 0;
  await page.route(base + 'getPermissionsByRole', (route) => {
    reads++;
    if (reads === 2) return route.fulfill(fulfillOk(null));
    return route.fulfill(
      fulfillOk(reads === 1 ? [permissions[0]] : reads === 3 ? permissions : [permissions[1]]),
    );
  });
  const requests: string[] = [];
  await page.route(base + 'batchAdd', (route) => {
    requests.push('add');
    return route.fulfill(fulfillOk(1));
  });
  let attempts = 0;
  await page.route(base + 'batchDelete', (route) => {
    attempts++;
    requests.push('delete');
    return route.fulfill(
      attempts === 1 ? { json: { ok: false, message: 'Fixture rejected' } } : fulfillOk(1),
    );
  });
  await page.goto('/#/admin/system/role_permission?roleId=2');
  await page.getByText('Read fixtures').click();
  await page.getByText('Edit fixtures').click();
  await submit(page);
  await expect(page.getByText(/Current role permissions could not/)).toBeVisible();
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  await page
    .getByRole('alert')
    .filter({ hasText: /Current role permissions/ })
    .getByRole('button', { name: 'Refresh' })
    .click();
  await expect(page.getByText(/Some changes could not be confirmed/)).toBeVisible();
  expect([...requests].sort()).toEqual(['add', 'delete']);
  await submit(page);
  await expect.poll(() => reads).toBe(4);
  await expect(page.getByText('Edit fixtures')).toBeVisible();
  await expect(save).toBeDisabled();
  expect([...requests].sort()).toEqual(['add', 'delete', 'delete']);
});

test('a forbidden catalog cannot be interpreted as an empty permission set', async ({ page }) => {
  await setup(page, false);
  const writes: string[] = [];
  await page.route('**/api/v1/admin/system/role_permission/getPermissionsByRole', (route) =>
    route.fulfill(fulfillOk([])),
  );
  await page.route('**/api/v1/admin/system/role_permission/batch*', (route) => {
    writes.push(route.request().url());
    return route.fulfill(fulfillOk(0));
  });
  await page.goto('/#/admin/system/role_permission?roleId=2');
  await expect(page.getByText(/Current role permissions could not/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  expect(writes).toEqual([]);
});
