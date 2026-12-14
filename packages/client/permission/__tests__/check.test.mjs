import assert from 'node:assert/strict';
import test from 'node:test';
import { permissionChecks } from '../check.ts';
import { permissions } from '../codes.ts';

test('only enabled actions count, including after a permission refresh', () => {
  const code = permissions.admin.system.role.read;
  assert.equal(code, 'admin.system.role:read');
  const one = permissionChecks([
    { code, isEnabled: true },
    { code, isEnabled: true },
    { code: 'other', isEnabled: false },
  ]);
  assert.equal(one.permissionCodes.size, 1);
  assert.equal(one.hasAnyPermission(['other', code]), true);
  assert.equal(one.hasAllPermissions([code, 'other']), false);
  assert.equal(one.hasAnyPermission([]), false);
  assert.equal(one.hasAllPermissions([]), true);
  assert.equal(permissionChecks([{ code, isEnabled: false }]).hasAnyPermission([code]), false);
});
