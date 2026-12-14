import { test } from 'node:test';
import assert from 'node:assert/strict';
import role from '../../../contracts/src/resources/admin/system/role.json' with { type: 'json' };
import { buildMutationData, initializeForm, transformForm } from '../form.ts';
import { normalizeRemoteOptions } from '../options.ts';
import { buildListData, readListPage, transformFilters } from '../query.ts';
import { createCrudApi, createSoftDelete, runApiAction } from '../resource.ts';
import { evaluateCondition } from '../values.ts';

test('filter normalization retains zero and false, skips empty or invalid numbers', () => {
  const fields = [
    { name: 'name', transform: 'trim' },
    { name: 'level', transform: 'number' },
    { name: 'enabled', transform: 'boolean' },
  ];
  const transform = (filters) => transformFilters(filters, fields, { kind: 'role' });
  const query = { page: 3, pageSize: 10, filters: { name: '  ', level: '0', enabled: false } };
  assert.deepEqual(buildListData(query, { tenantId: 1 }, transform, { 3: 'cursor-3' }), {
    pageNo: 3,
    pageSize: 10,
    tenantId: 1,
    cursor: 'cursor-3',
    kind: 'role',
    name: undefined,
    level: 0,
    enabled: false,
  });
  for (const level of [null, ' ', Infinity, 'invalid']) {
    assert.equal(transform({ level }).level, undefined);
  }
});

test('cursor pagination computes the virtual total and soft deletion requires a confirmed list', () => {
  const query = { page: 2, pageSize: 10 };
  const data = { list: ['one'], hasMore: true, cursor: 'next', total: 100 };
  assert.deepEqual(readListPage({ ok: true, data }, query, true, true), {
    list: ['one'],
    filterCount: 1,
    total: 21,
    hasMore: true,
    nextCursor: 'next',
  });
  assert.equal(readListPage({ data: { list: data.list } }, query, true).total, 11);
  assert.deepEqual(readListPage({ data }, query), { list: ['one'], total: 100, filterCount: 100 });
  for (const response of [undefined, { data }, { ok: false, data }, { ok: true, data: {} }]) {
    assert.throws(() => readListPage(response, query, false, true), /could not be confirmed/);
  }
});

test('role scope switches clear custom departments, edits preserve the selected key and strip audit data', () => {
  const field = role.fields.find((f) => f.name === 'customDeptIds');
  const fields = [{ name: field.name, ui: field.ui.form }];
  const row = { id: 12, dataScope: 'custom', customDeptIds: '[5]', updateTimeUtc: 42 };
  assert.deepEqual(transformForm(row, fields, true), row);
  const changed = transformForm({ ...row, dataScope: 'self_only' }, fields, true);
  assert.equal(changed.customDeptIds, null);
  assert.equal(row.customDeptIds, '[5]');
  const schema = { properties: { id: {}, dataScope: {}, customDeptIds: {} } };
  assert.deepEqual(buildMutationData(changed, schema, { tenantId: 8 }, 'id', 0), {
    id: 0,
    tenantId: 8,
    dataScope: 'self_only',
    customDeptIds: null,
  });
  assert.deepEqual(buildMutationData({ name: 'x' }, { properties: {} }, undefined, 'id', null), {
    name: 'x',
  });
});

test('form defaults apply only on add, ordered transforms precede post-transform validation', () => {
  const fields = [
    { name: 'roles', ui: { jsonStringArrayOptions: { defaultOnAdd: [0, 1] } } },
    { name: 'secret', ui: { valueTransform: ['trim', 'uppercase', 'base64'] } },
    { name: 'description', ui: { valueTransform: 'emptyToNull' } },
  ];
  const row = { secret: ' éA ', description: ' ' };
  const initialized = initializeForm(row, fields, false);
  assert.deepEqual(initializeForm(row, fields, true), row);
  assert.deepEqual(transformForm(initialized, fields, false), {
    roles: '[0,1]',
    secret: Buffer.from('ÉA').toString('base64'),
    description: null,
  });
});

const meta = {
  apiKeyName: 'code',
  endpoints: {
    list: '/list',
    delete: '/delete',
    update: '/update',
    add: '/add',
    detail: '/detail',
  },
  operations: { add: true, update: false, delete: true },
  permissions: { read: ['read'] },
};
test('contract operations restrict custom adapters and honor alternate primary keys', async () => {
  const requests = [];
  const post = (url, args) => requests.push({ url, ...args });
  const contract = { api: { fixedParams: { type: 'fixed' }, loadDetailOnEdit: true } };
  const adapters = { mutationAdapter: { add: () => 4, update: () => 8 } };
  const api = createCrudApi(contract, meta, post, adapters);
  assert.equal(api.update, undefined);
  assert.equal(api.add(), 4);
  await api.list({ data: { pageNo: 1 }, errorPresentation: 'local' });
  await api.delete({ data: { id: 'X' } });
  assert.deepEqual(requests, [
    { url: '/list', data: { type: 'fixed', pageNo: 1 }, errorPresentation: 'local' },
    { url: '/delete', data: { code: 'X' } },
  ]);
  assert.equal(api.detail.payloadKey, 'code');
  const readOnly = createCrudApi({ readonly: true }, meta, post, adapters);
  for (const key of ['delete', 'update', 'add']) assert.equal(readOnly[key], undefined);
  assert.equal(
    createSoftDelete({ ...role, readonly: true }, meta, post, () => true),
    undefined,
  );
});

test('role undo rechecks current permissions and only confirms the matching active record', async () => {
  let allowed = false;
  let response = { ok: true, data: { id: 2 } };
  const requests = [];
  const post = async (url, args) => {
    requests.push({ url, ...args });
    if (!response) throw new Error('offline');
    return { data: response };
  };
  const soft = createSoftDelete(
    role,
    { ...meta, apiKeyName: 'id' },
    post,
    (codes) => allowed && codes.includes('admin.system.role:read'),
  );
  const row = { id: 1, name: 'example', updateTimeUtc: 0 };
  assert.equal(soft.canOpenRecycleBin(), false);
  assert.equal(await soft.verifyCurrent(row), null);
  assert.equal(requests.length, 0);
  allowed = true;
  assert.equal(soft.canOpenRecycleBin(), true);
  assert.equal(soft.expectedUpdateTimeUtc(row), 0);
  await soft.delete({ data: { id: 1, expectedUpdateTimeUtc: 0 }, errorPresentation: 'local' });
  assert.deepEqual(requests[0], {
    url: role.softDelete.deletePath,
    data: { id: 1, expectedUpdateTimeUtc: 0 },
    errorPresentation: 'local',
  });
  assert.equal(await soft.verifyCurrent(row), null);
  response = { ok: true, data: row };
  assert.equal(await soft.verifyCurrent(row), true);
  assert.deepEqual(requests[2], {
    url: role.softDelete.getPath,
    data: { id: 1 },
    errorPresentation: 'local',
  });
  response = undefined;
  assert.equal(await soft.verifyCurrent(row), null);
});

test('row predicates and actions use nested values, explicit success checks and no write retry', async () => {
  const row = { nested: { id: 0 } };
  const action = {
    url: '/ping',
    payloadMap: { id: '$row.nested.id', flag: false },
    successCheck: 'truthyData',
    refreshAfter: true,
    errorMessageKey: 'bad',
  };
  assert.ok(evaluateCondition({ all: ['edit', { field: 'nested.id', equals: 0 }] }, row, true));
  const calls = [];
  const result = await runApiAction(action, row, async (url, { data }) => {
    calls.push({ url, data });
    return { data: { ok: true, data: false } };
  });
  assert.deepEqual(calls, [{ url: '/ping', data: { id: 0, flag: false } }]);
  assert.deepEqual(result, { passed: false, messageKey: 'bad', refresh: false });
  await assert.rejects(
    runApiAction(action, row, async () => {
      calls.push({});
      throw new Error('offline');
    }),
    /offline/,
  );
  assert.equal(calls.length, 2);
});

test('department options preserve hierarchy and source rows', () => {
  const source = role.fields.find((field) => field.name === 'customDeptIds').ui.form.optionsSource;
  const child = { id: 2, parentId: 1, name: 'Child' };
  const root = { id: 1, parentId: null, name: 'Root' };
  assert.deepEqual(normalizeRemoteOptions([child, root], source), [
    { value: 1, label: 'Root', level: 0 },
    { value: 2, label: 'Child', level: 1 },
  ]);
  assert.ok(!Object.hasOwn(root, '__children'));
});
