import { test, expect } from '@playwright/test';
import { readE2EEnvironment } from '../../../../../__tests__/e2e/support/test-environment.js';
import {
  installRecycleBinFixture,
  fulfillOk,
} from '../../../../../__tests__/e2e/support/recycle-bin-fixture.js';

test.skip(!readE2EEnvironment().mockAuth, 'Requires the isolated mock-auth browser fixture.');
test.use({ storageState: { cookies: [], origins: [] } });

test('menu preserves hidden business and remark on unrelated changes and validates name', async ({
  page,
}) => {
  await installRecycleBinFixture(page, {
    permissions: ['read', 'add', 'edit', 'delete'].map((op) => 'admin.system.menu:' + op),
  });
  const rows = [
    {
      id: 3,
      name: 'Saved',
      remark: 'memo',
      business: 'test.module',
      path: '/test',
      parentId: null,
      sort: 1,
      icon: 'material-symbols:home',
      isEnabled: true,
    },
  ];
  await page.route('**/api/v1/admin/system/menu/listAll', (r) => r.fulfill(fulfillOk(rows)));
  const saves: unknown[] = [];
  await page.route('**/api/v1/admin/system/menu/update', (r) => {
    saves.push(r.request().postDataJSON());
    return r.fulfill(fulfillOk(3));
  });
  await page.route('**/api/v1/admin/system/menu/tree', (r) =>
    r.fulfill(fulfillOk([{ id: 1, name: 'test', path: '/admin/system/menu', children: [] }])),
  );
  await page.goto('/#/admin/system/menu');
  await page.getByRole('treeitem').getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Remark')).toHaveValue('memo');
  await dialog.getByLabel('Menu Name').fill(' ');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('Menu name is required')).toBeVisible();
  await dialog.getByLabel('Menu Name').fill('Edited');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  expect(saves).toEqual([{ ...rows[0], name: 'Edited' }]);
});
