import { test, expect } from '@playwright/test';
import { readE2EEnvironment } from '../../../../../__tests__/e2e/support/test-environment.js';
import {
  installDeleteUndoFixture,
  undoDepartment,
} from '../../../../../__tests__/e2e/support/delete-undo-fixture.js';

test.skip(!readE2EEnvironment().mockAuth, 'Requires the isolated mock-auth browser fixture.');
test.use({ storageState: { cookies: [], origins: [] } });

test('editing a parent excludes its branch and filtering still works', async ({ page }) => {
  await installDeleteUndoFixture(page, {
    departments: [undoDepartment(1), undoDepartment(2, { parentId: 1 }), undoDepartment(3)],
    permissions: ['read', 'add', 'edit', 'delete'].map((op) => 'admin.system.department:' + op),
  });
  await page.goto('/#/admin/system/department');
  const parent = page.getByRole('treeitem').first();
  await expect(parent.getByRole('button', { name: 'Delete', exact: true }).first()).toBeDisabled();
  await parent.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('combobox').click();
  await expect(page.getByRole('option', { name: 'Undo department 3' })).toBeVisible();
  await expect(page.getByRole('option')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Filter Conditions' }).click();
  await page.getByLabel('Keyword').fill('3');
  await expect(page.getByRole('treeitem')).toHaveCount(1);
});
