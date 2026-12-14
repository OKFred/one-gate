import assert from 'node:assert/strict';
import test from 'node:test';
import { userOptions } from '../options.ts';

test('user form keeps nested departments, localized region labels and unknown role IDs', () => {
  const options = userOptions(
    [{ id: 1, name: 'Parent', children: [{ id: 2, name: 'Child' }] }],
    [{ langCode: 'en-US', nativeName: 'English' }],
    [{ id: 4, alpha2Code: 'SG', labels: { 'zh-CN': '新加坡', 'en-US': 'Singapore' } }],
    [{ id: 5, name: 'Reader' }],
    'en-US',
  );
  const row = { departmentId: 2, roleIdArr: [5, 6], regionId: 4, langCode: 'en-US' };
  assert.equal(options.labels.regionId(row), 'Singapore (SG)');
  assert.equal(options.labels.departmentId(row), 'Child');
  assert.equal(options.labels.roleIdArr(row), 'Reader, 6');
  assert.equal(options.labels.langCode(row), 'English');
  assert.deepEqual(options.open({}, true, row), {
    departmentObj: { value: 2, label: 'Child' },
    regionObj: { value: 4, label: 'SG' },
    roleArr: [
      { value: 5, label: 'Reader' },
      { value: 6, label: '6' },
    ],
  });
  assert.deepEqual(options.open({}, false), { langCode: 'en-US' });
  assert.deepEqual(options.open({ langCode: 'zh-CN' }, false), { langCode: 'zh-CN' });
  assert.deepEqual(options.open({}, true, { departmentId: null, regionId: null, roleIdArr: [] }), {
    departmentObj: null,
    regionObj: null,
    roleArr: [],
  });
});
