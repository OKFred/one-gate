import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compose } from '../compose.ts';
import { catalog } from '../../contracts/catalog.ts';

test('one manifest can be reused with different service origins and module selections', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gate-manifest-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'modules'));
  const save = (file: string, obj: unknown) => writeFile(join(root, file), JSON.stringify(obj));
  const action = { id: 'list', name: '查询列表', method: 'GET', path: '/records' };
  const module = { id: 'staff', name: '员工', actions: [action] };
  await save('modules/staff.json', module);
  const assembly = join(root, 'assembly.json');
  const a = { module: 'staff', origin: 'https://a.example.test' };
  await save('assembly.json', { project: 'alpha', modules: [a] });
  assert.equal((await compose(assembly)).routes[0].url, a.origin + '/records');
  await save('assembly.json', {
    project: 'beta',
    modules: [{ ...a, origin: 'https://b.example.test' }],
  });
  assert.deepEqual((await compose(assembly)).routes, [
    { id: 'staff.list', name: '查询列表', method: 'GET', url: 'https://b.example.test/records' },
  ]);
  await save('assembly.json', { project: 'beta', modules: [] });
  assert.deepEqual((await compose(assembly)).routes, []);
  for (const modules of [
    [a, a],
    [{ ...a, module: '../something' }],
    [{ ...a, origin: 'http://internal.example.test' }],
    [{ ...a, origin: 'https://a.example.test/extra' }],
  ]) {
    await save('assembly.json', { project: 'test', modules });
    await assert.rejects(compose(assembly));
  }
  await save('assembly.json', { project: 'alpha', modules: [a] });
  for (const actions of [
    [action, action],
    [{ ...action, path: '//other' }],
    [{ ...action, path: '/a/../b' }],
    [{ ...action, path: '/a?b=1' }],
    [{ ...action, method: 'DELETE' }],
    [{ ...action, id: 'staff.list' }],
  ]) {
    await save('modules/staff.json', { ...module, actions });
    await assert.rejects(compose(assembly));
  }
});

test('a static catalog rejects arbitrary destinations, credentials and duplicate ids', () => {
  const route = {
    id: 'stock.read',
    name: '库存',
    method: 'GET',
    url: 'https://stock.example.test/items',
  };
  const parse = (url: string) => catalog({ project: 'team', routes: [{ ...route, url }] });
  for (const url of [
    'https://u@example.test/a',
    'https://example.test/a?key=1',
    'https://example.test/a#hash',
    'http://example.test/i',
    'https://example.test/a/../b',
    'https://example.test/%2e',
  ])
    assert.throws(() => parse(url));
  assert.throws(() => catalog({ project: 'team', routes: [route, route] }));
});
